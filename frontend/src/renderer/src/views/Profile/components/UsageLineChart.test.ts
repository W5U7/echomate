// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import type { UsageBucketPoint } from '@renderer/types/llmSettingsType'
import UsageLineChart from './UsageLineChart.vue'

function makePoint(overrides: Partial<UsageBucketPoint> = {}): UsageBucketPoint {
  return {
    bucket_start: '2026-12-18T00:00:00+08:00',
    bucket_label: '2026-12-18',
    is_in_progress: false,
    input_tokens: 1000,
    output_tokens: 400,
    reasoning_tokens: 100,
    cache_hit_tokens: 300,
    total_tokens: 1400,
    request_count: 5,
    estimated_cost_usd: 0.002,
    platform_tokens: 600,
    byok_tokens: 800,
    unreported_usage_requests: 0,
    ...overrides
  }
}

describe('UsageLineChart', () => {
  it('renders explicit visible dot for single-point (N=1) series', () => {
    const wrapper = mount(UsageLineChart, {
      props: {
        points: [makePoint()],
        metric: 'tokens',
        granularity: '1d',
        tokenSeriesMode: 'breakdown'
      }
    })

    const circles = wrapper.findAll('svg circle')
    expect(circles.length).toBeGreaterThanOrEqual(4)
  })

  it('renders dashed tail segment and footnote for rightmost in-progress bucket', () => {
    const wrapper = mount(UsageLineChart, {
      props: {
        points: [
          makePoint({
            bucket_start: '2026-12-17T00:00:00+08:00',
            bucket_label: '2026-12-17',
            is_in_progress: false
          }),
          makePoint({
            bucket_start: '2026-12-18T00:00:00+08:00',
            bucket_label: '2026-12-18',
            is_in_progress: true,
            unreported_usage_requests: 2
          })
        ],
        metric: 'tokens',
        granularity: '1d',
        tokenSeriesMode: 'breakdown'
      }
    })

    const dashedPaths = wrapper.findAll('svg path[stroke-dasharray="4 4"]')
    expect(dashedPaths.length).toBeGreaterThan(0)
    expect(wrapper.find('.in-progress-dot').exists()).toBe(true)
    expect(wrapper.find('.unreported-dot').exists()).toBe(true)
    expect(wrapper.text()).toContain('虚线尾段')
  })

  it('supports keyboard navigation, Tooltip in-progress/unreported labels, and daily drill-down', async () => {
    const wrapper = mount(UsageLineChart, {
      props: {
        points: [
          makePoint({
            bucket_start: '2026-12-17T00:00:00+08:00',
            bucket_label: '2026-12-17',
            is_in_progress: false
          }),
          makePoint({
            bucket_start: '2026-12-18T00:00:00+08:00',
            bucket_label: '2026-12-18',
            is_in_progress: true,
            unreported_usage_requests: 1
          })
        ],
        metric: 'tokens',
        granularity: '1d',
        tokenSeriesMode: 'breakdown'
      }
    })

    const stage = wrapper.find('.chart-stage')
    await stage.trigger('keydown', { key: 'ArrowRight' })
    await stage.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.find('.chart-tooltip').exists()).toBe(true)
    expect(wrapper.text()).toContain('进行中')
    expect(wrapper.text()).toContain('含 1 次未返回精确 Token 的请求')

    await stage.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('drill-down-day')).toEqual([['2026-12-18']])
  })

  it('prevents hiding the last active legend series', async () => {
    const wrapper = mount(UsageLineChart, {
      props: {
        points: [makePoint()],
        metric: 'tokens',
        granularity: '1d',
        tokenSeriesMode: 'source'
      }
    })

    const pills = wrapper.findAll('.legend-pill')
    expect(pills.length).toBe(2)
    await pills[0].trigger('click')
    expect(pills[0].classes()).toContain('inactive')
    // Attempting to hide the second (last remaining) pill should be ignored
    await pills[1].trigger('click')
    expect(pills[1].classes()).not.toContain('inactive')
  })

  it('renders explicit dot for a single isolated non-zero bucket in a 30-day series and omits preserveAspectRatio=none', () => {
    const points = Array.from({ length: 30 }, (_, i) =>
      makePoint({
        bucket_start: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T00:00:00+08:00`,
        bucket_label: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
        input_tokens: i === 12 ? 18000 : 0,
        output_tokens: i === 12 ? 4000 : 0,
        reasoning_tokens: 0,
        cache_hit_tokens: 0,
        total_tokens: i === 12 ? 22000 : 0,
        request_count: i === 12 ? 3 : 0
      })
    )
    const wrapper = mount(UsageLineChart, {
      props: {
        points,
        metric: 'tokens',
        granularity: '1d',
        tokenSeriesMode: 'breakdown',
        quotaWarningTokens: 12000,
        quotaLimitTokens: 15000,
        quotaWarningLabel: '日均配额 80% 预警 (12K)',
        quotaLimitLabel: '日均配额参考线 (15K)',
        alwaysShowWarningThreshold: true
      }
    })

    expect(wrapper.find('svg').attributes('preserveAspectRatio')).toBeUndefined()
    // Isolated non-zero point at index 12 must render explicit visible circles (r=4.5)
    const isolatedDots = wrapper.findAll('svg circle[r="4.5"]')
    expect(isolatedDots.length).toBeGreaterThanOrEqual(2)
    expect(wrapper.findAll('.threshold-line')).toHaveLength(2)
    expect(wrapper.text()).toContain('日均配额 80% 预警 (12K)')
  })
})
