import type { Live2DEmotion } from '@shared/live2dModelContract'

export type ConversationChannel = 'chat' | 'live2d'
export type ReplyEmotion = Live2DEmotion

export interface ConversationSummary {
  id: number
  user_id: number
  character_id: number
  channel: ConversationChannel
  last_message_content?: string | null
  last_message_at?: string | null
}

export interface ConversationMessage {
  id: number
  conversation_id: number
  sender_type: 1 | 2
  content: string
  emotion?: ReplyEmotion | null
  merge_history_id?: number | null
  turn_sequence?: number | null
  message_group_type?: string
  created_at: string
}

export interface ConversationMessagesResponse {
  conversation: ConversationSummary
  messages: ConversationMessage[]
  has_more: boolean
  next_before_id?: number | null
}

export interface ConversationClearResponse {
  conversation: ConversationSummary | null
  deleted_message_count: number
  deleted_merge_history_count: number
}

export interface ConversationChatRequest {
  message: string
  reply_to_proactive_message_id?: number | null
  observation_id?: string | null
}

export interface ConversationQueuedResponse {
  conversation: ConversationSummary
  user_message: ConversationMessage
  queued_count: number
  merge_window_seconds: number
  request_id: string
  trace_id: string
  status: 'queued'
}
