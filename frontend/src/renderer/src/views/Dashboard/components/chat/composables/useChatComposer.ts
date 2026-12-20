import { ref, watch, type Ref } from 'vue'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { sendConversationMessageByCharacter } from '@renderer/services/conversationService'
import type {
  ConversationChannel,
  ConversationChatRequest,
  ConversationQueuedResponse,
  ConversationSummary
} from '@renderer/types/conversationContract'
import { getErrorMessage } from '@renderer/utils'
import type { ProactiveContextAnchor } from '@shared/electronIpcContract'

import {
  composeQuotedMessageContent,
  createTemporaryUserMessage,
  extractQuoteDraftForRestore,
  replaceTemporaryUserMessage,
  type ChatMessageItem,
  type ChatQuoteDraft
} from '../presentation'

export const MAX_CHAT_MESSAGE_LENGTH = 4000

export interface ChatComposerGateway {
  sendMessage: (
    characterId: number,
    payload: ConversationChatRequest
  ) => Promise<ConversationQueuedResponse>
  connectStream: () => void
}

export interface ChatDraftStorage {
  get: (characterId: number | null) => string
  set: (characterId: number | null, value: string) => void
}

export interface ChatComposerOptions {
  messages: Ref<ChatMessageItem[]>
  activeConversation: Ref<ConversationSummary | null>
  getActiveChannel: () => ConversationChannel
  getCharacterId: () => number | null
  isBlocked: () => boolean
  onConversationUpdated: (conversation: ConversationSummary) => void
  onMessageQueued?: (characterId: number) => void
  onConnectionError: (message: string) => void
  setError: (message: string) => void
  scrollToBottom: () => Promise<void>
  allocateTemporaryMessageId: () => number
  getProactiveAnchor?: () => ProactiveContextAnchor | null
  clearProactiveAnchor?: () => void
  draftStorage?: ChatDraftStorage
  gateway?: ChatComposerGateway
}

export interface ChatComposer {
  chatInput: Ref<string>
  quotedMessage: Ref<ChatQuoteDraft | null>
  pendingRequests: Ref<number>
  setQuotedMessage: (quote: ChatQuoteDraft | null) => void
  clearQuotedMessage: () => void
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
  const chatInput = ref(options.draftStorage?.get(options.getCharacterId()) ?? '')
  const quotedMessage = ref<ChatQuoteDraft | null>(null)
  const pendingRequests = ref(0)
  const trackedTemporaryMessageIds = new Set<number>()
  let generation = 0
  let clientOrderSequence = 0
  let disposed = false
  let hydratingDraft = false

  const stopDraftWatcher = watch(chatInput, (nextValue) => {
    if (hydratingDraft || disposed) return
    options.draftStorage?.set(options.getCharacterId(), nextValue)
  })

  function syncDraft(): void {
    hydratingDraft = true
    chatInput.value = options.draftStorage?.get(options.getCharacterId()) ?? ''
    hydratingDraft = false
  }

  function setQuotedMessage(quote: ChatQuoteDraft | null): void {
    quotedMessage.value = quote
  }

  function clearQuotedMessage(): void {
    quotedMessage.value = null
  }

  function reset(): void {
    generation += 1
    syncDraft()
    quotedMessage.value = null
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
    stopDraftWatcher()
    generation += 1
    quotedMessage.value = null
    pendingRequests.value = 0
    if (trackedTemporaryMessageIds.size) {
      options.messages.value = options.messages.value.filter(
        (message) => !trackedTemporaryMessageIds.has(message.id)
      )
      trackedTemporaryMessageIds.clear()
    }
  }

  function isCurrent(operationGeneration: number): boolean {
    return !disposed && generation === operationGeneration
  }

  async function dispatchTemporaryMessage(
    characterId: number,
    tempId: number,
    content: string,
    operationGeneration: number,
    anchor: ProactiveContextAnchor | null = null
  ): Promise<void> {
    gateway.connectStream()
    pendingRequests.value += 1
    options.setError('')
    window.api?.screenObservation?.reportChatActivity?.(Date.now())

    try {
      const requestPayload: ConversationChatRequest = { message: content }
      if (anchor && anchor.characterId === characterId) {
        if (anchor.proactiveMessageId) {
          requestPayload.reply_to_proactive_message_id = anchor.proactiveMessageId
        }
        if (anchor.observationId) {
          requestPayload.observation_id = anchor.observationId
        }
      }
      const response = await gateway.sendMessage(characterId, requestPayload)
      if (!isCurrent(operationGeneration)) return
      if (anchor && anchor.characterId === characterId) {
        options.clearProactiveAnchor?.()
      }
      trackedTemporaryMessageIds.delete(tempId)
      options.messages.value = replaceTemporaryUserMessage(
        options.messages.value,
        tempId,
        response.user_message
      )
      options.activeConversation.value = response.conversation
      options.onConversationUpdated(response.conversation)
      options.onMessageQueued?.(characterId)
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

    const body = chatInput.value.trim()
    if (!body) return
    const activeQuote = quotedMessage.value
    const content = composeQuotedMessageContent(body, activeQuote)
    if (content.length > MAX_CHAT_MESSAGE_LENGTH) {
      const message = `单条消息最多 ${MAX_CHAT_MESSAGE_LENGTH} 个字符，当前 ${content.length} 个字符`
      options.setError(message)
      options.onConnectionError(message)
      return
    }

    const operationGeneration = generation
    const anchor = options.getProactiveAnchor?.() ?? null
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
    quotedMessage.value = null
    options.draftStorage?.set(characterId, '')
    void options.scrollToBottom()

    await dispatchTemporaryMessage(
      characterId,
      temporaryMessage.id,
      content,
      operationGeneration,
      anchor
    )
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
    await dispatchTemporaryMessage(
      characterId,
      tempId,
      target.content,
      operationGeneration,
      options.getProactiveAnchor?.() ?? null
    )
  }

  function restoreFailedMessage(tempId: number): void {
    const target = options.messages.value.find(
      (item) => item.id === tempId && item.deliveryStatus === 'failed'
    )
    if (!target) return

    const restored = extractQuoteDraftForRestore(target.content)
    if (restored.quote) {
      quotedMessage.value = restored.quote
    }
    chatInput.value = chatInput.value.trim()
      ? `${chatInput.value}\n${restored.body}`
      : restored.body
    dismissFailedMessage(tempId)
  }

  function dismissFailedMessage(tempId: number): void {
    trackedTemporaryMessageIds.delete(tempId)
    options.messages.value = options.messages.value.filter((item) => item.id !== tempId)
  }

  return {
    chatInput,
    quotedMessage,
    pendingRequests,
    setQuotedMessage,
    clearQuotedMessage,
    dispose,
    reset,
    sendMessage,
    retryFailedMessage,
    restoreFailedMessage,
    dismissFailedMessage
  }
}
