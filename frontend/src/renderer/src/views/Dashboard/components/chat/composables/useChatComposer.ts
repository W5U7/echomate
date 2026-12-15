import { ref, type Ref } from 'vue'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { sendConversationMessageByCharacter } from '@renderer/services/conversationService'
import type { ConversationChannel, ConversationSummary } from '@renderer/types/conversationContract'
import { getErrorMessage } from '@renderer/utils'

import {
  createTemporaryUserMessage,
  replaceTemporaryUserMessage,
  type ChatMessageItem
} from '../presentation'

export interface ChatComposerOptions {
  messages: Ref<ChatMessageItem[]>
  activeConversation: Ref<ConversationSummary | null>
  getActiveChannel: () => ConversationChannel
  getCharacterId: () => number | null
  isBlocked: () => boolean
  onConversationUpdated: (conversation: ConversationSummary) => void
  onConnectionError: (message: string) => void
  setError: (message: string) => void
  scrollToBottom: () => Promise<void>
  allocateTemporaryMessageId: () => number
}

export interface ChatComposer {
  chatInput: Ref<string>
  pendingRequests: Ref<number>
  dispose: () => void
  reset: () => void
  sendMessage: () => Promise<void>
}

export function useChatComposer(options: ChatComposerOptions): ChatComposer {
  const chatInput = ref('')
  const pendingRequests = ref(0)
  const pendingTemporaryMessageIds = new Set<number>()
  let generation = 0
  let disposed = false

  function reset(): void {
    generation += 1
    chatInput.value = ''
    pendingRequests.value = 0
    if (pendingTemporaryMessageIds.size) {
      options.messages.value = options.messages.value.filter(
        (message) => !pendingTemporaryMessageIds.has(message.id)
      )
      pendingTemporaryMessageIds.clear()
    }
  }

  function dispose(): void {
    disposed = true
    reset()
  }

  function isCurrent(operationGeneration: number): boolean {
    return !disposed && generation === operationGeneration
  }

  async function sendMessage(): Promise<void> {
    if (disposed || options.getActiveChannel() !== 'chat' || options.isBlocked()) return
    const characterId = options.getCharacterId()
    if (!characterId) return

    const content = chatInput.value.trim()
    if (!content) return
    const operationGeneration = generation

    try {
      await chatStreamManager.ensureConnected()
    } catch (error) {
      if (!isCurrent(operationGeneration)) return
      const message = getErrorMessage(error, '聊天事件流连接失败')
      options.setError(message)
      options.onConnectionError(message)
      return
    }
    if (!isCurrent(operationGeneration)) return

    const temporaryMessage = createTemporaryUserMessage(
      options.allocateTemporaryMessageId(),
      content
    )
    pendingTemporaryMessageIds.add(temporaryMessage.id)
    options.messages.value = [...options.messages.value, temporaryMessage]
    chatInput.value = ''
    options.setError('')
    pendingRequests.value += 1
    await options.scrollToBottom()
    if (!isCurrent(operationGeneration)) return

    try {
      const response = await sendConversationMessageByCharacter(characterId, { message: content })
      if (!isCurrent(operationGeneration)) return
      options.messages.value = replaceTemporaryUserMessage(
        options.messages.value,
        temporaryMessage.id,
        response.user_message
      )
      options.activeConversation.value = response.conversation
      options.onConversationUpdated(response.conversation)
      await options.scrollToBottom()
    } catch (error) {
      if (!isCurrent(operationGeneration)) return
      options.messages.value = options.messages.value.filter(
        (item) => item.id !== temporaryMessage.id
      )
      options.setError(getErrorMessage(error, '发送消息失败'))
    } finally {
      if (isCurrent(operationGeneration)) {
        pendingTemporaryMessageIds.delete(temporaryMessage.id)
        pendingRequests.value = Math.max(0, pendingRequests.value - 1)
      }
    }
  }

  return {
    chatInput,
    pendingRequests,
    dispose,
    reset,
    sendMessage
  }
}
