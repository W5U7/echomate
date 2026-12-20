export type LlmSlotKey = 'text_primary' | 'vision_observation'
export type LlmProviderPreset = 'deepseek' | 'openai_compat' | 'dashscope' | 'custom'
export type LlmVerificationStatus = 'unverified' | 'verified' | 'failed'

export interface LlmSlotConfigView {
  slot: LlmSlotKey
  enabled: boolean
  has_custom_key: boolean
  provider_preset: LlmProviderPreset | null
  base_url: string | null
  model: string | null
  masked_key: string | null
  compat_send_thinking: boolean
  compat_json_object: boolean
  verification_status: LlmVerificationStatus
  last_verified_at: string | null
  last_latency_ms: number | null
  last_error_code: string | null
  last_error_message: string | null
  updated_at: string | null
}

export interface LlmSettingsOverview {
  allow_private_endpoints: boolean
  slots: LlmSlotConfigView[]
}

export interface LlmSlotUpsertRequest {
  enabled: boolean
  provider_preset: LlmProviderPreset
  base_url: string
  model: string
  api_key?: string | null
  compat_send_thinking: boolean
  compat_json_object: boolean
}

export interface LlmSlotTestRequest {
  provider_preset?: LlmProviderPreset | null
  base_url?: string | null
  model?: string | null
  api_key?: string | null
  compat_send_thinking?: boolean | null
  compat_json_object?: boolean | null
}

export interface LlmSlotTestResponse {
  ok: boolean
  latency_ms: number | null
  error_code: string | null
  message: string
  slot_config: LlmSlotConfigView | null
}

export interface LlmSlotDeleteResponse {
  slot: LlmSlotKey
  cleared: boolean
  slot_config: LlmSlotConfigView
}

export interface UsagePeriodTotals {
  total_tokens: number
  request_count: number
}

export interface UsageSummaryResponse {
  timezone: string
  today: UsagePeriodTotals
  month: UsagePeriodTotals
  all_time: UsagePeriodTotals
}
