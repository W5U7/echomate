import type { Live2DModelId } from '@shared/live2dModelContract'

export type Live2DProactiveFrequencyMode = 'silent' | 'low' | 'medium' | 'high' | 'custom'

export interface Live2DProactiveFrequencyConfig {
  mode: Live2DProactiveFrequencyMode
  interval_minutes: number
  probability: number
}

export interface Live2DProactiveScreenObservationConfig {
  enabled: boolean
}

export interface Live2DProactiveQuietHoursConfig {
  enabled: boolean
  start_hour: number
  end_hour: number
  timezone_offset_minutes: number
}

export interface ReplyMergeConfig {
  window_seconds: number
}

export interface ReplyChunkTimingConfig {
  seconds_per_char: number
  min_delay_seconds: number
  max_delay_seconds: number
}

export interface ReplyLive2DConfig {
  model_id: Live2DModelId
  proactive_frequency: Live2DProactiveFrequencyConfig
  proactive_screen_observation: Live2DProactiveScreenObservationConfig
  quiet_hours?: Live2DProactiveQuietHoursConfig
}

export interface ReplyStrategyConfig {
  merge: ReplyMergeConfig
  chunk_timing: ReplyChunkTimingConfig
  live2d: ReplyLive2DConfig
}

export interface CharacterProfileUpsertPayload {
  personality_traits?: string | null
  speaking_style?: string | null
  system_prompt?: string | null
  reply_strategy?: ReplyStrategyConfig
}

export interface CharacterProfileResponse {
  id: number
  character_id: number
  personality_traits: string | null
  speaking_style: string | null
  system_prompt: string | null
  reply_strategy: ReplyStrategyConfig
  created_at: string
  updated_at: string
}

export interface CharacterResponse {
  id: number
  user_id: number
  name: string
  avatar_url: string | null
  short_description: string | null
  created_at: string
  updated_at: string
  profile: CharacterProfileResponse | null
}

export type CharacterItem = CharacterResponse

export interface CharacterChatListItem extends CharacterResponse {
  conversation_id: number | null
  last_message_content: string | null
  last_message_at: string | null
}

export interface CharacterCreatePayload {
  name: string
  short_description?: string | null
  profile?: CharacterProfileUpsertPayload
}

export interface CharacterUpdatePayload {
  name?: string
  short_description?: string | null
  profile?: CharacterProfileUpsertPayload
}

export interface CharacterDeleteResponse {
  result: 'deleted'
  character_id: number
}
