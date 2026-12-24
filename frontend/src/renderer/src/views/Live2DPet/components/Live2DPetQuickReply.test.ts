import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it } from 'vitest'

import Live2DPetQuickReply from './Live2DPetQuickReply.vue'

describe('Live2DPetQuickReply', () => {
  it('resets IME composing state when hidden mid-composition so Enter works after reopening', async () => {
    const wrapper = mount(Live2DPetQuickReply, {
      props: {
        visible: true,
        sending: false
      }
    })

    const input = wrapper.find('input.quick-reply-input')
    await input.trigger('compositionstart')

    // Hide mid-composition without firing compositionend
    await wrapper.setProps({ visible: false })
    await nextTick()

    // Reopen and press Enter
    await wrapper.setProps({ visible: true })
    await nextTick()

    const reopenedInput = wrapper.find('input.quick-reply-input')
    await reopenedInput.setValue('hello')
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    reopenedInput.element.dispatchEvent(enterEvent)
    expect(enterEvent.defaultPrevented).toBe(false)

    await wrapper.find('form').trigger('submit')
    expect(wrapper.emitted('submit')).toEqual([['hello']])

    wrapper.unmount()
  })

  it('degrades smoothly to compact/micro stacked layouts at scaleMultiplier <= 0.5 and supports openChat fallback', async () => {
    const normal = mount(Live2DPetQuickReply, {
      props: { visible: true, sending: false, scaleMultiplier: 1 }
    })
    expect(normal.find('form.quick-reply-hud').classes()).not.toContain('is-compact')
    expect(normal.find('button.quick-reply-open-chat').exists()).toBe(false)
    normal.unmount()

    const compact = mount(Live2DPetQuickReply, {
      props: { visible: true, sending: false, scaleMultiplier: 0.5 }
    })
    expect(compact.find('form.quick-reply-hud').classes()).toContain('is-compact')
    expect(compact.find('form.quick-reply-hud').classes()).not.toContain('is-micro')
    expect(compact.find('button.quick-reply-open-chat').exists()).toBe(true)
    compact.unmount()

    const micro = mount(Live2DPetQuickReply, {
      props: { visible: true, sending: false, scaleMultiplier: 0.25 }
    })
    expect(micro.find('form.quick-reply-hud').classes()).toContain('is-compact')
    expect(micro.find('form.quick-reply-hud').classes()).toContain('is-micro')
    await micro.find('input.quick-reply-input').setValue('加油')
    await micro.find('form.quick-reply-hud').trigger('submit')
    expect(micro.emitted('submit')).toEqual([['加油']])
    await micro.find('button.quick-reply-open-chat').trigger('click')
    expect(micro.emitted('openChat')).toHaveLength(1)
    micro.unmount()
  })

  it('switches to compact layout and clamps HUD margins when viewportInsets narrow effective visible width', async () => {
    const origInnerWidth = window.innerWidth
    const origInnerHeight = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 270 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 390 })

    try {
      // 0.75x window (270px) overhanging left by 81px -> effective visible width = 189px < 220px -> compact stacked layout
      const wrapper = mount(Live2DPetQuickReply, {
        props: {
          visible: true,
          sending: false,
          scaleMultiplier: 0.75,
          viewportInsets: { left: 81, right: 0, top: 0, bottom: 18 }
        }
      })

      const form = wrapper.find('form.quick-reply-hud')
      expect(form.classes()).toContain('is-compact')
      const el = form.element as HTMLElement
      expect(el.style.left).toContain('calc(50% +')
      expect(el.style.bottom).toBe('26px')
      expect(el.style.maxWidth).toBe('calc(100% - 93px)')

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight })
    }
  })
})
