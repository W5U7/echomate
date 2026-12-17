import { ref, type Ref } from 'vue'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { sendConversationMessageByCharacter } from '@renderer/services/conversationService'
import type {
  ConversationChannel,
  ConversationQueuedResponse,
  ConversationSummary
} from '@renderer/types/conversationContract'
import { getErrorMessage } from '@renderer/utils'

import {
  createTemporaryUserMessage,
  replaceTemporaryUserMessage,
  type ChatMessageItem
} from '../presentation'

export const MAX_CHAT_MESSAGE_LENGTH = 4000

export interface ChatComposerGateway {
  sendMessage: (
    characterId: number,
    payload: { message: string }
  ) => Promise<ConversationQueuedResponse>
  connectStream: () => void
}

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
  gateway?: ChatComposerGateway
}

export interface ChatComposer {
  chatInput: Ref<string>
  pendingRequests: Ref<number>
  dispose: () => void
  reset: () => void
  sendMessage: () => Promise<void>
  retryFailedMessage: (tempId: number) => Promise<void>
  restoreFailedMessage: (tempId: number) => void
  dismissFailedMessage: (tempId: number) => void
}

const defaultGateway: ChatComposerGateway = {
  sendMessage: sendConversationMessageByCharacter,
  connectStream: () => chatStreamManager.connect()
}

export function useChatComposer(options: ChatComposerOptions): ChatComposer {
  const gateway = options.gateway ?? defaultGateway
  const chatInput = ref('')
  const pendingRequests = ref(0)
  const trackedTemporaryMessageIds = new Set<number>()
  let generation = 0
  let clientOrderSequence = 0
  let disposed = false

  function reset(): void {
    generation += 1
    chatInput.value = ''
    pendingRequests.value = 0
    if (trackedTemporaryMessageIds.size) {
      options.messages.value = options.messages.value.filter(
        (message) => !trackedTemporaryMessageIds.has(message.id)
      )
      trackedTemporaryMessageIds.clear()
    }
  }

  function dispose(): void {
    disposed = true
    reset()
  }

  function isCurrent(operationGeneration: number): boolean {
    return !disposed && generation === operationGeneration
  }

  async function dispatchTemporaryMessage(
    characterId: number,
    tempId: number,
    content: string,
    operationGeneration: number
  ): Promise<void> {
    gateway.connectStream()
    pendingRequests.value += 1
    options.setError('')

    try {
      const response = await gateway.sendMessage(characterId, { message: content })
      if (!isCurrent(operationGeneration)) return
      trackedTemporaryMessageIds.delete(tempId)
      options.messages.value = replaceTemporaryUserMessage(
        options.messages.value,
        tempId,
        response.user_message
      )
      options.activeConversation.value = response.conversation
      options.onConversationUpdated(response.conversation)
      void options.scrollToBottom()
    } catch (error) {
      const message = getErrorMessage(error, '发送消息失败')
      if (!isCurrent(operationGeneration)) {
        options.onConnectionError(`消息发送失败：${message}`)
        return
      }
      options.messages.value = options.messages.value.map((item) =>
        item.id === tempId ? { ...item, deliveryStatus: 'failed', deliveryError: message } : item
      )
      options.setError(message)
    } finally {
      if (isCurrent(operationGeneration)) {
        pendingRequests.value = Math.max(0, pendingRequests.value - 1)
      }
    }
  }

  async function sendMessage(): Promise<void> {
    if (disposed || options.getActiveChannel() !== 'chat' || options.isBlocked()) return
    const characterId = options.getCharacterId()
    if (!characterId) return

    const content = chatInput.value.trim()
    if (!content) return
    if (content.length > MAX_CHAT_MESSAGE_LENGTH) {
      const message = `单条消息最多 ${MAX_CHAT_MESSAGE_LENGTH} 个字符，当前 ${content.length} 个字符`
      options.setError(message)
      options.onConnectionError(message)
      return
    }

    const operationGeneration = generation
    clientOrderSequence += 1
    const temporaryMessage = createTemporaryUserMessage(
      options.allocateTemporaryMessageId(),
      content,
      new Date().toISOString(),
      clientOrderSequence
    )
    trackedTemporaryMessageIds.add(temporaryMessage.id)
    options.messages.value = [...options.messages.value, temporaryMessage]
    chatInput.value = ''
    void options.scrollToBottom()

    await dispatchTemporaryMessage(characterId, temporaryMessage.id, content, operationGeneration)
  }

  async function retryFailedMessage(tempId: number): Promise<void> {
    if (disposed || options.getActiveChannel() !== 'chat' || options.isBlocked()) return
    const characterId = options.getCharacterId()
    if (!characterId) return

    const target = options.messages.value.find(
      (item) => item.id === tempId && item.deliveryStatus === 'failed'
    )
    if (!target) return

    const operationGeneration = generation
    options.messages.value = options.messages.value.map((item) =>
      item.id === tempId ? { ...item, deliveryStatus: 'sending', deliveryError: undefined } : item
    )
    await dispatchTemporaryMessage(characterId, tempId, target.content, operationGeneration)
  }

  function restoreFailedMessage(tempId: number): void {
    const target = options.messages.value.find(
      (item) => item.id === tempId && item.deliveryStatus === 'failed'
    )
    if (!target) return

    chatInput.value = chatInput.value.trim()
      ? `${chatInput.value}\n${target.content}`
      : target.content
    dismissFailedMessage(tempId)
  }

  function dismissFailedMessage(tempId: number): void {
    trackedTemporaryMessageIds.delete(tempId)
    options.messages.value = options.messages.value.filter((item) => item.id !== tempId)
  }

  return {
    chatInput,
    pendingRequests,
    dispose,
    reset,
    sendMessage,
    retryFailedMessage,
    restoreFailedMessage,
    dismissFailedMessage
  }
}
