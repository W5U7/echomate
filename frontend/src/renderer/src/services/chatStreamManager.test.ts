import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ChatStreamManager } from '@renderer/services/chatStreamManager'
import { ApiAuthenticationExpiredError } from '@renderer/types/common'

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
    const refreshAuth = vi.fn(async () => {})
    const onAuthExpired = vi.fn(async () => {})

    const manager = new ChatStreamManager({
      openEventSource: (lastEventId) => {
        const source = new FakeEventSource()
        opened.push({ source, lastEventId })
        return source as unknown as EventSource
      },
      refreshAuth,
      onAuthExpired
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

    expect(refreshAuth).toHaveBeenCalledTimes(1)
    expect(onAuthExpired).not.toHaveBeenCalled()
    expect(opened).toHaveLength(2)
    expect(opened[1].lastEventId).toBe('100-0')

    manager.disconnect()
  })

  it('expires session and stops reconnecting when auth refresh reports 401 expiry', async () => {
    const opened: FakeEventSource[] = []
    const refreshAuth = vi.fn(async () => {
      throw new ApiAuthenticationExpiredError('expired', {
        code: 'TOKEN_EXPIRED',
        details: null,
        traceId: null,
        status: 401
      })
    })
    const onAuthExpired = vi.fn(async () => {})

    const manager = new ChatStreamManager({
      openEventSource: () => {
        const source = new FakeEventSource()
        opened.push(source)
        return source as unknown as EventSource
      },
      refreshAuth,
      onAuthExpired
    })

    manager.connect()
    opened[0].triggerClosedError()

    await vi.advanceTimersByTimeAsync(1000)

    expect(refreshAuth).toHaveBeenCalledTimes(1)
    expect(onAuthExpired).toHaveBeenCalledTimes(1)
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

  it('rejects ensureConnected with timeout instead of hanging indefinitely', async () => {
    const manager = new ChatStreamManager({
      openEventSource: () => new FakeEventSource() as unknown as EventSource,
      ensureConnectTimeoutMs: 500
    })

    const promise = manager.ensureConnected()
    const assertion = expect(promise).rejects.toThrow('超时')
    await vi.advanceTimersByTimeAsync(500)
    await assertion

    manager.disconnect()
  })
})
