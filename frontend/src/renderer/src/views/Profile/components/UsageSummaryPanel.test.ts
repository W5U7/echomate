// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { UsageSummaryResponse } from '@renderer/types/llmSettingsType'

const getUsageSummaryMock = vi.fn()

vi.mock('@renderer/services/llmSettingsService', () => ({
  getUsageSummary: (...args: unknown[]) => getUsageSummaryMock(...args)
}))

import UsageSummaryPanel from './UsageSummaryPanel.vue'

const sampleSummary: UsageSummaryResponse = {
  timezone: 'Asia/Shanghai',
  today: { total_tokens: 1280, request_count: 4 },
  month: { total_tokens: 34500, request_count: 62 },
  all_time: { total_tokens: 98765, request_count: 150 }
}

describe('UsageSummaryPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getUsageSummaryMock.mockResolvedValue(sampleSummary)
  })

  it('renders today, month, and all-time token and request totals', async () => {
    const wrapper = mount(UsageSummaryPanel)
    await flushPromises()

    expect(wrapper.text()).toContain('1,280')
    expect(wrapper.text()).toContain('4 次调用')
    expect(wrapper.text()).toContain('34,500')
    expect(wrapper.text()).toContain('62 次调用')
    expect(wrapper.text()).toContain('98,765')
    expect(wrapper.text()).toContain('150 次调用')
    expect(wrapper.text()).toContain('Asia/Shanghai')
  })

  it('emits navigate-ai-config and supports error retry', async () => {
    getUsageSummaryMock.mockRejectedValueOnce(new Error('network error'))
    const wrapper = mount(UsageSummaryPanel)
    await flushPromises()

    expect(wrapper.text()).toContain('加载用量汇总失败')
    await wrapper.find('button.secondary-button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('1,280')

    await wrapper.find('button.link-button').trigger('click')
    expect(wrapper.emitted('navigate-ai-config')).toHaveLength(1)
  })
})
