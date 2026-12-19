export interface Live2DProactiveMessageRequest {
  candidate_id?: string | null
  topic?: string | null
  trigger_type?: 'schedule' | 'manual'
  source?: 'system_nudge'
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
