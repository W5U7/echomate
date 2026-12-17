import type { ConversationMessage, ReplyEmotion } from '@renderer/types/conversationContract'
import { isLive2DEmotion } from '@shared/live2dModelContract'

export type ChatMessageDeliveryStatus = 'sending' | 'sent' | 'failed'

export interface ChatMessageItem extends ConversationMessage {
  isTemporary?: boolean
  streamDisplayKey?: string
  clientOrder?: number
  deliveryStatus?: ChatMessageDeliveryStatus
  deliveryError?: string
}

export interface ChatMood {
  emoji: string
  label: string
}

const MOOD_META: Record<ReplyEmotion, ChatMood> = {
  calm: { emoji: '😌', label: '平静' },
  sad: { emoji: '😢', label: '伤心' },
  angry: { emoji: '😠', label: '生气' },
  happy: { emoji: '😊', label: '开心' },
  disappointed: { emoji: '😞', label: '失望' }
}

export function resolveLatestAssistantEmotion(
  messages: readonly ChatMessageItem[]
): ReplyEmotion | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.sender_type !== 2 || !isLive2DEmotion(message.emotion)) continue
    return message.emotion
  }
  return null
}

export function resolveCurrentMood(messages: readonly ChatMessageItem[]): ChatMood {
  return MOOD_META[resolveLatestAssistantEmotion(messages) ?? 'calm']
}

export function compareMessageTime(a: ChatMessageItem, b: ChatMessageItem): number {
  const at = new Date(a.created_at).getTime()
  const bt = new Date(b.created_at).getTime()
  const aValid = Number.isFinite(at)
  const bValid = Number.isFinite(bt)
  if (aValid && bValid && at !== bt) return at - bt

  const aPersisted = a.id > 0 && !a.isTemporary
  const bPersisted = b.id > 0 && !b.isTemporary
  if (aPersisted !== bPersisted) {
    return aPersisted ? -1 : 1
  }

  if (aPersisted && bPersisted) {
    return a.id - b.id
  }

  if (
    a.clientOrder !== undefined &&
    b.clientOrder !== undefined &&
    a.clientOrder !== b.clientOrder
  ) {
    return a.clientOrder - b.clientOrder
  }

  // Temporary IDs are allocated monotonically downward (-1, -2, -3...), so reverse comparison preserves insertion order.
  if (a.id !== b.id) return b.id - a.id
  return 0
}

export function formatTime(value?: string | null, now = new Date()): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (isToday) return `${hh}:${mm}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
}

export function messageRenderKey(message: ChatMessageItem): string {
  return message.streamDisplayKey ?? `message:${message.id}`
}

export function buildAssistantStreamDisplayKey(requestId: string, chunkIndex: number): string {
  return `assistant-stream:${requestId}:${chunkIndex}`
}

export function parseStreamTimestampMs(value: string, fallbackMs = Date.now()): number {
  const timestamp = new Date(value).getTime()
  if (!Number.isFinite(timestamp)) {
    return fallbackMs
  }
  return timestamp
}

export function createTemporaryUserMessage(
  id: number,
  content: string,
  createdAt = new Date().toISOString(),
  clientOrder?: number
): ChatMessageItem {
  return {
    id,
    conversation_id: 0,
    sender_type: 1,
    content,
    created_at: createdAt,
    isTemporary: true,
    clientOrder,
    deliveryStatus: 'sending'
  }
}

export function mergeMessages(
  existing: readonly ChatMessageItem[],
  incoming: readonly ConversationMessage[]
): ChatMessageItem[] {
  const store = new Map<number, ChatMessageItem>()
  for (const item of existing) store.set(item.id, item)
  for (const item of incoming) {
    const previous = store.get(item.id)
    const nextItem: ChatMessageItem = { ...item }
    if (previous?.streamDisplayKey) {
      nextItem.streamDisplayKey = previous.streamDisplayKey
    }
    store.set(item.id, nextItem)
  }
  return Array.from(store.values()).sort(compareMessageTime)
}

export function replaceTemporaryUserMessage(
  existing: readonly ChatMessageItem[],
  tempId: number,
  nextMessage: ConversationMessage
): ChatMessageItem[] {
  const nextList = existing.filter((item) => item.id !== tempId && item.id !== nextMessage.id)
  nextList.push({ ...nextMessage, deliveryStatus: 'sent' })
  nextList.sort(compareMessageTime)
  return nextList
}

export function promoteStreamingMessages(
  existing: readonly ChatMessageItem[],
  tempIds: readonly number[],
  assistantMessages: readonly ConversationMessage[]
): ChatMessageItem[] {
  const tempIdSet = new Set(tempIds)
  if (!tempIds.length) {
    return mergeMessages(existing, assistantMessages)
  }

  if (tempIds.length !== assistantMessages.length) {
    const withoutTemps = existing.filter((item) => !tempIdSet.has(item.id))
    return mergeMessages(withoutTemps, assistantMessages)
  }

  const assistantByTempId = new Map<number, ConversationMessage>()
  const incomingRealIds = new Set<number>()
  tempIds.forEach((tempId, index) => {
    const assistantMessage = assistantMessages[index]
    assistantByTempId.set(tempId, assistantMessage)
    incomingRealIds.add(assistantMessage.id)
  })

  // Keep any existing streamDisplayKey on already-persisted duplicates, then deduplicate by real id.
  const promotedById = new Map<number, ChatMessageItem>()
  const others: ChatMessageItem[] = []

  for (const item of existing) {
    const promotedSource = assistantByTempId.get(item.id)
    if (promotedSource) {
      const promoted: ChatMessageItem = { ...promotedSource }
      if (item.streamDisplayKey) {
        promoted.streamDisplayKey = item.streamDisplayKey
      }
      promotedById.set(promoted.id, promoted)
      continue
    }

    if (incomingRealIds.has(item.id)) {
      if (!promotedById.has(item.id)) {
        promotedById.set(item.id, { ...item })
      }
      continue
    }

    others.push(item)
  }

  for (const assistantMessage of assistantMessages) {
    if (!promotedById.has(assistantMessage.id)) {
      promotedById.set(assistantMessage.id, { ...assistantMessage })
    }
  }

  return [...others, ...promotedById.values()].sort(compareMessageTime)
}
