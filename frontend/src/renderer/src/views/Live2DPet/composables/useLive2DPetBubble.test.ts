import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useLive2DPetBubble } from './useLive2DPetBubble'

describe('useLive2DPetBubble hover pause and resume', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('pauses auto-hide countdown while hovered and resumes cleanly on mouse leave', () => {
    const bubble = useLive2DPetBubble()
    bubble.show('你好呀，休息一下吧', 'normal', 4000)
    expect(bubble.visible.value).toBe(true)

    // Advance 2500ms, then hover
    vi.advanceTimersByTime(2500)
    bubble.pauseAutoHide()

    // Even after 10 seconds hovered, bubble stays visible
    vi.advanceTimersByTime(10000)
    expect(bubble.visible.value).toBe(true)

    // Mouse leaves: remaining ~1500ms resumes
    bubble.resumeAutoHide()
    vi.advanceTimersByTime(1400)
    expect(bubble.visible.value).toBe(true)

    vi.advanceTimersByTime(200)
    expect(bubble.visible.value).toBe(false)
  })

  it('clears stale compactText and metadata on standalone show() while preserving compactText across multi-chunk streaming', () => {
    const bubble = useLive2DPetBubble()
    bubble.show('主动画布长文案', 'normal', 0, '短文案', {
      characterId: 7,
      interactionId: 'int-1',
      observationId: 'obs-1',
      proactiveMessageId: 101,
      bubbleText: '主动画布长文案',
      compactText: '短文案',
      topicTag: 'coding',
      appCategory: 'ide'
    })
    expect(bubble.compactText.value).toBe('短文案')
    expect(bubble.metadata.value?.interactionId).toBe('int-1')

    // Standalone error/status show() must NOT retain old compactText or handoff metadata
    bubble.show('发送失败，请稍后重试', 'error', 3600)
    expect(bubble.text.value).toBe('发送失败，请稍后重试')
    expect(bubble.tone.value).toBe('error')
    expect(bubble.compactText.value).toBeNull()
    expect(bubble.metadata.value).toBeNull()

    // Multi-chunk streaming keeps chunk 0 compactText when subsequent chunks omit compactValue
    bubble.startReply()
    bubble.appendChunk('第一段', '紧凑首段')
    bubble.appendChunk('第二段')
    expect(bubble.text.value).toBe('第一段第二段')
    expect(bubble.compactText.value).toBe('紧凑首段')
  })

  it('deduplicates positive feedback, extends auto-hide timer, suppresses onAutoHide, and resets on next bubble', () => {
    const onAutoHide = vi.fn()
    const bubble = useLive2DPetBubble({ onAutoHide })
    bubble.show('汪！陪我玩一会儿嘛', 'normal', 5200, '陪我玩嘛', {
      characterId: 1,
      interactionId: 'int-dog-1',
      observationId: null,
      proactiveMessageId: 11,
      bubbleText: '汪！陪我玩一会儿嘛',
      compactText: '陪我玩嘛',
      topicTag: 'periodic_checkin',
      appCategory: null
    })

    vi.advanceTimersByTime(4000)
    expect(bubble.acknowledgePositiveFeedback(5200)).toBe(true)
    expect(bubble.acknowledgePositiveFeedback(5200)).toBe(false)
    expect(bubble.hasPositiveFeedback()).toBe(true)

    // Extended countdown keeps bubble alive past original 5200ms deadline
    vi.advanceTimersByTime(3000)
    expect(bubble.visible.value).toBe(true)

    // Once extended timer finishes, bubble hides WITHOUT firing onAutoHide (no false bubble_ignored!)
    vi.advanceTimersByTime(2500)
    expect(bubble.visible.value).toBe(false)
    expect(onAutoHide).not.toHaveBeenCalled()

    // Next fresh bubble resets acknowledgment and reports onAutoHide normally if ignored
    bubble.show('下一条主动提醒', 'normal', 2000, null, {
      characterId: 1,
      interactionId: 'int-dog-2',
      observationId: null,
      proactiveMessageId: 12,
      bubbleText: '下一条主动提醒',
      compactText: null,
      topicTag: 'periodic_checkin',
      appCategory: null
    })
    expect(bubble.hasPositiveFeedback()).toBe(false)
    vi.advanceTimersByTime(2100)
    expect(bubble.visible.value).toBe(false)
    expect(onAutoHide).toHaveBeenCalledTimes(1)
    expect(onAutoHide.mock.calls[0][0]?.interactionId).toBe('int-dog-2')
  })
})
