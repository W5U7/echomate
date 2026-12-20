import { ref } from 'vue'
import { describe, expect, it } from 'vitest'

import { useChatViewport } from './useChatViewport'

function createFakeScrollElement(metrics: {
  scrollHeight: number
  scrollTop: number
  clientHeight: number
}): HTMLElement {
  return metrics as unknown as HTMLElement
}

describe('useChatViewport sticky bottom detection', () => {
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
})
