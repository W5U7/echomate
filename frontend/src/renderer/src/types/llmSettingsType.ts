export type LlmSlotKey = 'text_primary' | 'vision_observation'
export type LlmProviderPreset = 'deepseek' | 'openai_compat' | 'dashscope' | 'custom'
export type LlmVerificationStatus = 'unverified' | 'verified' | 'failed'
export type LlmActiveSource = 'byok' | 'platform_default' | 'disabled'

export interface LlmSlotConfigView {
  slot: LlmSlotKey
  enabled: boolean
  active_source: LlmActiveSource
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
  platform_default_model: string
  platform_default_base_url: string
  platform_default_available: boolean
}

export interface LlmSettingsOverview {
  fallback_to_platform_enabled: boolean
  platform_default_available: boolean
  allow_private_endpoints: boolean
  platform_monthly_token_limit: number | null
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
export type UsageCredentialSource = 'platform' | 'byok'
export type UsagePurpose =
  | 'character_runtime'
  | 'screen_proactive_runtime'
  | 'memory_extraction'
  | 'history_conversation_summary'
export type UsageMetric = 'tokens' | 'requests' | 'cost'
export type UsageTokenSeriesMode = 'breakdown' | 'source'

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
  platform_tokens: number
  byok_tokens: number
  unreported_usage_requests: number
}

export interface UsageQuotaSummary {
  has_platform_quota: boolean
  period_label: string | null
  used_tokens: number
  limit_tokens: number | null
  usage_ratio: number | null
}

export interface UsageKpis {
  total_tokens: number
  input_tokens: number
  output_tokens: number
  reasoning_tokens: number
  cache_hit_tokens: number
  total_requests: number
  estimated_cost_usd: number
  byok_token_ratio: number
  cache_hit_ratio: number
  unreported_usage_requests: number
  has_any_history: boolean
}

export interface PurposeBreakdownItem {
  purpose: UsagePurpose
  tokens: number
  requests: number
}

export interface SourceBreakdownItem {
  source: UsageCredentialSource
  tokens: number
  requests: number
}

export interface UsageAnalyticsResponse {
  timezone: string
  granularity: UsageGranularity
  range_start: string
  range_end: string
  kpis: UsageKpis
  quota: UsageQuotaSummary
  series: UsageBucketPoint[]
  breakdown_by_purpose: PurposeBreakdownItem[]
  breakdown_by_source: SourceBreakdownItem[]
  available_models: string[]
}

export interface UsageAnalyticsQuery {
  preset?: UsageTimePreset
  start?: string
  end?: string
  granularity?: UsageGranularity
  tz?: string
  source?: 'all' | UsageCredentialSource
  purpose?: 'all' | UsagePurpose
  model?: 'all' | string
}
