import type { ConversationMessage, ReplyEmotion } from '@renderer/types/conversationContract'
import { isLive2DEmotion } from '@shared/live2dModelContract'

export interface ChatMessageItem extends ConversationMessage {
  isTemporary?: boolean
  streamDisplayKey?: string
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
  if (a.id !== b.id) return a.id - b.id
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

export function parseStreamTimestampMs(value: string): number {
  const timestamp = new Date(value).getTime()
  if (!Number.isFinite(timestamp)) {
    throw new Error('Invalid chat stream timestamp')
  }
  return timestamp
}

export function createTemporaryUserMessage(
  id: number,
  content: string,
  createdAt = new Date().toISOString()
): ChatMessageItem {
  return {
    id,
    conversation_id: 0,
    sender_type: 1,
    content,
    created_at: createdAt,
    isTemporary: true
  }
}

export function mergeMessages(
  existing: readonly ChatMessageItem[],
  incoming: readonly ConversationMessage[]
): ChatMessageItem[] {
  const store = new Map<number, ChatMessageItem>()
  for (const item of existing) store.set(item.id, item)
  for (const item of incoming) store.set(item.id, item)
  return Array.from(store.values()).sort(compareMessageTime)
}

export function replaceTemporaryUserMessage(
  existing: readonly ChatMessageItem[],
  tempId: number,
  nextMessage: ConversationMessage
): ChatMessageItem[] {
  const nextList = existing.filter((item) => item.id !== tempId)
  nextList.push(nextMessage)
  nextList.sort(compareMessageTime)
  return nextList
}
