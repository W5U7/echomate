import { nextTick, type Ref } from 'vue'

export interface ChatViewportDependencies {
  afterRender?: () => Promise<void>
  requestFrame?: (callback: FrameRequestCallback) => number
}

export interface ChatViewport {
  invalidate: () => void
  isNearTop: (threshold?: number) => boolean
  restoreAfterPrepend: (previousScrollHeight: number, previousScrollTop: number) => Promise<void>
  scrollToBottom: () => Promise<void>
}

export function useChatViewport(
  bodyRef: Readonly<Ref<HTMLElement | null>>,
  dependencies: ChatViewportDependencies = {}
): ChatViewport {
  const afterRender = dependencies.afterRender ?? nextTick
  const requestFrame = dependencies.requestFrame ?? requestAnimationFrame
  let scrollToBottomRequestId = 0

  function waitForFrame(): Promise<void> {
    return new Promise((resolve) => {
      requestFrame(() => resolve())
    })
  }

  function scrollBodyToBottom(): void {
    const body = bodyRef.value
    if (!body) return
    body.scrollTop = body.scrollHeight
  }

  async function scrollToBottom(): Promise<void> {
    const requestId = ++scrollToBottomRequestId
    await afterRender()
    await waitForFrame()
    if (requestId !== scrollToBottomRequestId) return
    scrollBodyToBottom()
    await waitForFrame()
    if (requestId !== scrollToBottomRequestId) return
    scrollBodyToBottom()
  }

  async function restoreAfterPrepend(
    previousScrollHeight: number,
    previousScrollTop: number
  ): Promise<void> {
    await afterRender()
    await waitForFrame()
    const body = bodyRef.value
    if (!body) return
    body.scrollTop = body.scrollHeight - previousScrollHeight + previousScrollTop
  }

  function isNearTop(threshold = 24): boolean {
    const body = bodyRef.value
    return !!body && body.scrollTop <= threshold
  }

  function invalidate(): void {
    scrollToBottomRequestId += 1
  }

  return {
    invalidate,
    isNearTop,
    restoreAfterPrepend,
    scrollToBottom
  }
}
