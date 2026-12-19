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
  key_fingerprint: string | null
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
  verification_token?: string | null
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
  verification_token: string | null
  slot_config: LlmSlotConfigView | null
}

export interface LlmSlotDeleteResponse {
  slot: LlmSlotKey
  cleared: boolean
  slot_config: LlmSlotConfigView
}

export type UsageTimePreset = 'today' | '7d' | '30d' | 'custom'
export type UsageGranularity = '1h' | '1d' | '1w'
export type UsagePurpose =
  | 'character_runtime'
  | 'screen_proactive_runtime'
  | 'memory_extraction'
  | 'history_conversation_summary'
export type UsageMetric = 'tokens' | 'requests' | 'cost'

export interface UsageBucketPoint {
  bucket_start: string
  bucket_label: string
  is_in_progress: boolean
  input_tokens: number
  output_tokens: number
  reasoning_tokens: number
  cache_hit_tokens: number
  total_tokens: number
  request_count: number
  estimated_cost_usd: number
  unreported_usage_requests: number
}

export interface UsageKpis {
  total_tokens: number
  input_tokens: number
  output_tokens: number
  reasoning_tokens: number
  cache_hit_tokens: number
  total_requests: number
  estimated_cost_usd: number
  cache_hit_ratio: number
  unreported_usage_requests: number
  has_any_history: boolean
}

export interface PurposeBreakdownItem {
  purpose: UsagePurpose
  tokens: number
  requests: number
}

export interface UsageAnalyticsResponse {
  timezone: string
  granularity: UsageGranularity
  range_start: string
  range_end: string
  kpis: UsageKpis
  series: UsageBucketPoint[]
  breakdown_by_purpose: PurposeBreakdownItem[]
  available_models: string[]
}

export interface UsageAnalyticsQuery {
  preset?: UsageTimePreset
  start?: string
  end?: string
  granularity?: UsageGranularity
  tz?: string
  purpose?: 'all' | UsagePurpose
  model?: 'all' | string
}
