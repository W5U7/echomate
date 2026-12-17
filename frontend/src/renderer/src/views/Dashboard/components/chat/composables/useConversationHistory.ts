import { ref, type Ref } from 'vue'

import {
  clearConversationMessagesByCharacter,
  getConversationMessagesByCharacter
} from '@renderer/services/conversationService'
import type {
  ConversationChannel,
  ConversationClearResponse,
  ConversationMessagesResponse,
  ConversationSummary
} from '@renderer/types/conversationContract'
import { getErrorMessage } from '@renderer/utils'

import { mergeMessages, type ChatMessageItem } from '../presentation'

const MESSAGE_PAGE_SIZE = 50

export interface ConversationHistoryGateway {
  getMessages: (
    characterId: number,
    options: { limit: number; beforeId?: number | null; channel: ConversationChannel }
  ) => Promise<ConversationMessagesResponse>
  clearMessages: (
    characterId: number,
    channel: ConversationChannel
  ) => Promise<ConversationClearResponse>
}

export interface ConversationHistoryOptions {
  getActiveChannel: () => ConversationChannel
  getScrollElement: () => HTMLElement | null
  onConversationUpdated: (conversation: ConversationSummary) => void
  setError: (message: string) => void
  scrollToBottom: () => Promise<void>
  restoreAfterPrepend: (previousScrollHeight: number, previousScrollTop: number) => Promise<void>
  gateway?: ConversationHistoryGateway
}

export interface ConversationHistory {
  messages: Ref<ChatMessageItem[]>
  activeConversation: Ref<ConversationSummary | null>
  loadingMessages: Ref<boolean>
  loadingOlderMessages: Ref<boolean>
  clearingMessages: Ref<boolean>
  hasMoreMessages: Ref<boolean>
  loadFailed: Ref<boolean>
  olderLoadFailed: Ref<boolean>
  nextBeforeMessageId: Ref<number | null>
  load: (characterId: number) => Promise<void>
  reconcile: (characterId: number) => Promise<void>
  loadOlder: (characterId: number, options?: { manual?: boolean }) => Promise<void>
  clear: (characterId: number) => Promise<ConversationClearResponse | null>
  dispose: () => void
  reset: () => void
}

const defaultGateway: ConversationHistoryGateway = {
  getMessages: getConversationMessagesByCharacter,
  clearMessages: clearConversationMessagesByCharacter
}

export function useConversationHistory(options: ConversationHistoryOptions): ConversationHistory {
  const gateway = options.gateway ?? defaultGateway
  const messages = ref<ChatMessageItem[]>([])
  const activeConversation = ref<ConversationSummary | null>(null)
  const loadingMessages = ref(false)
  const loadingOlderMessages = ref(false)
  const clearingMessages = ref(false)
  const hasMoreMessages = ref(false)
  const loadFailed = ref(false)
  const olderLoadFailed = ref(false)
  const nextBeforeMessageId = ref<number | null>(null)
  let generation = 0
  let disposed = false

  function resetState(): void {
    loadingMessages.value = false
    loadingOlderMessages.value = false
    clearingMessages.value = false
    hasMoreMessages.value = false
    loadFailed.value = false
    olderLoadFailed.value = false
    nextBeforeMessageId.value = null
    messages.value = []
    activeConversation.value = null
  }

  function reset(): void {
    generation += 1
    resetState()
  }

  function dispose(): void {
    disposed = true
    generation += 1
    resetState()
  }

  function isCurrent(operationGeneration: number): boolean {
    return !disposed && generation === operationGeneration
  }

  async function load(characterId: number): Promise<void> {
    if (disposed) return
    const operationGeneration = generation
    loadingMessages.value = true
    loadingOlderMessages.value = false
    hasMoreMessages.value = false
    loadFailed.value = false
    olderLoadFailed.value = false
    nextBeforeMessageId.value = null
    options.setError('')
    let shouldScroll = false

    try {
      const response = await gateway.getMessages(characterId, {
        limit: MESSAGE_PAGE_SIZE,
        channel: options.getActiveChannel()
      })
      if (!isCurrent(operationGeneration)) return
      const activeTemporary = messages.value.filter(
        (item) =>
          item.isTemporary &&
          (item.conversation_id === 0 || item.conversation_id === response.conversation.id)
      )
      messages.value = mergeMessages(activeTemporary, response.messages)
      hasMoreMessages.value = response.has_more
      nextBeforeMessageId.value = response.next_before_id ?? null
      activeConversation.value = response.conversation
      options.onConversationUpdated(response.conversation)
      shouldScroll = true
    } catch (error) {
      if (!isCurrent(operationGeneration)) return
      messages.value = []
      loadFailed.value = true
      options.setError(getErrorMessage(error, '加载会话失败'))
    } finally {
      if (isCurrent(operationGeneration)) loadingMessages.value = false
    }

    if (shouldScroll && isCurrent(operationGeneration)) await options.scrollToBottom()
  }

  async function reconcile(characterId: number): Promise<void> {
    if (disposed || loadingMessages.value || clearingMessages.value) return
    const operationGeneration = generation
    try {
      const response = await gateway.getMessages(characterId, {
        limit: MESSAGE_PAGE_SIZE,
        channel: options.getActiveChannel()
      })
      if (!isCurrent(operationGeneration)) return
      messages.value = mergeMessages(messages.value, response.messages)
      activeConversation.value = response.conversation
      options.onConversationUpdated(response.conversation)
    } catch (error) {
      console.warn('[Chat] failed to reconcile conversation after reconnect', error)
    }
  }

  async function loadOlder(
    characterId: number,
    loadOptions: { manual?: boolean } = {}
  ): Promise<void> {
    if (disposed) return
    const beforeId = nextBeforeMessageId.value
    if (!hasMoreMessages.value || !beforeId) return
    if (loadingMessages.value || loadingOlderMessages.value || clearingMessages.value) return
    if (!loadOptions.manual && olderLoadFailed.value) return
    const operationGeneration = generation

    loadingOlderMessages.value = true
    olderLoadFailed.value = false
    options.setError('')
    let shouldRestoreScroll = false
    let previousScrollHeight = 0
    let previousScrollTop = 0

    try {
      const response = await gateway.getMessages(characterId, {
        limit: MESSAGE_PAGE_SIZE,
        beforeId,
        channel: options.getActiveChannel()
      })
      if (!isCurrent(operationGeneration)) return
      const body = options.getScrollElement()
      previousScrollHeight = body?.scrollHeight ?? 0
      previousScrollTop = body?.scrollTop ?? 0
      messages.value = mergeMessages(messages.value, response.messages)
      hasMoreMessages.value = response.has_more
      nextBeforeMessageId.value = response.next_before_id ?? null
      activeConversation.value = response.conversation
      options.onConversationUpdated(response.conversation)
      shouldRestoreScroll = true
    } catch (error) {
      if (!isCurrent(operationGeneration)) return
      olderLoadFailed.value = true
      options.setError(getErrorMessage(error, '加载更早消息失败'))
    } finally {
      if (isCurrent(operationGeneration)) loadingOlderMessages.value = false
    }

    if (shouldRestoreScroll && isCurrent(operationGeneration)) {
      await options.restoreAfterPrepend(previousScrollHeight, previousScrollTop)
    }
  }

  async function clear(characterId: number): Promise<ConversationClearResponse | null> {
    if (disposed) return null
    const operationGeneration = generation
    clearingMessages.value = true
    options.setError('')
    try {
      const response = await gateway.clearMessages(characterId, options.getActiveChannel())
      if (!isCurrent(operationGeneration)) return null
      resetState()
      activeConversation.value = response.conversation
      if (response.conversation) options.onConversationUpdated(response.conversation)
      return response
    } finally {
      if (isCurrent(operationGeneration)) clearingMessages.value = false
    }
  }

  return {
    messages,
    activeConversation,
    loadingMessages,
    loadingOlderMessages,
    clearingMessages,
    hasMoreMessages,
    loadFailed,
    olderLoadFailed,
    nextBeforeMessageId,
    load,
    reconcile,
    loadOlder,
    clear,
    dispose,
    reset
  }
}
