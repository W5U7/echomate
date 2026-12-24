import type { LocalDiffMetrics } from '@shared/electronIpcContract'

export type Live2DProactiveObserveStatus = 'accepted' | 'skipped_cooldown' | 'skipped_busy'

export interface Live2DProactiveObserveAcceptedResponse {
  status: Live2DProactiveObserveStatus
  candidate_id: string
  observation_id?: string | null
  trace_id?: string | null
  skip_reason?: string | null
  retry_after_seconds?: number | null
  next_check_after_seconds?: number | null
}

export interface ScreenObservationObservePayload {
  currentImage: File
  anchorImage?: File | null
  candidateId: string
  sourceName: string
  appName?: string | null
  width: number
  height: number
  localDiff?: LocalDiffMetrics | null
}

export type ProactiveFeedbackSignal =
  | 'bubble_reply'
  | 'bubble_positive'
  | 'manual_observe'
  | 'bubble_ignored'
  | 'bubble_dismiss'
  | 'observation_paused'
  | 'app_blocked'
  | 'pet_hidden_after_bubble'

export interface Live2DProactiveFeedbackRequest {
  interaction_id: string
  observation_id?: string | null
  signal_type: ProactiveFeedbackSignal
  topic_tag?: string | null
  app_category?: string | null
}

export interface Live2DProactiveFeedbackResponse {
  interaction_id: string
  signal_type: ProactiveFeedbackSignal
  effective_interval_seconds: number
  consecutive_ignores: number
  daily_bubble_used: number
  daily_bubble_budget: number
}

export type CompanionMoodStance = 'neutral' | 'sulking' | 'playful' | 'soothed'

export interface Live2DCompanionBondResponse {
  pet_affinity: number
  play_count: number
  bounce_count: number
  mood_stance: CompanionMoodStance
  cool_down_until?: string | null
  last_interaction_kind?: string | null
  last_interaction_at?: string | null
}

export interface Live2DCompanionBondSyncRequest {
  pet_affinity?: number | null
  play_delta?: number
  bounce_delta?: number
  mood_stance?: CompanionMoodStance | null
  cool_down_seconds?: number | null
  clear_cooldown?: boolean
  interaction_kind?: string | null
  record_stress_relief_memory?: boolean
}

export interface Live2DCompanionActivityItem {
  ts: string
  observation_id: string
  action: 'silent' | 'react_only' | 'bubble_comment'
  app_category: string
  activity: string
  workstream_pattern: string
  summary_label: string
}

export interface Live2DCompanionActivityResponse {
  items: Live2DCompanionActivityItem[]
  companion_bond: Live2DCompanionBondResponse
  daily_bubble_used: number
  daily_bubble_budget: number
}
