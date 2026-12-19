export type MemoryCategory = 'profile' | 'event' | 'note'

export interface CharacterMemoryItem {
  id: number
  user_id: number
  character_id: number
  conversation_id?: number | null
  category: MemoryCategory
  content: string
  pinned: boolean
  salience: number
  created_at?: string | null
  updated_at?: string | null
}

export interface ConversationSummaryMemoryRecord {
  id: number
  conversation_id: number
  user_id: number
  character_id: number
  summary_text: string
  token_estimate?: number | null
  created_at?: string | null
  updated_at?: string | null
}

export interface MemorySnapshot {
  user_id: number
  character_id: number
  conversation_id?: number | null
  memories: CharacterMemoryItem[]
  conversation_summary?: ConversationSummaryMemoryRecord | null
}

export interface CharacterMemoryCreateRequest {
  category?: MemoryCategory
  content: string
  pinned?: boolean
}

export interface CharacterMemoryUpdateRequest {
  category?: MemoryCategory
  content?: string
  pinned?: boolean
}

export interface CharacterMemoryResponse {
  memory: CharacterMemoryItem
}

export interface CharacterMemoryDeleteResponse {
  result: 'deleted'
  memory_id: number
}
