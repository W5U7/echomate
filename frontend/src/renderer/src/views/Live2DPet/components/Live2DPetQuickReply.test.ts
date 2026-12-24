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
})
