export interface ScreenObservationUploadMetadata {
  source_name: string
  captured_at: string
  width: number
  height: number
  capture_session_id?: string
}

export interface ScreenObservationResponse {
  observation_id: string
  character_id: number
  conversation_id: number
  capture_session_id?: string | null
  file_url?: string | null
  content_type: string
  size: number
  width?: number | null
  height?: number | null
  source_name?: string | null
  captured_at: string
  status: 'uploaded'
}

export interface ScreenObservationCancelResponse {
  observation_id: string
  character_id: number
  status: 'superseded'
}

export interface ScreenObservationPrivacyCleanupResponse {
  character_id: number
  deleted_images: number
}

export type ScreenObservationChangeLevel = 'initial' | 'unchanged' | 'minor' | 'major'

export interface ScreenObservationAnalysisResponse {
  observation_id: string
  character_id: number
  conversation_id: number
  model: string
  summary: string
  activity: string
  confidence: number
  suggested_topic: string | null
  should_comment: boolean
  reference_observation_id?: string | null
  hash_similarity?: number | null
  changed_pixel_ratio?: number | null
  change_level?: ScreenObservationChangeLevel | null
  similar_streak?: number
  change_summary?: string | null
  status: 'analyzed'
}
