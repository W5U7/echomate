// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LlmSettingsOverview } from '@renderer/types/llmSettingsType'
import {
  activeConfirmDialog,
  resetConfirmDialogs,
  resolveActiveConfirmDialog
} from '@renderer/utils/uiFeedback'

const mockOverview: LlmSettingsOverview = {
  fallback_to_platform_enabled: true,
  platform_default_available: true,
  allow_private_endpoints: true,
  platform_monthly_token_limit: null,
  slots: [
    {
      slot: 'text_primary',
      enabled: true,
      active_source: 'byok',
      has_custom_key: true,
      provider_preset: 'deepseek',
      base_url: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-flash',
      masked_key: 'sk-••••••a8f2',
      key_fingerprint: 'fp:12345678',
      compat_send_thinking: true,
      compat_json_object: true,
      verification_status: 'verified',
      last_verified_at: '2026-12-18T04:00:00Z',
      last_latency_ms: 142,
      last_error_code: null,
      last_error_message: null,
      updated_at: '2026-12-18T04:00:00Z',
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

const getLlmSettingsOverviewMock = vi.fn()
const updateLlmRoutingMock = vi.fn()
const upsertLlmSlotMock = vi.fn()
const testLlmSlotMock = vi.fn()
const deleteLlmSlotMock = vi.fn()

vi.mock('@renderer/services/llmSettingsService', () => ({
  getLlmSettingsOverview: (...args: unknown[]) => getLlmSettingsOverviewMock(...args),
  updateLlmRouting: (...args: unknown[]) => updateLlmRoutingMock(...args),
  upsertLlmSlot: (...args: unknown[]) => upsertLlmSlotMock(...args),
  testLlmSlot: (...args: unknown[]) => testLlmSlotMock(...args),
  deleteLlmSlot: (...args: unknown[]) => deleteLlmSlotMock(...args)
}))

import AiConfigSettingsPanel from './AiConfigSettingsPanel.vue'

describe('AiConfigSettingsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetConfirmDialogs()
    getLlmSettingsOverviewMock.mockResolvedValue(structuredClone(mockOverview))
  })

  it('renders partial-slot BYOK overview with masked key and platform default badge', async () => {
    const wrapper = mount(AiConfigSettingsPanel)
    await flushPromises()

    expect(wrapper.text()).toContain('使用自定义 Key · 已验证 142ms')
    expect(wrapper.text()).toContain('sk-••••••a8f2')
    expect(wrapper.text()).toContain('使用平台默认 · 未配置自定义')
    expect(wrapper.text()).toContain('qwen3-vl-flash')
  })

  it('tracks dirty state, clears plaintext via exposed discardDraftAndClearSecrets, and submits verification token after test', async () => {
    const sampleSecret = ['sk', 'demo', 'vision', '7788'].join('-')
    testLlmSlotMock.mockResolvedValue({
      ok: true,
      latency_ms: 95,
      error_code: null,
      message: '连接正常 · 延迟 95ms',
      verification_token: 'signed-token-xyz',
      slot_config: null
    })
    upsertLlmSlotMock.mockResolvedValue({
      ...mockOverview.slots[1],
      enabled: true,
      active_source: 'byok',
      has_custom_key: true,
      provider_preset: 'dashscope',
      base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen3-vl-flash',
      masked_key: 'sk-••••••7788',
      key_fingerprint: 'fp:aabbccdd',
      verification_status: 'verified',
      last_latency_ms: 95
    })

    const wrapper = mount(AiConfigSettingsPanel)
    await flushPromises()

    // Open vision slot create form
    const openBtn = wrapper
      .findAll('button')
      .find((b) => b.text().includes('配置自定义视觉模型 Key'))
    expect(openBtn).toBeTruthy()
    await openBtn!.trigger('click')

    const keyInput = wrapper.find('input[type="password"]')
    await keyInput.setValue(sampleSecret)
    await flushPromises()

    const dirtyEvents = wrapper.emitted('dirty-change') || []
    expect(dirtyEvents[dirtyEvents.length - 1]).toEqual([true])

    // Test draft connection first
    const testBtn = wrapper.findAll('button').find((b) => b.text().includes('测试连接'))
    await testBtn!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('连接正常 · 延迟 95ms')

    // Save config sends verification_token
    await wrapper.find('form.slot-form').trigger('submit')
    await flushPromises()
    expect(upsertLlmSlotMock).toHaveBeenCalledWith(
      'vision_observation',
      expect.objectContaining({
        api_key: sampleSecret,
        verification_token: 'signed-token-xyz'
      })
    )
    expect(wrapper.text()).toContain('sk-••••••7788')
    expect(wrapper.text()).not.toContain(sampleSecret)

    // Re-open edit and verify discardDraftAndClearSecrets clears dirty state
    const editBtn = wrapper.findAll('button').find((b) => b.text().includes('替换密钥 / 编辑'))
    await editBtn!.trigger('click')
    await wrapper.find('input[type="password"]').setValue(['sk', 'temp', 'draft', '0000'].join('-'))
    const vm = wrapper.vm as unknown as { discardDraftAndClearSecrets: () => void }
    vm.discardDraftAndClearSecrets()
    await flushPromises()
    const latestDirty = wrapper.emitted('dirty-change') || []
    expect(latestDirty[latestDirty.length - 1]).toEqual([false])
  })

  it('displays danger StateBlock on failed probe without overwriting saved configuration', async () => {
    testLlmSlotMock.mockResolvedValue({
      ok: false,
      latency_ms: 88,
      error_code: 'UNSUPPORTED_PARAMS',
      message: '上游网关拒绝了请求参数（400/422）',
      verification_token: null,
      slot_config: null
    })

    const wrapper = mount(AiConfigSettingsPanel)
    await flushPromises()

    const editBtn = wrapper.findAll('button').find((b) => b.text().includes('替换密钥 / 编辑'))
    await editBtn!.trigger('click')

    const testBtn = wrapper.findAll('button').find((b) => b.text().includes('测试连接'))
    await testBtn!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('连通性测试未通过')
    expect(wrapper.text()).toContain('400/422')
    expect(upsertLlmSlotMock).not.toHaveBeenCalled()
  })

  it('exposes json_object compatibility toggle on vision slot, guards switching edit across slots, and auto-hides revealed key after 30s', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mount(AiConfigSettingsPanel)
      await flushPromises()

      // Open vision slot create form
      const openVisionBtn = wrapper
        .findAll('button')
        .find((b) => b.text().includes('配置自定义视觉模型 Key'))
      await openVisionBtn!.trigger('click')
      await flushPromises()

      // Form uses novalidate so custom localized validation runs instead of native URL popup
      expect(wrapper.find('form.slot-form').attributes('novalidate')).toBeDefined()

      // Vision slot exposes compat box with json_object (without thinking)
      await wrapper.find('.compat-toggle-head').trigger('click')
      expect(wrapper.text()).toContain('response_format: json_object')
      expect(wrapper.text()).not.toContain('发送思考模式参数')

      // Type secret and click eye visibility toggle -> must auto-hide after 30s
      const draftSecret = ['sk', 'vision', 'peek', '4321'].join('-')
      await wrapper.find('input[type="password"]').setValue(draftSecret)
      await wrapper.find('.visibility-btn').trigger('click')
      expect(wrapper.find('input[type="text"][placeholder*="API Key"]').exists()).toBe(true)

      vi.advanceTimersByTime(30_000)
      await flushPromises()
      expect(wrapper.find('input[type="password"]').exists()).toBe(true)

      // Clicking edit on text slot while vision draft is dirty prompts confirmDialog
      const editTextBtn = wrapper
        .findAll('button')
        .find((b) => b.text().includes('替换密钥 / 编辑'))
      await editTextBtn!.trigger('click')
      await flushPromises()
      expect(activeConfirmDialog.value?.title).toBe('放弃未保存的密钥配置')

      // Cancelling preserves the dirty vision draft
      resolveActiveConfirmDialog('cancel')
      await flushPromises()
      expect((wrapper.find('input[type="password"]').element as HTMLInputElement).value).toBe(
        draftSecret
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
