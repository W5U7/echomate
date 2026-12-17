export interface PromptIncludedBlock {
  name: string
  tokens: number
  role?: string
}

export interface PromptMemoryReference {
  memory_type: string
  memory_id: number
  score?: number | null
  salience?: number | null
  content?: string | null
  keyword_score?: number | null
  salience_score?: number | null
  recency_score?: number | null
  matched_terms?: string[]
  reason?: string | null
}

export interface PromptLorebookReference {
  entry_id: number
  title: string
  trigger_type: string
  priority?: number | null
  token_budget?: number | null
  matched_keys: string[]
  content_preview?: string | null
}

export interface PromptDebugMessage {
  index: number
  role: string
  type?: string
  content: unknown
  tokens?: number | null
}

export interface PromptDebugReport {
  id: number
  trace_id?: string | null
  user_id: number
  character_id: number
  conversation_id: number
  input_message_id?: number | null
  model_name?: string | null
  total_input_tokens: number
  total_output_tokens?: number | null
  prompt_messages: PromptDebugMessage[]
  included_blocks: PromptIncludedBlock[]
  included_memory_refs: PromptMemoryReference[]
  included_lorebook_refs: PromptLorebookReference[]
  recent_history_count: number
  created_at?: string | null
}

export interface LLMRawOutputDebug {
  id: number
  trace_id?: string | null
  user_id: number
  character_id: number
  conversation_id: number
  raw_text: string
  parsed_json?: Record<string, unknown> | null
  visible_text: string
  response_type?: string | null
  response_metadata: Record<string, unknown>
  additional_kwargs?: Record<string, unknown>
  usage_metadata?: Record<string, unknown>
  token_usage?: {
    input_tokens?: number | null
    output_tokens?: number | null
    total_tokens?: number | null
    reasoning_tokens?: number | null
    raw: Record<string, unknown>
  } | null
  reasoning_content?: string | null
  created_at?: string | null
}

export interface ScreenObservationDebugReport {
  id: number
  observation_id: string
  trace_id?: string | null
  user_id: number
  character_id: number
  conversation_id: number
  file_url?: string | null
  image_available: boolean
  content_type: string
  size: number
  width?: number | null
  height?: number | null
  source_name?: string | null
  app_name?: string | null
  captured_at?: string | null
  model_name: string
  base_url: string
  request_json: Record<string, unknown>
  response_json: Record<string, unknown>
  raw_text: string
  parsed_json?: Record<string, unknown> | null
  action?: string | null
  summary?: string | null
  activity?: string | null
  visual_evidence?: string | null
  compact_text?: string | null
  topic_tag?: string | null
  app_category?: string | null
  confidence?: number | null
  suggested_topic?: string | null
  should_comment?: boolean | null
  exact_fingerprint?: string | null
  perceptual_fingerprint?: string | null
  reference_observation_id?: string | null
  comparison_anchor_observation_id?: string | null
  provider_reference_observation_id?: string | null
  semantic_anchor_observation_id?: string | null
  hash_similarity?: number | null
  changed_pixel_ratio?: number | null
  max_block_changed_ratio?: number | null
  local_suppressed_count?: number
  anchor_hash_similarity?: number | null
  anchor_changed_pixel_ratio?: number | null
  change_level?: string | null
  similar_streak: number
  semantic_reuse_count: number
  analysis_mode?: string | null
  change_summary?: string | null
  status: string
  error_code?: string | null
  error_message?: string | null
  latency_ms?: number | null
  created_at?: string | null
  updated_at?: string | null
}

export interface ScreenObservationImageDeleteResult {
  observation_id: string
  deleted: boolean
  error_code?: string | null
}

export interface Live2DProactiveTaskSummaryDebug {
  id: number
  task_id: string
  candidate_id: string
  status: string
  user_id: number
  character_id: number
  conversation_id: number
  source: string
  trigger_type: string
  observation_id?: string | null
  trace_id?: string | null
  merge_history_id?: number | null
  last_error_type?: string | null
  last_error_message?: string | null
  processing_started_at?: string | null
  completed_at?: string | null
  failed_at?: string | null
  created_at?: string | null
  updated_at?: string | null
}

export interface Live2DProactiveTaskDebug {
  task_id: string
  status: string
  updated_at?: string | null
  failed_at?: string | null
  last_error_type?: string | null
  last_error_message?: string | null
  has_screen_observation: boolean
  screen_observation?: ScreenObservationDebugReport | null
  prompt_report?: PromptDebugReport | null
  llm_output?: LLMRawOutputDebug | null
}
