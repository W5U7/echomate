import { nextTick, ref, type Ref } from 'vue'

export interface ChatViewportDependencies {
  afterRender?: () => Promise<void>
  requestFrame?: (callback: FrameRequestCallback) => number
}

export interface ChatViewport {
  isAtBottom: Ref<boolean>
  invalidate: () => void
  isNearTop: (threshold?: number) => boolean
  isNearBottom: (threshold?: number) => boolean
  syncBottomState: (threshold?: number) => boolean
  restoreAfterPrepend: (previousScrollHeight: number, previousScrollTop: number) => Promise<void>
  scrollToBottom: (options?: { settle?: boolean }) => Promise<void>
}

export function useChatViewport(
  bodyRef: Readonly<Ref<HTMLElement | null>>,
  dependencies: ChatViewportDependencies = {}
): ChatViewport {
  const afterRender = dependencies.afterRender ?? nextTick
  const requestFrame = dependencies.requestFrame ?? requestAnimationFrame
  const isAtBottom = ref(true)
  let viewportRequestId = 0

  function waitForFrame(): Promise<void> {
    return new Promise((resolve) => {
      requestFrame(() => resolve())
    })
  }

  function scrollBodyToBottom(): void {
    const body = bodyRef.value
    if (!body) return
    body.scrollTop = body.scrollHeight
    isAtBottom.value = true
  }

  async function scrollToBottom(options?: { settle?: boolean }): Promise<void> {
    const requestId = ++viewportRequestId
    await afterRender()
    await waitForFrame()
    if (requestId !== viewportRequestId) return
    scrollBodyToBottom()
    if (options?.settle === false) return
    await waitForFrame()
    if (requestId !== viewportRequestId) return
    scrollBodyToBottom()
  }

  async function restoreAfterPrepend(
    previousScrollHeight: number,
    previousScrollTop: number
  ): Promise<void> {
    const requestId = ++viewportRequestId
    await afterRender()
    await waitForFrame()
    if (requestId !== viewportRequestId) return
    const body = bodyRef.value
    if (!body) return
    body.scrollTop = body.scrollHeight - previousScrollHeight + previousScrollTop
    syncBottomState()
  }

  function isNearTop(threshold = 24): boolean {
    const body = bodyRef.value
    return !!body && body.scrollTop <= threshold
  }

  function isNearBottom(threshold = 100): boolean {
    const body = bodyRef.value
    if (!body) return true
    const distanceFromBottom = body.scrollHeight - body.scrollTop - body.clientHeight
    return distanceFromBottom <= threshold
  }

  function syncBottomState(threshold = 100): boolean {
    const nearBottom = isNearBottom(threshold)
    isAtBottom.value = nearBottom
    return nearBottom
  }

  function invalidate(): void {
    viewportRequestId += 1
  }

  return {
    isAtBottom,
    invalidate,
    isNearTop,
    isNearBottom,
    syncBottomState,
    restoreAfterPrepend,
    scrollToBottom
  }
}
