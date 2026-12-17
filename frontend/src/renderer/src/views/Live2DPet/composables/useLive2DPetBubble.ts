import { ref, type Ref } from 'vue'

export const BUBBLE_AUTO_HIDE_MS = 5200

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
    compactValue?: string | null
  ) => void
  setMetadata: (next: Live2DPetBubbleMetadata | null) => void
  startReply: () => void
  appendChunk: (value: string, compactValue?: string | null) => void
  hasReplyText: () => boolean
  finishReply: () => void
  pauseHide: () => void
  resumeHide: (delayMs?: number) => void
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
  let pendingHideDelayMs = 0
  let hidePaused = false

  function show(
    value: string,
    nextTone: Live2DPetBubbleTone = 'normal',
    autoHideMs = 0,
    compactValue?: string | null
  ): void {
    const nextText = value.trim()
    if (!nextText) return

    clearHideTimer()
    text.value = nextText
    if (compactValue !== undefined) {
      compactText.value = compactValue?.trim() || null
    }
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
    show('...')
  }

  function appendChunk(value: string, compactValue?: string | null): void {
    if (!value) return
    replyText = `${replyText}${value}`.trimStart()
    show(replyText, 'normal', 0, compactValue)
  }

  function hasReplyText(): boolean {
    return !!replyText
  }

  function finishReply(): void {
    replyText = ''
  }

  function scheduleHide(delayMs: number): void {
    clearHideTimer()
    pendingHideDelayMs = delayMs
    if (hidePaused || delayMs <= 0) return
    hideTimer = setTimeout(() => {
      hideTimer = null
      pendingHideDelayMs = 0
      const expiredMetadata = metadata.value
      visible.value = false
      metadata.value = null
      compactText.value = null
      options.onAutoHide?.(expiredMetadata)
    }, delayMs)
  }

  function pauseHide(): void {
    hidePaused = true
    clearHideTimer()
  }

  function resumeHide(delayMs?: number): void {
    hidePaused = false
    const effectiveDelay = delayMs ?? (pendingHideDelayMs || BUBBLE_AUTO_HIDE_MS)
    if (visible.value && effectiveDelay > 0) {
      scheduleHide(effectiveDelay)
    }
  }

  function clearHideTimer(): void {
    if (!hideTimer) return
    clearTimeout(hideTimer)
    hideTimer = null
  }

  function reset(): void {
    clearHideTimer()
    hidePaused = false
    pendingHideDelayMs = 0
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
    pauseHide,
    resumeHide,
    reset,
    scheduleHide,
    stop: reset
  }
}
