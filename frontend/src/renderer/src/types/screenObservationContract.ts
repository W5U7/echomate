import type { LocalDiffMetrics } from '@shared/electronIpcContract'

export interface ScreenObservationPrivacyCleanupResponse {
  character_id: number
  deleted_images: number
}

export type ScreenObservationChangeLevel = 'initial' | 'unchanged' | 'minor' | 'major'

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
  captureSessionId?: string | null
  sourceName: string
  appName?: string | null
  capturedAt: string
  width: number
  height: number
  anchorObservationId?: string | null
  localDiff?: LocalDiffMetrics | null
  lastChatActivityAt?: string | null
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
