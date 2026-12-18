export type MemoryRecordStatus = 'candidate' | 'active' | 'archived' | 'contradicted'

export type MemoryType = 'user_profile_fact' | 'relationship_event' | 'explicit_note'

export type MemoryRecordGroups<T> = Record<MemoryRecordStatus, T[]>

export interface MemoryRecordBase {
  id: number
  user_id: number
  character_id: number
  status: MemoryRecordStatus
  content: string
  created_at?: string | null
  updated_at?: string | null
}

export interface UserProfileFactMemoryRecord extends MemoryRecordBase {
  fact_type: string
  normalized_value?: string | null
  source_message_ids?: number[] | null
  confidence: number
  salience: number
  expires_at?: string | null
}

export interface RelationshipEventMemoryRecord extends MemoryRecordBase {
  conversation_id?: number | null
  event_type: string
  event_date?: string | null
  source_message_ids?: number[] | null
  title?: string | null
  confirmed?: boolean
  confirmed_at?: string | null
  impact_scope?: string | null
  topic_tags?: string[] | null
  confidence: number
  salience: number
}

export interface ExplicitNoteMemoryRecord extends MemoryRecordBase {
  conversation_id?: number | null
  note_type: string
  source_message_id?: number | null
}

export interface ConversationSummaryMemoryRecord {
  id: number
  conversation_id: number
  user_id: number
  character_id: number
  summary_text: string
  open_threads?: unknown
  last_message_id?: number | null
  covered_message_ids?: number[] | null
  token_estimate?: number | null
  created_at?: string | null
  updated_at?: string | null
}

export interface MemorySnapshot {
  user_id: number
  character_id: number
  conversation_id?: number | null
  user_profile_facts: MemoryRecordGroups<UserProfileFactMemoryRecord>
  relationship_events: MemoryRecordGroups<RelationshipEventMemoryRecord>
  explicit_notes: MemoryRecordGroups<ExplicitNoteMemoryRecord>
  conversation_summary?: ConversationSummaryMemoryRecord | null
}

export type MemoryRecord =
  | UserProfileFactMemoryRecord
  | RelationshipEventMemoryRecord
  | ExplicitNoteMemoryRecord

export interface MemoryStatusUpdateResponse {
  memory_type: MemoryType
  record: MemoryRecord
}

export interface RelationshipEventResponse {
  event: RelationshipEventMemoryRecord
}

export interface RelationshipEventEditRequest {
  title?: string | null
  content?: string
  impact_scope?: string | null
  topic_tags?: string[] | null
}

export interface RelationshipEventDeleteResponse {
  result: 'deleted'
  event_id: number
}

export interface UserProfileFactEditRequest {
  fact_type?: string
  content?: string
  normalized_value?: string | null
}

export interface UserProfileFactResponse {
  fact: UserProfileFactMemoryRecord
}

export interface UserProfileFactDeleteResponse {
  result: 'deleted'
  fact_id: number
}

export interface ExplicitNoteEditRequest {
  note_type?: string
  content?: string
}

export interface ExplicitNoteResponse {
  note: ExplicitNoteMemoryRecord
}

export interface ExplicitNoteDeleteResponse {
  result: 'deleted'
  note_id: number
}
