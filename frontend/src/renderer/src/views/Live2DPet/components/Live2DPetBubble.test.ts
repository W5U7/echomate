// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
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
      //    With compact 5px downward pixel tail, box maxHeight reserves 5px (67px) so box + tail stays strictly <= 72px!
      await wrapper.setProps({
        viewportInsets: { left: 0, right: 0, top: 200, bottom: 0 }
      })
      bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(wrapper.find('.pet-bubble').classes()).toContain('is-compact')
      expect(wrapper.find('.pet-bubble').classes()).not.toContain('is-top-fallback')
      expect(Number.parseInt(bubbleEl.style.top, 10)).toBeGreaterThanOrEqual(208)
      expect(Number.parseInt(bubbleEl.style.maxHeight, 10)).toBe(67)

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
      expect(Number.parseInt(bubbleEl.style.maxHeight, 10)).toBeLessThanOrEqual(76)

      // 5. Severe bottom overhang (dragged partway behind taskbar: bottom=260 -> visible bottom = 520 - 268 = 252 < maxBottomPx=280)
      //    Bubble maxHeight reserves 6px normal tail so box + tail clamps cleanly to 242px above taskbar (236 + 6 = 242)!
      await wrapper.setProps({
        viewportInsets: { left: 0, right: 0, top: 0, bottom: 260 }
      })
      bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(wrapper.find('.pet-bubble').classes()).not.toContain('is-top-fallback')
      expect(Number.parseInt(bubbleEl.style.maxHeight, 10)).toBe(236)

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

  it('Phase A3 METRIC-A3: renders pixel tail without clipping or face overlap across 0.25x/0.5x/1.0x/1.5x scales, converges top-fallback height, and removes SaaS blue & cat dog-ear fold', async () => {
    const origInnerWidth = window.innerWidth
    const origInnerHeight = window.innerHeight
    const origRaf = window.requestAnimationFrame
    const origCancelRaf = window.cancelAnimationFrame
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0)
      return 1
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = () => undefined

    try {
      const targetScales = [0.25, 0.5, 1, 1.5] as const
      for (const scale of targetScales) {
        const width = Math.round(360 * scale)
        const height = Math.round(520 * scale)
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })

        const layout = computePixelPetLayout(width, height, 'pet')
        for (const style of ['cat', 'dog', 'slime'] as const) {
          const manifest = getPixelPetManifest(style)
          const anchor = computePixelPetBubbleAnchor(
            layout,
            manifest.silhouetteByFrame.normal_0.top
          )
          const eyeTopPx = Math.round(layout.spriteTopCss + manifest.faceAnchor.eyeY * layout.zoom)

          const wrapper = mount(Live2DPetBubble, {
            props: {
              visible: true,
              text: '今天也要保持好心情，写完这段就休息一会儿吧～',
              compactText: '写完就休息～',
              tone: 'normal',
              interactive: true,
              maxBottomPx: anchor.maxBubbleBottomPx,
              pixelStyle: style
            }
          })

          const bubble = wrapper.find('.pet-bubble')
          const bubbleEl = bubble.element as HTMLElement
          // Inner content container isolates text clipping from outer pixel tail
          expect(wrapper.find('.pet-bubble-content p').exists()).toBe(true)

          // Test both normal-height and overflowing tall bubbles so tail reserve is enforced unconditionally
          const simulatedHeights = [scale <= 0.25 ? 36 : scale <= 0.5 ? 52 : 68, 220]
          for (const simulatedHeight of simulatedHeights) {
            Object.defineProperty(bubbleEl, 'offsetHeight', {
              configurable: true,
              value: simulatedHeight
            })
            await wrapper.setProps({ text: `缩放 ${scale}x (${simulatedHeight}px)：记得喝口水～` })
            await nextTick()

            const topPx = Number.parseInt(bubbleEl.style.top, 10)
            const maxHeightPx = Number.parseInt(bubbleEl.style.maxHeight, 10)
            const effectiveBoxHeight = Math.min(simulatedHeight, maxHeightPx)
            const hasTail = bubble.classes().includes('has-tail')
            const tailProtrusionPx = hasTail ? (bubble.classes().includes('is-compact') ? 5 : 6) : 0

            if (scale <= 0.25) {
              expect(hasTail).toBe(false)
            } else {
              expect(hasTail).toBe(true)
            }

            // Even at full maxHeight, tail tip stays strictly within maxBubbleBottomPx and clear of head/eyes
            const visualBottomWithTail = topPx + effectiveBoxHeight + tailProtrusionPx
            expect(visualBottomWithTail).toBeLessThanOrEqual(anchor.maxBubbleBottomPx)
            expect(visualBottomWithTail).toBeLessThanOrEqual(anchor.headTopPx)
            expect(visualBottomWithTail).toBeLessThan(eyeTopPx)
          }

          wrapper.unmount()
        }
      }

      // Tight non-compact slime space (available=96px -> maxHeight=90px after 6px tail) dynamically reduces --bubble-line-clamp so footer is never clipped
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 180 })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 260 })
      const slimeTightWrapper = mount(Live2DPetBubble, {
        props: {
          visible: true,
          text: '四行长文本测试：保证页脚提示绝对不会被裁切，同时底部尖尾也严守头顶安全线！',
          compactText: '短文本～',
          tone: 'normal',
          interactive: true,
          maxBottomPx: 160,
          pixelStyle: 'slime',
          viewportInsets: { left: 0, right: 0, top: 56, bottom: 0 }
        }
      })
      const slimeTightEl = slimeTightWrapper.find('.pet-bubble').element as HTMLElement
      expect(slimeTightWrapper.find('.pet-bubble').classes()).not.toContain('is-compact')
      expect(slimeTightWrapper.find('.pet-bubble').classes()).toContain('has-tail')
      expect(Number.parseInt(slimeTightEl.style.maxHeight, 10)).toBe(90)
      expect(Number.parseInt(slimeTightEl.style.getPropertyValue('--bubble-line-clamp'), 10)).toBe(
        2
      )
      slimeTightWrapper.unmount()

      // Asymmetric overhang shifts tail pointer back toward pet head; extreme narrow overhang & tight-top hide tail
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 520 })
      const edgeWrapper = mount(Live2DPetBubble, {
        props: {
          visible: true,
          text: '贴边也看得到尖尾～',
          compactText: '贴边尖尾～',
          tone: 'normal',
          interactive: true,
          maxBottomPx: 280,
          pixelStyle: 'dog',
          viewportInsets: { left: 108, right: 0, top: 0, bottom: 0 }
        }
      })
      const edgeBubble = edgeWrapper.find('.pet-bubble')
      expect(edgeBubble.classes()).toContain('has-tail')
      expect(
        (edgeBubble.element as HTMLElement).style.getPropertyValue('--bubble-tail-left')
      ).toContain('calc(50% - 52px)')

      // Tight-top fallback hides tail and converges maxHeight cap to <= 76px
      await edgeWrapper.setProps({
        viewportInsets: { left: 0, right: 0, top: 280, bottom: 0 }
      })
      expect(edgeBubble.classes()).toContain('is-top-fallback')
      expect(edgeBubble.classes()).not.toContain('has-tail')
      expect(
        Number.parseInt((edgeBubble.element as HTMLElement).style.maxHeight, 10)
      ).toBeLessThanOrEqual(76)

      // Extreme narrow width (< 56px) hides tail automatically
      await edgeWrapper.setProps({
        viewportInsets: { left: 318, right: 0, top: 0, bottom: 0 }
      })
      expect(edgeBubble.classes()).not.toContain('has-tail')
      edgeWrapper.unmount()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight })
      window.requestAnimationFrame = origRaf
      window.cancelAnimationFrame = origCancelRaf
    }

    // Source CSS guard: pixel 2px outline + hard offset shadow, unified slime opacity (zero tail seam), compact close clearance, no SaaS blue / dog teal / cat sticky fold
    const source = readFileSync(resolve(__dirname, 'Live2DPetBubble.vue'), 'utf8')
    expect(source).toContain('overflow: visible;')
    expect(source).toContain('border: 2px solid var(--bubble-border);')
    expect(source).toContain('box-shadow: 0 3px 0 var(--bubble-shadow);')
    expect(source).toContain('--bubble-bg: #ecfaff;')
    expect(source).toContain('--bubble-tail-bg: #ecfaff;')
    expect(source).toContain('opacity: 0.94;')
    expect(source).not.toMatch(/#5277ff|82,\s*119,\s*255/i)
    expect(source).not.toMatch(/#43b398|67,\s*179,\s*152/i)
    expect(source).not.toContain('linear-gradient(135deg, #f6ac63')
  })
})
