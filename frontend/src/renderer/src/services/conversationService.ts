import { apiRequest } from '@renderer/services/util/api'
import type {
  ConversationChatRequest,
  ConversationChannel,
  ConversationClearResponse,
  ConversationMessagesResponse,
  ConversationQueuedResponse
} from '@renderer/types/conversationContract'

interface GetConversationMessagesOptions {
  limit?: number
  beforeId?: number | null
  channel?: ConversationChannel
}

export async function getConversationMessagesByCharacter(
  characterId: number,
  options: GetConversationMessagesOptions = {}
): Promise<ConversationMessagesResponse> {
  const params = new URLSearchParams()
  params.set('limit', String(options.limit ?? 50))
  params.set('channel', options.channel ?? 'chat')
  if (options.beforeId) {
    params.set('before_id', String(options.beforeId))
  }

  return apiRequest<ConversationMessagesResponse>(
    `/aichat/conversations/by-character/${characterId}/messages?${params.toString()}`
  )
}

export async function sendConversationMessageByCharacter(
  characterId: number,
  payload: ConversationChatRequest
): Promise<ConversationQueuedResponse> {
  return apiRequest<ConversationQueuedResponse>(
    `/aichat/conversations/by-character/${characterId}/messages`,
    {
      method: 'POST',
      body: payload
    }
  )
}

export async function clearConversationMessagesByCharacter(
  characterId: number,
  channel: ConversationChannel = 'chat'
): Promise<ConversationClearResponse> {
  const params = new URLSearchParams()
  params.set('channel', channel)
  return apiRequest<ConversationClearResponse>(
    `/aichat/conversations/by-character/${characterId}/messages?${params.toString()}`,
    {
      method: 'DELETE'
    }
  )
}
