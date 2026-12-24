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
})
