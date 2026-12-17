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
})
