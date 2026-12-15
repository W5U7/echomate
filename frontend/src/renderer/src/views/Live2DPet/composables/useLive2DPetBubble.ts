import { ref, type Ref } from 'vue'

export const BUBBLE_AUTO_HIDE_MS = 5200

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
    hideTimer = setTimeout(() => {
      hideTimer = null
      visible.value = false
    }, delayMs)
  }

  function clearHideTimer(): void {
    if (!hideTimer) return
    clearTimeout(hideTimer)
    hideTimer = null
  }

  function reset(): void {
    clearHideTimer()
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
    reset,
    scheduleHide,
    stop: reset
  }
}
