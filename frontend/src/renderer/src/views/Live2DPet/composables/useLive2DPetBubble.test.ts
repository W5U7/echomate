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
})
