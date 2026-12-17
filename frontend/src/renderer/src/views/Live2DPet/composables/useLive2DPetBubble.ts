import { ref, type Ref } from 'vue'

export const BUBBLE_AUTO_HIDE_MS = 5200
const MIN_RESUMED_HIDE_DELAY_MS = 1200

export type Live2DPetBubbleTone = 'normal' | 'error'

export interface Live2DPetBubbleController {
  text: Ref<string>
  visible: Ref<boolean>
  tone: Ref<Live2DPetBubbleTone>
  show: (value: string, tone?: Live2DPetBubbleTone, autoHideMs?: number) => void
  startReply: () => void
  appendChunk: (value: string) => void
  hasReplyText: () => boolean
  finishReply: () => void
  pauseAutoHide: () => void
  resumeAutoHide: () => void
  reset: () => void
  scheduleHide: (delayMs: number) => void
  stop: () => void
}

export function useLive2DPetBubble(): Live2DPetBubbleController {
  const text = ref('')
  const visible = ref(false)
  const tone = ref<Live2DPetBubbleTone>('normal')
  let replyText = ''
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let hideDeadlineMs: number | null = null
  let remainingHideMs: number | null = null
  let autoHidePaused = false

  function show(value: string, nextTone: Live2DPetBubbleTone = 'normal', autoHideMs = 0): void {
    const nextText = value.trim()
    if (!nextText) return

    clearHideTimer()
    text.value = nextText
    tone.value = nextTone
    visible.value = true
    if (autoHideMs > 0) scheduleHide(autoHideMs)
  }

  function startReply(): void {
    replyText = ''
    show('...')
  }

  function appendChunk(value: string): void {
    if (!value) return
    replyText = `${replyText}${value}`.trimStart()
    show(replyText)
  }

  function hasReplyText(): boolean {
    return !!replyText
  }

  function finishReply(): void {
    replyText = ''
  }

  function scheduleHide(delayMs: number): void {
    clearHideTimer()
    if (delayMs <= 0) return

    if (autoHidePaused) {
      remainingHideMs = delayMs
      return
    }

    hideDeadlineMs = Date.now() + delayMs
    hideTimer = setTimeout(() => {
      hideTimer = null
      hideDeadlineMs = null
      remainingHideMs = null
      visible.value = false
    }, delayMs)
  }

  function pauseAutoHide(): void {
    if (autoHidePaused) return
    autoHidePaused = true
    if (hideTimer && hideDeadlineMs !== null) {
      remainingHideMs = Math.max(MIN_RESUMED_HIDE_DELAY_MS, hideDeadlineMs - Date.now())
      clearTimeout(hideTimer)
      hideTimer = null
      hideDeadlineMs = null
    }
  }

  function resumeAutoHide(): void {
    if (!autoHidePaused) return
    autoHidePaused = false
    if (!visible.value) {
      remainingHideMs = null
      return
    }
    if (remainingHideMs !== null) {
      const nextDelay = Math.max(MIN_RESUMED_HIDE_DELAY_MS, remainingHideMs)
      remainingHideMs = null
      scheduleHide(nextDelay)
    }
  }

  function clearHideTimer(): void {
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = null
    }
    hideDeadlineMs = null
    remainingHideMs = null
  }

  function reset(): void {
    clearHideTimer()
    autoHidePaused = false
    replyText = ''
    text.value = ''
    visible.value = false
    tone.value = 'normal'
  }

  return {
    text,
    visible,
    tone,
    show,
    startReply,
    appendChunk,
    hasReplyText,
    finishReply,
    pauseAutoHide,
    resumeAutoHide,
    reset,
    scheduleHide,
    stop: reset
  }
}
