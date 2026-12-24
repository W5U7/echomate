import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it } from 'vitest'

import BirthdayFields from './BirthdayFields.vue'

describe('BirthdayFields', () => {
  it('preserves remaining year/month and emits incompleteChange(true) when clearing only day', async () => {
    const wrapper = mount(BirthdayFields, {
      props: {
        modelValue: '2000-02-17'
      }
    })

    const selects = wrapper.findAll('select')
    expect(selects).toHaveLength(3)
    expect((selects[0].element as HTMLSelectElement).value).toBe('2000')
    expect((selects[1].element as HTMLSelectElement).value).toBe('02')
    expect((selects[2].element as HTMLSelectElement).value).toBe('17')

    await selects[2].setValue('')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([''])
    expect(wrapper.emitted('incompleteChange')?.at(-1)).toEqual([true])

    // Simulate parent v-model reflecting the emitted empty string back into modelValue
    await wrapper.setProps({ modelValue: '' })
    await nextTick()

    expect((selects[0].element as HTMLSelectElement).value).toBe('2000')
    expect((selects[1].element as HTMLSelectElement).value).toBe('02')
    expect((selects[2].element as HTMLSelectElement).value).toBe('')
    expect(wrapper.emitted('incompleteChange')?.at(-1)).toEqual([true])

    wrapper.unmount()
  })

  it('clears all selects when parent externally resets modelValue to empty string', async () => {
    const wrapper = mount(BirthdayFields, {
      props: {
        modelValue: '2000-02-17'
      }
    })

    await wrapper.setProps({ modelValue: '' })
    await nextTick()

    const selects = wrapper.findAll('select')
    expect((selects[0].element as HTMLSelectElement).value).toBe('')
    expect((selects[1].element as HTMLSelectElement).value).toBe('')
    expect((selects[2].element as HTMLSelectElement).value).toBe('')
    expect(wrapper.emitted('incompleteChange')?.at(-1)).toEqual([false])

    wrapper.unmount()
  })
})
