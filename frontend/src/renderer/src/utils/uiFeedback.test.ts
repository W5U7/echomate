// @vitest-environment jsdom
import { h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AppConfirmDialog from '@renderer/components/AppConfirmDialog.vue'
import AppToastHost from '@renderer/components/AppToastHost.vue'
import {
  clearToasts,
  confirmDialog,
  dismissToast,
  notify,
  resetConfirmDialogs,
  toastItems
} from './uiFeedback'

describe('uiFeedback', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clearToasts()
    resetConfirmDialogs()
  })

  afterEach(() => {
    clearToasts()
    resetConfirmDialogs()
    vi.useRealTimers()
  })

  it('pushes typed toasts, groups duplicates when requested, and auto-dismisses', () => {
    notify.success('保存成功')
    notify({ message: '欢迎回来', type: 'info', grouping: true, duration: 2000 })
    notify({ message: '欢迎回来', type: 'info', grouping: true, duration: 2000 })

    expect(toastItems.value).toHaveLength(2)
    expect(toastItems.value[0]).toMatchObject({ type: 'success', message: '保存成功', count: 1 })
    expect(toastItems.value[1]).toMatchObject({ type: 'info', message: '欢迎回来', count: 2 })

    vi.advanceTimersByTime(2000)
    expect(toastItems.value).toHaveLength(1)
    expect(toastItems.value[0]?.message).toBe('保存成功')

    dismissToast(toastItems.value[0]!.id)
    expect(toastItems.value).toHaveLength(0)
  })

  it('renders toasts in AppToastHost and closes on button click', async () => {
    const wrapper = mount(AppToastHost, {
      global: { stubs: { Teleport: true } }
    })

    notify.error('请求失败', { customClass: 'em-companion-toast' })
    await nextTick()

    const toastEl = wrapper.find('.em-toast')
    expect(toastEl.exists()).toBe(true)
    expect(toastEl.classes()).toContain('em-toast--error')
    expect(toastEl.classes()).toContain('em-companion-toast')
    expect(toastEl.text()).toContain('请求失败')

    await wrapper.find('.em-toast__close').trigger('click')
    await nextTick()
    expect(wrapper.find('.em-toast').exists()).toBe(false)
    wrapper.unmount()
  })

  it('resolves confirmDialog on confirm and rejects with cancel/close on dismissal', async () => {
    const wrapper = mount(AppConfirmDialog, {
      global: { stubs: { Teleport: true } }
    })

    const firstPromise = confirmDialog('删除后无法恢复', '删除确认', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      confirmTone: 'danger',
      customClass: 'em-farewell-dialog'
    })
    await nextTick()

    expect(wrapper.find('.em-dialog__title').text()).toBe('删除确认')
    expect(wrapper.find('.em-dialog__message-text').text()).toBe('删除后无法恢复')
    expect(wrapper.find('.em-dialog__btn--danger').text()).toBe('删除')
    expect(wrapper.find('.em-dialog').classes()).toContain('em-farewell-dialog')

    await wrapper.find('.em-dialog__btn--danger').trigger('click')
    await expect(firstPromise).resolves.toBe('confirm')

    const secondPromise = confirmDialog(
      h('div', { class: 'custom-vnode' }, [h('strong', '隐私提醒')]),
      '开启屏幕观察？',
      { closeOnClickModal: false }
    )
    await nextTick()

    expect(wrapper.find('.custom-vnode strong').text()).toBe('隐私提醒')
    // Backdrop click should be ignored when closeOnClickModal is false
    await wrapper.find('.em-dialog-overlay').trigger('click')
    await nextTick()
    expect(wrapper.find('.em-dialog').exists()).toBe(true)

    await wrapper.find('.em-dialog__btn--cancel').trigger('click')
    await expect(secondPromise).rejects.toBe('cancel')

    const thirdPromise = confirmDialog('确定关闭？', '提示')
    await nextTick()
    await wrapper.find('.em-dialog__close-btn').trigger('click')
    await expect(thirdPromise).rejects.toBe('close')

    wrapper.unmount()
  })
})
