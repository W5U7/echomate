export type LorebookTriggerType = 'keyword' | 'regex' | 'always'

export interface LorebookEntry {
  id: number
  character_id: number
  title: string
  content: string
  trigger_type: LorebookTriggerType
  keys: string[]
  regex_pattern?: string | null
  priority: number
  token_budget: number
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface LorebookEntryPayload {
  title: string
  content: string
  trigger_type: LorebookTriggerType
  keys: string[]
  regex_pattern?: string | null
  priority: number
  token_budget: number
  enabled: boolean
}

export type LorebookEntryUpdatePayload = Partial<LorebookEntryPayload>

export interface LorebookEntryDeleteResponse {
  result: string
  entry_id: number
}

export interface LorebookPreviewEntry {
  entry_id: number
  title: string
  content_preview: string
  trigger_type: LorebookTriggerType
  matched_keys: string[]
  priority: number
  token_budget: number
}

export interface LorebookPreviewResponse {
  text: string
  matched_entries: LorebookPreviewEntry[]
}
