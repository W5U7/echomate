import { ref } from 'vue'
import { describe, expect, it } from 'vitest'

import { useChatViewport } from './useChatViewport'

interface FakeScrollMetrics {
  scrollHeight: number
  scrollTop: number
  clientHeight: number
}

function createFakeScrollElement(metrics: FakeScrollMetrics): HTMLElement & FakeScrollMetrics {
  return metrics as unknown as HTMLElement & FakeScrollMetrics
}

function createControlledFrames(): {
  requestFrame: (cb: FrameRequestCallback) => number
  flushNext: () => void
  pendingCount: () => number
} {
  const queue: FrameRequestCallback[] = []
  let id = 0
  return {
    requestFrame(cb) {
      queue.push(cb)
      id += 1
      return id
    },
    flushNext() {
      const next = queue.shift()
      if (next) next(performance.now())
    },
    pendingCount: () => queue.length
  }
}

describe('useChatViewport', () => {
  it('detects near-bottom vs scrolled-up history accurately', () => {
    const el = createFakeScrollElement({
      scrollHeight: 1200,
      scrollTop: 720,
      clientHeight: 400
    })
    const bodyRef = ref<HTMLElement | null>(el)
    const viewport = useChatViewport(bodyRef)

    // distance = 1200 - 720 - 400 = 80 <= 100
    expect(viewport.isNearBottom(100)).toBe(true)
    expect(viewport.syncBottomState(100)).toBe(true)
    expect(viewport.isAtBottom.value).toBe(true)

    // User scrolls up to read older messages: distance = 1200 - 300 - 400 = 500 > 100
    el.scrollTop = 300
    expect(viewport.isNearBottom(100)).toBe(false)
    expect(viewport.syncBottomState(100)).toBe(false)
    expect(viewport.isAtBottom.value).toBe(false)
  })

  it('cancels stale scrollToBottom frames when invalidated or superseded by a newer request', async () => {
    const el = createFakeScrollElement({
      scrollHeight: 1500,
      scrollTop: 200,
      clientHeight: 400
    })
    const frames = createControlledFrames()
    const viewport = useChatViewport(ref<HTMLElement | null>(el), {
      afterRender: async () => undefined,
      requestFrame: frames.requestFrame
    })

    // 1. Invalidate mid-flight -> pending frame must NOT clobber user's manual scrollTop
    const cancelledPromise = viewport.scrollToBottom()
    await Promise.resolve()
    expect(frames.pendingCount()).toBe(1)

    viewport.invalidate()
    frames.flushNext()
    await cancelledPromise
    expect(el.scrollTop).toBe(200)

    // 2. Call A finishes first frame and schedules settle frame; Call B starts and supersedes Call A
    const callA = viewport.scrollToBottom({ settle: true })
    await Promise.resolve()
    frames.flushNext()
    await Promise.resolve()
    expect(el.scrollTop).toBe(1500)
    expect(frames.pendingCount()).toBe(1) // Call A settle frame queued

    // Layout grows while user scrolls up, then Call B starts with settle: false
    el.scrollHeight = 1900
    el.scrollTop = 600
    const callB = viewport.scrollToBottom({ settle: false })
    await Promise.resolve()
    expect(frames.pendingCount()).toBe(2)

    // Flush Call A's stale settle frame -> must be ignored (scrollTop stays 600)
    frames.flushNext()
    await callA
    expect(el.scrollTop).toBe(600)

    // Flush Call B's active frame -> scrolls to updated bottom 1900
    frames.flushNext()
    await callB
    expect(el.scrollTop).toBe(1900)
    expect(viewport.isAtBottom.value).toBe(true)
  })

  it('restores relative scroll position after prepending older messages and syncs bottom state', async () => {
    const el = createFakeScrollElement({
      scrollHeight: 1000,
      scrollTop: 20,
      clientHeight: 400
    })
    const bodyRef = ref<HTMLElement | null>(el)
    const frames = createControlledFrames()
    const viewport = useChatViewport(bodyRef, {
      afterRender: async () => undefined,
      requestFrame: frames.requestFrame
    })

    // Simulate older messages prepended (+600px height)
    el.scrollHeight = 1600
    const restorePromise = viewport.restoreAfterPrepend(1000, 20)
    await Promise.resolve()
    frames.flushNext()
    await restorePromise

    // 1600 - 1000 + 20 = 620 keeps the previously visible anchor message stationary
    expect(el.scrollTop).toBe(620)
    expect(viewport.isAtBottom.value).toBe(false)

    // Detaching element before frame runs resolves safely without throwing
    bodyRef.value = null
    const detachedPromise = viewport.restoreAfterPrepend(1600, 620)
    await Promise.resolve()
    frames.flushNext()
    await expect(detachedPromise).resolves.toBeUndefined()
  })

  it('ignores stale restoreAfterPrepend frames after invalidate', async () => {
    const el = createFakeScrollElement({
      scrollHeight: 1600,
      scrollTop: 0,
      clientHeight: 400
    })
    const frames = createControlledFrames()
    const viewport = useChatViewport(ref<HTMLElement | null>(el), {
      afterRender: async () => undefined,
      requestFrame: frames.requestFrame
    })

    const staleRestore = viewport.restoreAfterPrepend(1000, 20)
    await Promise.resolve()
    expect(frames.pendingCount()).toBe(1)

    // Switching characters invalidates pending scroll restoration
    viewport.invalidate()
    el.scrollTop = 900
    frames.flushNext()
    await staleRestore

    expect(el.scrollTop).toBe(900)
  })
})
