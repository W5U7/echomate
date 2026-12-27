import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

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

      // Severe bottom overhang clamps compact HUD (62px tall) so top stays >= topFloor (8px)
      await wrapper.setProps({
        viewportInsets: { left: 81, right: 0, top: 0, bottom: 340 }
      })
      expect(Number.parseInt(el.style.bottom, 10)).toBe(390 - 8 - 62)

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight })
    }
  })

  it('Phase A3 METRIC-A3: synchronizes species theme classes across cat/dog/slime and eliminates hardcoded #5277ff SaaS blue', async () => {
    const wrapper = mount(Live2DPetQuickReply, {
      props: {
        visible: true,
        sending: false,
        scaleMultiplier: 1
      }
    })

    const form = wrapper.find('form.quick-reply-hud')
    expect(form.classes()).not.toContain('style-cat')
    expect(form.classes()).not.toContain('style-dog')
    expect(form.classes()).not.toContain('style-slime')

    for (const style of ['cat', 'dog', 'slime'] as const) {
      await wrapper.setProps({ pixelStyle: style })
      expect(form.classes()).toContain(`style-${style}`)
      for (const other of ['cat', 'dog', 'slime'] as const) {
        if (other !== style) {
          expect(form.classes()).not.toContain(`style-${other}`)
        }
      }
    }

    // Species theme persists cleanly in compact/micro layouts alongside openChat chip
    await wrapper.setProps({ scaleMultiplier: 0.5, pixelStyle: 'dog' })
    expect(form.classes()).toContain('style-dog')
    expect(form.classes()).toContain('is-compact')
    expect(wrapper.find('button.quick-reply-open-chat').exists()).toBe(true)

    await wrapper.setProps({ pixelStyle: null })
    expect(form.classes()).not.toContain('style-dog')
    wrapper.unmount()

    const source = readFileSync(resolve(__dirname, 'Live2DPetQuickReply.vue'), 'utf8')
    expect(source).toContain('border: 2px solid var(--qr-border);')
    expect(source).toContain('box-shadow: 0 3px 0 var(--qr-shadow);')
    expect(source).toContain('--qr-send-bg: #d95f76;')
    expect(source).toContain('--qr-send-bg: #df8334;')
    expect(source).toContain('--qr-send-bg: #2fa3f7;')
    expect(source).not.toMatch(/#5277ff|82,\s*119,\s*255/i)
  })
})
