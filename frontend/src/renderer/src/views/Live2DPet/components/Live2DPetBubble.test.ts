// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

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
})
