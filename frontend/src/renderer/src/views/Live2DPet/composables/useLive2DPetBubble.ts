import { ref, type Ref } from 'vue'

export const BUBBLE_AUTO_HIDE_MS = 5200
const MIN_RESUMED_HIDE_DELAY_MS = 1200

export type Live2DPetBubbleTone = 'normal' | 'error'

export interface Live2DPetBubbleMetadata {
  characterId: number
  interactionId: string | null
  observationId: string | null
  proactiveMessageId: number | null
  bubbleText: string
  compactText: string | null
  topicTag: string | null
  appCategory: string | null
}

export interface UseLive2DPetBubbleOptions {
  onAutoHide?: (metadata: Live2DPetBubbleMetadata | null) => void
}

export interface Live2DPetBubbleController {
  text: Ref<string>
  compactText: Ref<string | null>
  metadata: Ref<Live2DPetBubbleMetadata | null>
  visible: Ref<boolean>
  tone: Ref<Live2DPetBubbleTone>
  show: (
    value: string,
    tone?: Live2DPetBubbleTone,
    autoHideMs?: number,
    compactValue?: string | null,
    nextMetadata?: Live2DPetBubbleMetadata | null
  ) => void
  setMetadata: (next: Live2DPetBubbleMetadata | null) => void
  startReply: () => void
  appendChunk: (value: string, compactValue?: string | null) => void
  hasReplyText: () => boolean
  finishReply: () => void
  pauseAutoHide: () => void
  resumeAutoHide: () => void
  acknowledgePositiveFeedback: (extendDelayMs?: number) => boolean
  hasPositiveFeedback: () => boolean
  reset: () => void
  scheduleHide: (delayMs: number) => void
  stop: () => void
}

export function useLive2DPetBubble(
  options: UseLive2DPetBubbleOptions = {}
): Live2DPetBubbleController {
  const text = ref('')
  const compactText = ref<string | null>(null)
  const metadata = ref<Live2DPetBubbleMetadata | null>(null)
  const visible = ref(false)
  const tone = ref<Live2DPetBubbleTone>('normal')
  let replyText = ''
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let hideDeadlineMs: number | null = null
  let remainingHideMs: number | null = null
  let autoHidePaused = false
  let positiveFeedbackAcknowledged = false

  function show(
    value: string,
    nextTone: Live2DPetBubbleTone = 'normal',
    autoHideMs = 0,
    compactValue?: string | null,
    nextMetadata?: Live2DPetBubbleMetadata | null
  ): void {
    const nextText = value.trim()
    if (!nextText) return

    clearHideTimer()
    positiveFeedbackAcknowledged = false
    text.value = nextText
    compactText.value = compactValue?.trim() || null
    metadata.value = nextMetadata ?? null
    tone.value = nextTone
    visible.value = true
    if (autoHideMs > 0) scheduleHide(autoHideMs)
  }

  function setMetadata(next: Live2DPetBubbleMetadata | null): void {
    metadata.value = next
    if (next?.compactText) {
      compactText.value = next.compactText
    }
  }

  function startReply(): void {
    replyText = ''
    compactText.value = null
    metadata.value = null
    positiveFeedbackAcknowledged = false
    show('...')
  }

  function appendChunk(value: string, compactValue?: string | null): void {
    if (!value) return
    replyText = `${replyText}${value}`.trimStart()
    const resolvedCompact = compactValue !== undefined ? compactValue : compactText.value
    show(replyText, 'normal', 0, resolvedCompact, metadata.value)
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
      const expiredMetadata = metadata.value
      const wasPositivelyAcknowledged = positiveFeedbackAcknowledged
      positiveFeedbackAcknowledged = false
      replyText = ''
      visible.value = false
      metadata.value = null
      compactText.value = null
      if (!wasPositivelyAcknowledged) {
        options.onAutoHide?.(expiredMetadata)
      }
    }, delayMs)
  }

  function acknowledgePositiveFeedback(extendDelayMs = BUBBLE_AUTO_HIDE_MS): boolean {
    if (!visible.value) return false
    if (extendDelayMs > 0) {
      scheduleHide(extendDelayMs)
    }
    if (positiveFeedbackAcknowledged) return false
    positiveFeedbackAcknowledged = true
    return true
  }

  function hasPositiveFeedback(): boolean {
    return positiveFeedbackAcknowledged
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
    positiveFeedbackAcknowledged = false
    replyText = ''
    text.value = ''
    compactText.value = null
    metadata.value = null
    visible.value = false
    tone.value = 'normal'
  }

  return {
    text,
    compactText,
    metadata,
    visible,
    tone,
    show,
    setMetadata,
    startReply,
    appendChunk,
    hasReplyText,
    finishReply,
    pauseAutoHide,
    resumeAutoHide,
    acknowledgePositiveFeedback,
    hasPositiveFeedback,
    reset,
    scheduleHide,
    stop: reset
  }
}
