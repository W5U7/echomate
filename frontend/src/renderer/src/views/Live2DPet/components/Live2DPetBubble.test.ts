// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import {
  computePixelPetBubbleAnchor,
  computePixelPetLayout
} from '@renderer/pet/pixel/pixelPetHitMask'
import { LIVE2D_PET_SCALE_OPTIONS } from '@shared/live2dModelContract'

import Live2DPetBubble from './Live2DPetBubble.vue'

describe('Live2DPetBubble compact & interactive compatibility', () => {
  it('renders compactText when maxBottomPx < 120 and full text in normal mode', async () => {
    const wrapper = mount(Live2DPetBubble, {
      props: {
        visible: true,
        text: '那个 TS2345 看起来是漏了空值判断，要不要顺手加上？',
        compactText: 'TS2345 像漏了空值判断哦',
        tone: 'normal',
        interactive: true,
        maxBottomPx: 96
      }
    })

    expect(wrapper.find('.pet-bubble').classes()).toContain('is-compact')
    expect(wrapper.find('.pet-bubble').classes()).toContain('is-interactive')
    expect(wrapper.find('p').text()).toBe('TS2345 像漏了空值判断哦')
    expect(wrapper.find('.pet-bubble-footer').exists()).toBe(false)

    await wrapper.setProps({ maxBottomPx: 180 })
    expect(wrapper.find('.pet-bubble').classes()).not.toContain('is-compact')
    expect(wrapper.find('p').text()).toBe('那个 TS2345 看起来是漏了空值判断，要不要顺手加上？')
    expect(wrapper.find('.pet-bubble-footer').exists()).toBe(true)
  })

  it('emits hoverChange, handoff, and stops propagation on dismiss button click', async () => {
    const wrapper = mount(Live2DPetBubble, {
      props: {
        visible: true,
        text: '测试全部通过啦',
        compactText: '测试全过啦',
        tone: 'normal',
        interactive: true,
        maxBottomPx: 160
      }
    })

    const bubble = wrapper.find('.pet-bubble')
    await bubble.trigger('mouseenter')
    await bubble.trigger('mouseleave')
    expect(wrapper.emitted('hoverChange')).toEqual([[true], [false]])

    await wrapper.find('.pet-bubble-close').trigger('click')
    expect(wrapper.emitted('dismiss')).toHaveLength(1)
    expect(wrapper.emitted('handoff')).toBeUndefined()

    await bubble.trigger('click')
    expect(wrapper.emitted('handoff')).toHaveLength(1)
  })

  it('keeps non-interactive error bubbles click-through without emitting handoff or rendering dismiss controls', async () => {
    const wrapper = mount(Live2DPetBubble, {
      props: {
        visible: true,
        text: '连接中断',
        tone: 'error',
        interactive: false,
        maxBottomPx: 160
      }
    })

    const bubble = wrapper.find('.pet-bubble')
    expect(bubble.classes()).toContain('is-error')
    expect(bubble.classes()).not.toContain('is-interactive')
    expect(wrapper.find('.pet-bubble-close').exists()).toBe(false)

    await bubble.trigger('click')
    expect(wrapper.emitted('handoff')).toBeUndefined()
  })

  it('Phase 2 METRIC-P10 & OPT-CAT-E5/OPT-SLIME-E2: differentiates species bubble skins, slime compact threshold, and guarantees >= 4px clearance across all 6 scales', async () => {
    const wrapper = mount(Live2DPetBubble, {
      props: {
        visible: true,
        text: '熬夜写代码记得早点睡。',
        compactText: '别熬夜哦',
        tone: 'normal',
        interactive: true,
        maxBottomPx: 180,
        pixelStyle: 'cat'
      }
    })
    expect(wrapper.find('.pet-bubble').classes()).toContain('style-cat')
    expect(wrapper.find('.pet-bubble-handoff-hint').text()).toBe('勉强聊聊 ↗')

    await wrapper.setProps({ pixelStyle: 'dog' })
    expect(wrapper.find('.pet-bubble').classes()).toContain('style-dog')
    expect(wrapper.find('.pet-bubble-handoff-hint').text()).toBe('一起聊聊 ↗')

    await wrapper.setProps({ pixelStyle: 'slime' })
    expect(wrapper.find('.pet-bubble').classes()).toContain('style-slime')
    expect(wrapper.find('.pet-bubble-handoff-hint').text()).toBe('啵唧聊聊 ↗')

    // At maxBottomPx=108 (available=98px), low-profile slime stays non-compact while cat switches to compact
    await wrapper.setProps({ maxBottomPx: 108, pixelStyle: 'slime' })
    expect(wrapper.find('.pet-bubble').classes()).not.toContain('is-compact')
    await wrapper.setProps({ maxBottomPx: 108, pixelStyle: 'cat' })
    expect(wrapper.find('.pet-bubble').classes()).toContain('is-compact')

    // Across all 6 scales (0.25x..1.5x), bubble anchor maintains >= 4px head clearance and >= 6px extra retreat for slime crown-pop
    for (const option of LIVE2D_PET_SCALE_OPTIONS) {
      const width = Math.round(360 * option.value)
      const height = Math.round(520 * option.value)
      const layout = computePixelPetLayout(width, height, 'pet')
      for (const style of ['cat', 'dog', 'slime'] as const) {
        const topRow = getPixelPetManifest(style).silhouetteByFrame.normal_0.top
        const anchor = computePixelPetBubbleAnchor(layout, topRow)
        expect(anchor.headTopPx - anchor.maxBubbleBottomPx).toBeGreaterThanOrEqual(4)
        if (style === 'slime') {
          const crownPopAnchor = computePixelPetBubbleAnchor(layout, Math.max(0, topRow - 2), 6)
          expect(
            anchor.maxBubbleBottomPx - crownPopAnchor.maxBubbleBottomPx
          ).toBeGreaterThanOrEqual(6)
        }
      }
    }
  })

  it('Phase 3 Bug 1: clamps bubble margins and top floor against left, right, and top viewportInsets overhangs with tight-top fallback', async () => {
    const origInnerWidth = window.innerWidth
    const origInnerHeight = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 520 })

    try {
      const wrapper = mount(Live2DPetBubble, {
        props: {
          visible: true,
          text: '休息一下喝口水吧，写代码别忘了抬头看看远处～',
          compactText: '记得喝口水～',
          tone: 'normal',
          interactive: true,
          maxBottomPx: 280,
          pixelStyle: 'cat',
          viewportInsets: { left: 108, right: 0, top: 0, bottom: 24 }
        }
      })

      // 1. Left overhang (108px): bubble left margin >= 108 + 8 = 116px
      let bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(Number.parseInt(bubbleEl.style.left, 10)).toBeGreaterThanOrEqual(116)
      expect(Number.parseInt(bubbleEl.style.right, 10)).toBeGreaterThanOrEqual(12)
      expect(wrapper.find('.pet-bubble-close').exists()).toBe(true)

      // 2. Right overhang (80px): bubble right margin >= 80 + 8 = 88px (close button stays inside monitor)
      await wrapper.setProps({
        viewportInsets: { left: 0, right: 80, top: 0, bottom: 24 }
      })
      bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(Number.parseInt(bubbleEl.style.right, 10)).toBeGreaterThanOrEqual(88)
      expect(Number.parseInt(bubbleEl.style.left, 10)).toBeGreaterThanOrEqual(12)

      // 3. Moderate top overhang (top = 200 -> topFloor = 208, availableAboveHead = 72px >= 36px & < 110px -> compact above head)
      await wrapper.setProps({
        viewportInsets: { left: 0, right: 0, top: 200, bottom: 0 }
      })
      bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(wrapper.find('.pet-bubble').classes()).toContain('is-compact')
      expect(wrapper.find('.pet-bubble').classes()).not.toContain('is-top-fallback')
      expect(Number.parseInt(bubbleEl.style.top, 10)).toBeGreaterThanOrEqual(208)
      expect(Number.parseInt(bubbleEl.style.maxHeight, 10)).toBe(72)

      // 4. Severe top overhang (perched near top / macOS menu bar: top = 280 -> availableAboveHead = -8 < 36px)
      //    Clean fallback keeps bubble strictly inside visible workArea (top >= 288px) with readable compact height!
      await wrapper.setProps({
        viewportInsets: { left: 0, right: 80, top: 280, bottom: 0 }
      })
      bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(wrapper.find('.pet-bubble').classes()).toContain('is-compact')
      expect(wrapper.find('.pet-bubble').classes()).toContain('is-top-fallback')
      expect(wrapper.find('p').text()).toBe('记得喝口水～')
      expect(Number.parseInt(bubbleEl.style.top, 10)).toBeGreaterThanOrEqual(288)
      expect(Number.parseInt(bubbleEl.style.right, 10)).toBeGreaterThanOrEqual(88)
      expect(Number.parseInt(bubbleEl.style.maxHeight, 10)).toBeGreaterThanOrEqual(36)
      expect(Number.parseInt(bubbleEl.style.maxHeight, 10)).toBeLessThanOrEqual(96)

      // 5. Severe bottom overhang (dragged partway behind taskbar: bottom=260 -> visible bottom = 520 - 268 = 252 < maxBottomPx=280)
      //    Bubble maxHeight clamps to visible bottom above taskbar (252 - 10 = 242px) instead of clipping behind taskbar!
      await wrapper.setProps({
        viewportInsets: { left: 0, right: 0, top: 0, bottom: 260 }
      })
      bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(wrapper.find('.pet-bubble').classes()).not.toContain('is-top-fallback')
      expect(Number.parseInt(bubbleEl.style.maxHeight, 10)).toBe(242)

      // 6. Extreme left overhang (only 42px visible: left=318, right=0): trims overhanging cushion down to >= 318
      //    while keeping right margin >= 2px so close button isn't jammed to 0px
      await wrapper.setProps({
        viewportInsets: { left: 318, right: 0, top: 0, bottom: 0 }
      })
      bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(Number.parseInt(bubbleEl.style.left, 10)).toBeGreaterThanOrEqual(318)
      expect(Number.parseInt(bubbleEl.style.right, 10)).toBeGreaterThanOrEqual(2)

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight })
    }
  })
})
