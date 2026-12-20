import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import ChatComposer from './ChatComposer.vue'

describe('ChatComposer IME and keyboard behavior', () => {
  it('does not submit on Enter while IME composition is active', async () => {
    const wrapper = mount(ChatComposer, {
      props: {
        modelValue: 'nihao',
        disabled: false,
        pending: false
      }
    })

    const textarea = wrapper.get('textarea')
    await textarea.trigger('compositionstart')
    await textarea.trigger('keydown', { key: 'Enter', isComposing: true })
    expect(wrapper.emitted('send')).toBeUndefined()

    await textarea.trigger('compositionend')
    await textarea.trigger('keydown', { key: 'Enter', keyCode: 229 })
    expect(wrapper.emitted('send')).toBeUndefined()

    await textarea.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(wrapper.emitted('send')).toBeUndefined()

    await textarea.trigger('keydown', { key: 'Enter', isComposing: false })
    expect(wrapper.emitted('send')).toHaveLength(1)
  })

  it('renders an inline quote preview bar, dismisses via button or Escape, and blocks sending empty body', async () => {
    const wrapper = mount(ChatComposer, {
      props: {
        modelValue: '',
        disabled: false,
        pending: false,
        quotedMessage: {
          sourceId: 12,
          senderLabel: '小猫',
          snippet: '你今天倒是挺准时啊，这会儿才来找我。'
        }
      }
    })

    expect(wrapper.text()).toContain('回复 小猫')
    expect(wrapper.text()).toContain('你今天倒是挺准时啊，这会儿才来找我。')
    expect(wrapper.get('textarea').attributes('placeholder')).toBe('回复 小猫…')
    expect(wrapper.get('button.send-btn').attributes('disabled')).toBeDefined()

    // Escape dismisses quote preview
    await wrapper.get('textarea').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('clearQuote')).toHaveLength(1)

    // Dismiss button also emits clearQuote
    await wrapper.get('button.quote-card-dismiss').trigger('click')
    expect(wrapper.emitted('clearQuote')).toHaveLength(2)
  })

  it('dismisses proactive anchor on Escape when no message quote is active', async () => {
    const wrapper = mount(ChatComposer, {
      props: {
        modelValue: '嗯嗯',
        disabled: false,
        pending: false,
        proactiveAnchor: {
          characterId: 7,
          interactionId: 'int-1',
          bubbleText: '你在看代码呀',
          proactiveMessageId: 99,
          observationId: 'obs-1'
        }
      }
    })

    expect(wrapper.text()).toContain('桌宠屏幕提示')
    expect(wrapper.text()).toContain('你在看代码呀')
    await wrapper.get('textarea').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('clearProactiveAnchor')).toHaveLength(1)
  })
})
