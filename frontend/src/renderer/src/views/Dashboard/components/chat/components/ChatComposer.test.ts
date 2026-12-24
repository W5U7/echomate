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

    expect(wrapper.get('.quote-card-label').text()).toBe('桌宠屏幕提示')
    expect(wrapper.get('button.quote-card-dismiss').attributes('aria-label')).toBe(
      '取消桌宠屏幕提示引用'
    )
    expect(wrapper.text()).toContain('你在看代码呀')
    await wrapper.get('textarea').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('clearProactiveAnchor')).toHaveLength(1)
  })

  it('distinguishes proactive anchor labels across screen observation, timed proactive message, and quick reply channels', async () => {
    const wrapper = mount(ChatComposer, {
      props: {
        modelValue: '',
        disabled: false,
        pending: false,
        proactiveAnchor: {
          characterId: 7,
          interactionId: 'int-text-1',
          bubbleText: '起来喝口水伸个懒腰吧！',
          proactiveMessageId: 120,
          observationId: null,
          topicTag: 'periodic_checkin',
          appCategory: null
        }
      }
    })

    // Timed/manual text proactive (observationId: null)
    expect(wrapper.get('.quote-card-label').text()).toBe('桌宠主动消息')
    expect(wrapper.get('button.quote-card-dismiss').attributes('aria-label')).toBe(
      '取消桌宠主动消息引用'
    )

    // Quick reply bubble handoff (topicTag: 'quick_reply')
    await wrapper.setProps({
      proactiveAnchor: {
        characterId: 7,
        interactionId: null,
        bubbleText: '今晚吃番茄鸡蛋面吧！',
        proactiveMessageId: null,
        observationId: null,
        topicTag: 'quick_reply',
        appCategory: null
      }
    })
    expect(wrapper.get('.quote-card-label').text()).toBe('桌宠快捷回复')
    expect(wrapper.get('button.quote-card-dismiss').attributes('aria-label')).toBe(
      '取消桌宠快捷回复引用'
    )

    // Whitespace-only observationId falls back to 桌宠主动消息 instead of 桌宠屏幕提示
    await wrapper.setProps({
      proactiveAnchor: {
        characterId: 7,
        interactionId: 'int-text-2',
        bubbleText: '稍作休息一下吧',
        proactiveMessageId: 121,
        observationId: '   ',
        topicTag: 'manual_nudge',
        appCategory: null
      }
    })
    expect(wrapper.get('.quote-card-label').text()).toBe('桌宠主动消息')

    // Screen observation with VLM-generated topicTag 'quick_reply' STILL renders 桌宠屏幕提示
    await wrapper.setProps({
      proactiveAnchor: {
        characterId: 7,
        interactionId: 'int-obs-2',
        bubbleText: '你正在回复快捷消息呀',
        proactiveMessageId: 122,
        observationId: 'obs-2',
        topicTag: 'quick_reply',
        appCategory: 'chat_app'
      }
    })
    expect(wrapper.get('.quote-card-label').text()).toBe('桌宠屏幕提示')

    // Timed/manual text proactive with interactionId and topicTag 'quick_reply' STILL renders 桌宠主动消息
    await wrapper.setProps({
      proactiveAnchor: {
        characterId: 7,
        interactionId: 'int-text-3',
        bubbleText: '顺手提醒你喝水啦',
        proactiveMessageId: 123,
        observationId: null,
        topicTag: 'quick_reply',
        appCategory: null
      }
    })
    expect(wrapper.get('.quote-card-label').text()).toBe('桌宠主动消息')

    // Case-insensitive & whitespace-padded quick_reply without observationId/interactionId renders 桌宠快捷回复
    await wrapper.setProps({
      proactiveAnchor: {
        characterId: 7,
        interactionId: '   ',
        bubbleText: '晚上一起散步吧',
        proactiveMessageId: null,
        observationId: '   ',
        topicTag: ' QUICK_REPLY ',
        appCategory: null
      }
    })
    expect(wrapper.get('.quote-card-label').text()).toBe('桌宠快捷回复')
  })
})
