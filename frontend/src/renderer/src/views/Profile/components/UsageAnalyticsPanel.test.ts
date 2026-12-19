// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { UsageAnalyticsResponse } from '@renderer/types/llmSettingsType'

const getUsageAnalyticsMock = vi.fn()
const exportUsageCsvMock = vi.fn()
const routerPushMock = vi.fn()

vi.mock('@renderer/services/llmSettingsService', () => ({
  getUsageAnalytics: (...args: unknown[]) => getUsageAnalyticsMock(...args),
  exportUsageCsv: (...args: unknown[]) => exportUsageCsvMock(...args)
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPushMock })
}))

import UsageAnalyticsPanel from './UsageAnalyticsPanel.vue'

function makeAnalytics(overrides: Partial<UsageAnalyticsResponse> = {}): UsageAnalyticsResponse {
  return {
    timezone: 'Asia/Shanghai',
    granularity: '1d',
    range_start: '2026-12-12',
    range_end: '2026-12-18',
    kpis: {
      total_tokens: 12000,
      input_tokens: 9000,
      output_tokens: 3000,
      reasoning_tokens: 500,
      cache_hit_tokens: 4500,
      total_requests: 20,
      estimated_cost_usd: 0.012,
      cache_hit_ratio: 0.5,
      unreported_usage_requests: 0,
      has_any_history: true
    },
    series: [
      {
        bucket_start: '2026-12-17T00:00:00+08:00',
        bucket_label: '2026-12-17',
        is_in_progress: false,
        input_tokens: 5000,
        output_tokens: 1500,
        reasoning_tokens: 200,
        cache_hit_tokens: 2500,
        total_tokens: 6500,
        request_count: 10,
        estimated_cost_usd: 0.006,
        unreported_usage_requests: 0
      },
      {
        bucket_start: '2026-12-18T00:00:00+08:00',
        bucket_label: '2026-12-18',
        is_in_progress: true,
        input_tokens: 4000,
        output_tokens: 1500,
        reasoning_tokens: 300,
        cache_hit_tokens: 2000,
        total_tokens: 5500,
        request_count: 10,
        estimated_cost_usd: 0.006,
        unreported_usage_requests: 0
      }
    ],
    breakdown_by_purpose: [
      { purpose: 'character_runtime', tokens: 8000, requests: 12 },
      { purpose: 'screen_proactive_runtime', tokens: 2500, requests: 5 },
      { purpose: 'memory_extraction', tokens: 1000, requests: 2 },
      { purpose: 'history_conversation_summary', tokens: 500, requests: 1 }
    ],
    available_models: ['deepseek-v4-flash', 'qwen3-vl-flash'],
    ...overrides
  }
}

describe('UsageAnalyticsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows brand-new empty state with navigate-ai-config CTA when user has zero lifetime history', async () => {
    getUsageAnalyticsMock.mockResolvedValue(
      makeAnalytics({
        kpis: {
          total_tokens: 0,
          input_tokens: 0,
          output_tokens: 0,
          reasoning_tokens: 0,
          cache_hit_tokens: 0,
          total_requests: 0,
          estimated_cost_usd: 0,
          cache_hit_ratio: 0,
          unreported_usage_requests: 0,
          has_any_history: false
        }
      })
    )

    const wrapper = mount(UsageAnalyticsPanel)
    await flushPromises()

    expect(wrapper.text()).toContain('暂无模型消耗记录')
    expect(wrapper.text()).toContain('前往对话')
    const aiConfigBtn = wrapper.findAll('button').find((b) => b.text().includes('配置模型 API Key'))
    expect(aiConfigBtn).toBeTruthy()
    await aiConfigBtn!.trigger('click')
    expect(wrapper.emitted('navigate-ai-config')).toHaveLength(1)
  })

  it('shows filtered empty state with reset action when history exists but filter returns 0', async () => {
    getUsageAnalyticsMock.mockResolvedValueOnce(makeAnalytics()).mockResolvedValueOnce(
      makeAnalytics({
        kpis: {
          total_tokens: 0,
          input_tokens: 0,
          output_tokens: 0,
          reasoning_tokens: 0,
          cache_hit_tokens: 0,
          total_requests: 0,
          estimated_cost_usd: 0,
          cache_hit_ratio: 0,
          unreported_usage_requests: 0,
          has_any_history: true
        }
      })
    )

    const wrapper = mount(UsageAnalyticsPanel)
    await flushPromises()

    expect(wrapper.find('select[aria-label="按凭证来源筛选"]').exists()).toBe(false)
    const purposeSelect = wrapper.find('select[aria-label="按业务场景筛选"]')
    await purposeSelect.setValue('memory_extraction')
    await flushPromises()

    expect(wrapper.text()).toContain('当前筛选条件下无记录')
    expect(wrapper.text()).toContain('重置筛选条件')
  })

  it('renders error StateBlock and retries cleanly', async () => {
    getUsageAnalyticsMock
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(makeAnalytics())

    const wrapper = mount(UsageAnalyticsPanel)
    await flushPromises()

    expect(wrapper.text()).toContain('加载用量数据失败')
    const retryBtn = wrapper.findAll('button').find((b) => b.text() === '重试')
    await retryBtn!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('12K')
    expect(wrapper.text()).not.toContain('平台配额')
    expect(wrapper.text()).not.toContain('凭证来源')
  })

  it('shows 7d-empty fallback with 30d CTA when older history exists and does not prematurely mutate query on clicking custom', async () => {
    getUsageAnalyticsMock
      .mockResolvedValueOnce(
        makeAnalytics({
          kpis: {
            total_tokens: 0,
            input_tokens: 0,
            output_tokens: 0,
            reasoning_tokens: 0,
            cache_hit_tokens: 0,
            total_requests: 0,
            estimated_cost_usd: 0,
            cache_hit_ratio: 0,
            unreported_usage_requests: 0,
            has_any_history: true
          }
        })
      )
      .mockResolvedValueOnce(makeAnalytics())

    const wrapper = mount(UsageAnalyticsPanel)
    await flushPromises()

    // Default 7d empty with older history shows dedicated empty state with 30d switch CTA
    expect(wrapper.text()).toContain('近 7 天暂无调用记录')
    expect(wrapper.text()).toContain('查看近 30 天')

    // Opening custom picker must NOT prematurely switch empty state to "当前筛选条件下无记录"
    const customBtn = wrapper.findAll('button').find((b) => b.text() === '自定义')
    await customBtn!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.custom-range-row').exists()).toBe(true)
    expect(wrapper.text()).toContain('近 7 天暂无调用记录')
    expect(getUsageAnalyticsMock).toHaveBeenCalledTimes(1)

    // Clicking "查看近 30 天" fetches 30d and renders chart
    const thirtyBtn = wrapper.findAll('button').find((b) => b.text() === '查看近 30 天')
    await thirtyBtn!.trigger('click')
    await flushPromises()
    expect(getUsageAnalyticsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ preset: '30d' }),
      expect.any(Object)
    )
    expect(wrapper.text()).toContain('12K')
  })
})
