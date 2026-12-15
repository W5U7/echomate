export interface Live2DProactiveMessageRequest {
  candidate_id?: string | null
  topic?: string | null
  trigger_type?: 'screen' | 'schedule' | 'manual'
  source?: 'proactive_screen_observation' | 'system_nudge'
  observation_id?: string | null
  decision_ticket?: string | null
}

export interface Live2DProactiveSignalRequest {
  candidate_id?: string | null
}

export interface Live2DProactiveAttemptResult {
  status: 'queued' | 'skipped'
  task_id?: string | null
  skip_reason?: string | null
  retry_after_seconds?: number | null
  next_check_after_seconds?: number | null
}
