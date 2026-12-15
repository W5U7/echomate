import { CHAT_STREAM_EVENT_NAMES, type ChatStreamEventName } from '@shared/electronIpcContract'

import type { ChatDeliveryMetadata } from './chatDeliveryContract'
import type { ConversationMessage, ReplyEmotion } from './conversationContract'

export { CHAT_STREAM_EVENT_NAMES }
export type { ChatStreamEventName }

export interface ChatConnectedEventData {
  event_id: string
  ts: string
  message: string
}

export interface ChatHeartbeatEventData {
  event_id: string
  ts: string
}

export interface ChatProcessingEventData extends ChatDeliveryMetadata {
  event_id: string
  request_id: string
  request_ids?: string[]
  character_id: number
  conversation_id: number
  batch_count: number
  ts: string
  trace_id?: string | null
}

export interface ChatReplyChunkEventData extends ChatDeliveryMetadata {
  event_id: string
  request_id: string
  request_ids?: string[]
  character_id: number
  conversation_id: number
  chunk_index: number
  chunk_total: number
  chunk_text: string
  emotion?: ReplyEmotion | null
  ts: string
}

export interface ChatReplyDoneEventData extends ChatDeliveryMetadata {
  event_id: string
  request_id?: string
  request_ids?: string[]
  character_id: number
  conversation_id: number
  ts: string
  merge_history_id: number
  assistant_message_ids: number[]
  assistant_messages: ConversationMessage[]
}

export interface ChatErrorEventData extends ChatDeliveryMetadata {
  event_id: string
  request_id?: string
  request_ids?: string[]
  character_id?: number
  conversation_id?: number | null
  ts: string
  trace_id?: string | null
  message: string
  code?: string
  raw_event?: string
}

export type ChatStreamEvent =
  | { event: 'connected'; data: ChatConnectedEventData }
  | { event: 'heartbeat'; data: ChatHeartbeatEventData }
  | { event: 'processing'; data: ChatProcessingEventData }
  | { event: 'reply_chunk'; data: ChatReplyChunkEventData }
  | { event: 'reply_done'; data: ChatReplyDoneEventData }
  | { event: 'error'; data: ChatErrorEventData }
