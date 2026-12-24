// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it } from 'vitest'

import MainWindowCloseDialog from './MainWindowCloseDialog.vue'

describe('MainWindowCloseDialog mount lifecycle', () => {
  it('registers Escape listener and focuses primary action immediately when mounted visible', async () => {
    const wrapper = mount(MainWindowCloseDialog, {
      attachTo: document.body,
      props: { visible: true }
    })

    await nextTick()
    const primaryButton = wrapper.get('button.tray-button').element as HTMLButtonElement
    expect(document.activeElement).toBe(primaryButton)

    // Press Escape on window without clicking inside the dialog first
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    expect(wrapper.emitted('confirm')?.[0]).toEqual([{ decision: 'cancel', remember: false }])
    expect(wrapper.emitted('update:visible')?.[0]).toEqual([false])

    // Once hidden, window Escape listener is detached cleanly
    await wrapper.setProps({ visible: false })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    expect(wrapper.emitted('confirm')).toHaveLength(1)

    wrapper.unmount()
  })
})
