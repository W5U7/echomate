import { getConversationMessagesByCharacter } from '@renderer/services/conversationService'
import type {
  ConversationChannel,
  ConversationMessagesResponse
} from '@renderer/types/conversationContract'
import { isLive2DEmotion, type Live2DEmotion } from '@shared/live2dModelContract'

type ConversationMessagesLoader = (
  characterId: number,
  options: { limit: number; channel: ConversationChannel }
) => Promise<ConversationMessagesResponse>

export async function loadLatestAssistantEmotion(
  characterId: number,
  loadMessages: ConversationMessagesLoader = getConversationMessagesByCharacter
): Promise<Live2DEmotion | null> {
  const results = await Promise.allSettled(
    (['chat', 'live2d'] as const).map((channel) =>
      loadMessages(characterId, { limit: 50, channel })
    )
  )

  let latestEmotion: Live2DEmotion | null = null
  let latestTimestamp = Number.NEGATIVE_INFINITY
  let latestMessageId = Number.NEGATIVE_INFINITY

  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    for (const message of result.value.messages) {
      if (message.sender_type !== 2 || !isLive2DEmotion(message.emotion)) continue
      const timestamp = Date.parse(message.created_at)
      const comparableTimestamp = Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY
      if (
        comparableTimestamp > latestTimestamp ||
        (comparableTimestamp === latestTimestamp && message.id > latestMessageId)
      ) {
        latestEmotion = message.emotion
        latestTimestamp = comparableTimestamp
        latestMessageId = message.id
      }
    }
  }

  return latestEmotion
}
