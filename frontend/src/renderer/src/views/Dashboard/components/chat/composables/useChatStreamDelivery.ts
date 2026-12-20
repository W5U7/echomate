import { chatStreamManager } from '@renderer/services/chatStreamManager'
import type { ConversationChannel } from '@renderer/types/conversationContract'
import type { ChatDeliveryMetadata } from '@renderer/types/chatDeliveryContract'
import type {
  ChatErrorEventData,
  ChatProcessingEventData,
  ChatReplyChunkEventData,
  ChatReplyDoneEventData,
  ChatStreamEvent
} from '@renderer/types/chatStreamContract'

interface ChatStreamSource {
  subscribe: (handler: (event: ChatStreamEvent) => void) => () => void
}

export interface ChatStreamDeliveryOptions {
  getActiveCharacterId: () => number | null
  getActiveConversationId: () => number | null
  getActiveHistoryChannel: () => ConversationChannel
  onConnected?: () => void
  onProcessing?: (payload: ChatProcessingEventData) => void
  onReplyChunk: (payload: ChatReplyChunkEventData) => void
  onReplyDone: (payload: ChatReplyDoneEventData) => void
  onError?: (payload: ChatErrorEventData) => void
  stream?: ChatStreamSource
}

function shouldRenderInActiveHistory(
  payload: ChatDeliveryMetadata & { conversation_id?: number | null },
  activeHistoryChannel: ConversationChannel,
  activeConversationId: number | null
): boolean {
  if (activeHistoryChannel === 'live2d') {
    if (payload.display_target !== 'live2d') return false
  } else if (payload.display_target && payload.display_target !== 'chat') {
    return false
  }

  if (
    payload.conversation_id &&
    activeConversationId &&
    activeConversationId !== payload.conversation_id
  ) {
    return false
  }
  return true
}

export function useChatStreamDelivery(options: ChatStreamDeliveryOptions): () => void {
  const stream = options.stream ?? chatStreamManager

  return stream.subscribe((event) => {
    if (event.event === 'heartbeat' || event.event === 'pet_reaction') return
    if (event.event === 'connected') {
      options.onConnected?.()
      return
    }
    const activeCharacterId = options.getActiveCharacterId()
    const historyChannel = options.getActiveHistoryChannel()
    const conversationId = options.getActiveConversationId()
    if (event.event === 'error') {
      const payload = event.data
      if (!payload.character_id) {
        if (activeCharacterId) options.onError?.(payload)
        return
      }
      if (!shouldRenderInActiveHistory(payload, historyChannel, conversationId)) return
      if (activeCharacterId !== payload.character_id) return
      options.onError?.(payload)
      return
    }

    if (!shouldRenderInActiveHistory(event.data, historyChannel, conversationId)) return
    if (activeCharacterId !== event.data.character_id) return
    if (event.event === 'processing') {
      options.onProcessing?.(event.data)
      return
    }
    if (event.event === 'reply_chunk') {
      options.onReplyChunk(event.data)
      return
    }
    options.onReplyDone(event.data)
  })
}
