import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatStreamManager, parseChatStreamEvent } from '@renderer/services/chatStreamManager'

class FakeEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2

  readyState = FakeEventSource.CONNECTING
  onopen: ((this: EventSource, ev: Event) => unknown) | null = null
  onerror: ((this: EventSource, ev: Event) => unknown) | null = null
  closed = false
  listeners = new Map<string, Array<(evt: Event) => void>>()

  addEventListener(type: string, listener: (evt: Event) => void): void {
    const existing = this.listeners.get(type) ?? []
    existing.push(listener)
    this.listeners.set(type, existing)
  }

  close(): void {
    this.closed = true
    this.readyState = FakeEventSource.CLOSED
  }

  triggerOpen(): void {
    this.readyState = FakeEventSource.OPEN
    this.onopen?.call(this as unknown as EventSource, new Event('open'))
  }

  triggerClosedError(): void {
    this.readyState = FakeEventSource.CLOSED
    this.onerror?.call(this as unknown as EventSource, new Event('error'))
  }

  emitEvent(type: string, data: string, lastEventId = ''): void {
    const handlers = this.listeners.get(type) ?? []
    for (const handler of handlers) {
      handler({ data, lastEventId } as unknown as MessageEvent)
    }
  }
}

describe('ChatStreamManager auth refresh on reconnect', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('EventSource', FakeEventSource)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('refreshes auth token before reopening EventSource after a closed error', async () => {
    const opened: Array<{ source: FakeEventSource; lastEventId: string | null | undefined }> = []
    const authRecoveryHandler = vi.fn(async () => 'recovered' as const)

    const manager = new ChatStreamManager({
      openEventSource: (lastEventId) => {
        const source = new FakeEventSource()
        opened.push({ source, lastEventId })
        return source as unknown as EventSource
      },
      authRecoveryHandler
    })

    manager.connect()
    expect(opened).toHaveLength(1)
    opened[0].source.triggerOpen()
    opened[0].source.emitEvent(
      'heartbeat',
      JSON.stringify({ event_id: 'evt-1', ts: '2026-12-16T00:00:00Z' }),
      '100-0'
    )

    opened[0].source.triggerClosedError()
    expect(manager.getState()).toBe('retrying')

    await vi.advanceTimersByTimeAsync(1000)

    expect(authRecoveryHandler).toHaveBeenCalledTimes(1)
    expect(opened).toHaveLength(2)
    expect(opened[1].lastEventId).toBe('100-0')

    manager.disconnect()
  })

  it('expires session and stops reconnecting when auth recovery reports expired', async () => {
    const opened: FakeEventSource[] = []
    const authRecoveryHandler = vi.fn(async () => 'expired' as const)

    const manager = new ChatStreamManager({
      openEventSource: () => {
        const source = new FakeEventSource()
        opened.push(source)
        return source as unknown as EventSource
      },
      authRecoveryHandler
    })

    manager.connect()
    opened[0].triggerClosedError()

    await vi.advanceTimersByTimeAsync(1000)

    expect(authRecoveryHandler).toHaveBeenCalledTimes(1)
    expect(manager.getState()).toBe('closed')
    expect(opened).toHaveLength(1)
  })

  it('ignores plain DOM error events without data and deduplicates events by event_id', () => {
    const opened: FakeEventSource[] = []
    const received: string[] = []

    const manager = new ChatStreamManager({
      openEventSource: () => {
        const source = new FakeEventSource()
        opened.push(source)
        return source as unknown as EventSource
      }
    })

    manager.subscribe((event) => {
      received.push(`${event.event}:${event.data.event_id}`)
    })

    opened[0].triggerOpen()

    // Plain DOM Event('error') without string data should not emit bogus CLIENT_INVALID_SSE_JSON
    const errorListeners = opened[0].listeners.get('error') ?? []
    for (const listener of errorListeners) {
      listener(new Event('error'))
    }
    expect(received).toEqual([])

    const chunkPayload = JSON.stringify({
      event_id: 'evt-dup-1',
      ts: '2026-12-16T00:00:00Z',
      character_id: 1,
      conversation_id: 2,
      request_id: 'req-1',
      chunk_index: 1,
      chunk_total: 1,
      chunk_text: '你好'
    })
    opened[0].emitEvent('reply_chunk', chunkPayload, '10-0')
    opened[0].emitEvent('reply_chunk', chunkPayload, '10-0')
    expect(received).toEqual(['reply_chunk:evt-dup-1'])

    manager.disconnect()
  })

  it('keeps exponential backoff when auth recovery succeeds but EventSource fails before opening', async () => {
    const opened: FakeEventSource[] = []
    const authRecoveryHandler = vi.fn(async () => 'recovered' as const)

    const manager = new ChatStreamManager({
      openEventSource: () => {
        const source = new FakeEventSource()
        opened.push(source)
        return source as unknown as EventSource
      },
      authRecoveryHandler
    })

    manager.connect()
    expect(opened).toHaveLength(1)

    // Failure #1 -> schedules 1000ms reconnect
    opened[0].triggerClosedError()
    await vi.advanceTimersByTimeAsync(1000)
    expect(authRecoveryHandler).toHaveBeenCalledTimes(1)
    expect(opened).toHaveLength(2)

    // Failure #2 before onopen -> MUST back off to 2000ms, not reset to 1000ms
    opened[1].triggerClosedError()
    await vi.advanceTimersByTimeAsync(1000)
    expect(authRecoveryHandler).toHaveBeenCalledTimes(1)
    expect(opened).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(1000)
    expect(authRecoveryHandler).toHaveBeenCalledTimes(2)
    expect(opened).toHaveLength(3)

    manager.disconnect()
  })

  it('ignores stale auth recovery result after disconnect and reconnect, and honors connect during recovery', async () => {
    const opened: FakeEventSource[] = []
    const hooks: {
      resolveFirstRecovery: ((result: 'recovered' | 'expired' | 'transient') => void) | null
      resolveSecondRecovery: ((result: 'recovered' | 'expired' | 'transient') => void) | null
    } = {
      resolveFirstRecovery: null,
      resolveSecondRecovery: null
    }
    const authRecoveryHandler = vi
      .fn<() => Promise<'recovered' | 'expired' | 'transient'>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            hooks.resolveFirstRecovery = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            hooks.resolveSecondRecovery = resolve
          })
      )

    const manager = new ChatStreamManager({
      openEventSource: () => {
        const source = new FakeEventSource()
        opened.push(source)
        return source as unknown as EventSource
      },
      authRecoveryHandler
    })

    // 1. Trigger recovery, then disconnect + reconnect before first recovery resolves as 'expired'
    manager.connect()
    opened[0].triggerClosedError()
    await vi.advanceTimersByTimeAsync(1000)
    expect(authRecoveryHandler).toHaveBeenCalledTimes(1)

    manager.disconnect()
    manager.connect()
    opened[1].triggerOpen()
    expect(manager.getState()).toBe('open')

    hooks.resolveFirstRecovery?.('expired')
    await Promise.resolve()
    await Promise.resolve()
    expect(manager.getState()).toBe('open')

    // 2. While a second recovery is in flight, connect() queues reconnect once transient recovery ends
    opened[1].triggerClosedError()
    await vi.advanceTimersByTimeAsync(1000)
    expect(authRecoveryHandler).toHaveBeenCalledTimes(2)

    manager.connect()
    hooks.resolveSecondRecovery?.('transient')
    await Promise.resolve()
    await Promise.resolve()
    expect(opened).toHaveLength(3)

    manager.disconnect()
  })

  it('rejects malformed reply_done assistant_messages elements during parseChatStreamEvent', () => {
    const parsedNullItem = parseChatStreamEvent(
      'reply_done',
      JSON.stringify({
        event_id: 'evt-bad-1',
        ts: '2026-12-24T00:00:00Z',
        character_id: 1,
        conversation_id: 1,
        merge_history_id: 1,
        assistant_message_ids: [10],
        assistant_messages: [null]
      })
    )
    expect(parsedNullItem.event).toBe('error')

    const parsedMissingContent = parseChatStreamEvent(
      'reply_done',
      JSON.stringify({
        event_id: 'evt-bad-2',
        ts: '2026-12-24T00:00:00Z',
        character_id: 1,
        conversation_id: 1,
        merge_history_id: 1,
        assistant_message_ids: [10],
        assistant_messages: [{ id: 10, conversation_id: 1, sender_type: 2, created_at: 'now' }]
      })
    )
    expect(parsedMissingContent.event).toBe('error')
  })
})
