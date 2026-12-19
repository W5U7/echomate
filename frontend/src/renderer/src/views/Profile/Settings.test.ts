// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  activeConfirmDialog,
  resetConfirmDialogs,
  resolveActiveConfirmDialog
} from '@renderer/utils/uiFeedback'
import type { LlmSettingsOverview, UsageAnalyticsResponse } from '@renderer/types/llmSettingsType'

const mockUser = {
  id: 1,
  account: 'echo_user',
  nickname: 'Echo',
  gender: null,
  birthday: null,
  astro: null,
  avatar_url: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-12-18T00:00:00Z',
  last_login_at: '2026-12-18T00:00:00Z'
}

const mockOverview: LlmSettingsOverview = {
  fallback_to_platform_enabled: true,
  platform_default_available: true,
  allow_private_endpoints: true,
  platform_monthly_token_limit: null,
  slots: [
    {
      slot: 'text_primary',
      enabled: false,
      active_source: 'platform_default',
      has_custom_key: false,
      provider_preset: null,
      base_url: null,
      model: null,
      masked_key: null,
      key_fingerprint: null,
      compat_send_thinking: true,
      compat_json_object: true,
      verification_status: 'unverified',
      last_verified_at: null,
      last_latency_ms: null,
      last_error_code: null,
      last_error_message: null,
      updated_at: null,
      platform_default_model: 'deepseek-v4-flash',
      platform_default_base_url: 'https://api.deepseek.com/v1',
      platform_default_available: true
    },
    {
      slot: 'vision_observation',
      enabled: false,
      active_source: 'platform_default',
      has_custom_key: false,
      provider_preset: null,
      base_url: null,
      model: null,
      masked_key: null,
      key_fingerprint: null,
      compat_send_thinking: false,
      compat_json_object: true,
      verification_status: 'unverified',
      last_verified_at: null,
      last_latency_ms: null,
      last_error_code: null,
      last_error_message: null,
      updated_at: null,
      platform_default_model: 'qwen3-vl-flash',
      platform_default_base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      platform_default_available: true
    }
  ]
}

const mockUsage: UsageAnalyticsResponse = {
  timezone: 'Asia/Shanghai',
  granularity: '1d',
  range_start: '2026-12-12',
  range_end: '2026-12-18',
  kpis: {
    total_tokens: 0,
    input_tokens: 0,
    output_tokens: 0,
    reasoning_tokens: 0,
    cache_hit_tokens: 0,
    total_requests: 0,
    estimated_cost_usd: 0,
    byok_token_ratio: 0,
    cache_hit_ratio: 0,
    unreported_usage_requests: 0,
    has_any_history: false
  },
  quota: {
    has_platform_quota: true,
    period_label: '本月',
    used_tokens: 500_000,
    limit_tokens: 500_000,
    usage_ratio: 1
  },
  series: [],
  breakdown_by_purpose: [],
  breakdown_by_source: [],
  available_models: []
}

vi.mock('@renderer/services/authSessionState', () => ({
  ensureCurrentUser: vi.fn(async () => mockUser)
}))

vi.mock('@renderer/services/authSessionStateStore', () => ({
  getCachedCurrentUser: vi.fn(() => mockUser),
  cacheCurrentUser: vi.fn()
}))

vi.mock('@renderer/services/llmSettingsService', () => ({
  getLlmSettingsOverview: vi.fn(async () => structuredClone(mockOverview)),
  updateLlmRouting: vi.fn(async () => structuredClone(mockOverview)),
  upsertLlmSlot: vi.fn(),
  testLlmSlot: vi.fn(),
  deleteLlmSlot: vi.fn(),
  getUsageAnalytics: vi.fn(async () => structuredClone(mockUsage)),
  exportUsageCsv: vi.fn()
}))

import Settings from './Settings.vue'

describe('Settings 5-tab shell & intra-page dirty guard', () => {
  beforeEach(() => {
    resetConfirmDialogs()
  })

  async function mountInRouterView(): Promise<{
    router: ReturnType<typeof createRouter>
    wrapper: ReturnType<typeof mount>
  }> {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/profile',
          name: 'profile-home',
          redirect: { name: 'profile-settings', query: { tab: 'profile' } }
        },
        { path: '/profile/settings', name: 'profile-settings', component: Settings },
        { path: '/dashboard', name: 'dashboard', component: { template: '<div id="dash" />' } }
      ]
    })
    await router.push({ name: 'profile-settings', query: { tab: 'ai-config' } })
    await router.isReady()
    const wrapper = mount({ template: '<router-view />' }, { global: { plugins: [router] } })
    await flushPromises()
    return { router, wrapper }
  }

  it('intercepts sidebar tab switch, external route query update (CommandPalette), and route leave with unsaved plaintext key', async () => {
    const { router, wrapper } = await mountInRouterView()

    // Open text slot form and type an unsaved plaintext key
    const openBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('配置自定义对话模型 Key'))
    await openBtn!.trigger('click')
    const secret = ['sk', 'unsaved', 'guard', '9999'].join('-')
    await wrapper.find('input[type="password"]').setValue(secret)
    await flushPromises()

    // 1. Sidebar click -> prompts confirmDialog; cancelling stays on ai-config
    const usageTabBtn = wrapper
      .findAll('.settings-nav button')
      .find((b) => b.text().includes('用量统计'))
    expect(usageTabBtn).toBeTruthy()
    await usageTabBtn!.trigger('click')
    await flushPromises()

    expect(activeConfirmDialog.value?.title).toBe('未保存的密钥配置')
    expect(activeConfirmDialog.value?.confirmTone).toBe('danger')
    resolveActiveConfirmDialog('cancel')
    await flushPromises()
    expect(router.currentRoute.value.query.tab).toBe('ai-config')

    // 2. External query update (simulating Ctrl+K CommandPalette) -> hits onBeforeRouteUpdate
    const palettePush = router.push({ name: 'profile-settings', query: { tab: 'usage' } })
    await flushPromises()
    expect(activeConfirmDialog.value?.title).toBe('未保存的密钥配置')
    resolveActiveConfirmDialog('cancel')
    await palettePush
    await flushPromises()
    expect(router.currentRoute.value.query.tab).toBe('ai-config')

    // 3. Leaving /profile/settings -> hits onBeforeRouteLeave
    const leavePush = router.push({ name: 'dashboard' })
    await flushPromises()
    expect(activeConfirmDialog.value?.title).toBe('未保存的密钥配置')
    resolveActiveConfirmDialog('cancel')
    await leavePush
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('profile-settings')

    // 4. Confirming switch to usage clears plaintext and renders Module B quota banner
    await usageTabBtn!.trigger('click')
    await flushPromises()
    resolveActiveConfirmDialog('confirm')
    await flushPromises()
    expect(router.currentRoute.value.query.tab).toBe('usage')
    expect(wrapper.text()).toContain('平台默认额度已用尽')

    // 5. Module B -> Module A CTA banner jumps back to ai-config with clean form
    await wrapper.find('.quota-banner button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.tab).toBe('ai-config')
    expect(wrapper.find('input[type="password"]').exists()).toBe(false)
  })
})
