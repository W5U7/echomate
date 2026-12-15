export interface Live2DProactivePreflightRequest {
  candidate_id?: string | null
}

export interface Live2DProactivePreflightResponse {
  candidate_id: string
  status: 'ready' | 'skipped'
  decision_ticket?: string | null
  skip_reason?: string | null
  retry_after_seconds?: number | null
  next_check_after_seconds?: number | null
}
