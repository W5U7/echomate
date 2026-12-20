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
  tone: ReplyEmotion
  emoji: string
  label: string
}

export interface ChatStreamRenderItem {
  message: ChatMessageItem
  dateDivider: string | null
  isGroupStart: boolean
  isGroupEnd: boolean
}

export interface ParsedUserMessage {
  quoteLines: string[]
  body: string
}

export interface ChatQuoteDraft {
  sourceId?: number
  senderLabel: string
  snippet: string
}

export const MAX_QUOTE_SNIPPET_LENGTH = 120

const MESSAGE_GROUP_WINDOW_MS = 5 * 60 * 1000

const MOOD_META: Record<ReplyEmotion, ChatMood> = {
  calm: { tone: 'calm', emoji: '😌', label: '平静' },
  sad: { tone: 'sad', emoji: '😢', label: '伤心' },
  angry: { tone: 'angry', emoji: '😠', label: '生气' },
  happy: { tone: 'happy', emoji: '😊', label: '开心' },
  disappointed: { tone: 'disappointed', emoji: '😞', label: '失望' }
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

const timestampCache = new Map<string, number>()

function parseCachedTimestampMs(value: string): number {
  const cached = timestampCache.get(value)
  if (cached !== undefined) return cached
  const ms = Date.parse(value)
  if (timestampCache.size > 2000) timestampCache.clear()
  timestampCache.set(value, ms)
  return ms
}

export function compareMessageTime(a: ChatMessageItem, b: ChatMessageItem): number {
  const at = parseCachedTimestampMs(a.created_at)
  const bt = parseCachedTimestampMs(b.created_at)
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
  if (isSameCalendarDay(date, now)) return `${hh}:${mm}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
}

export function isSameCalendarDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  )
}

export function formatDateDividerLabel(value?: string | null, now = new Date()): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  if (isSameCalendarDay(date, now)) return '今天'
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (isSameCalendarDay(date, yesterday)) return '昨天'
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
}

function canGroupAdjacentMessages(previous: ChatMessageItem, current: ChatMessageItem): boolean {
  if (previous.sender_type !== current.sender_type) return false
  if (previous.deliveryStatus === 'failed' || current.deliveryStatus === 'failed') return false
  const prevMs = parseCachedTimestampMs(previous.created_at)
  const currMs = parseCachedTimestampMs(current.created_at)
  if (!Number.isFinite(prevMs) || !Number.isFinite(currMs)) return false
  if (Math.abs(currMs - prevMs) > MESSAGE_GROUP_WINDOW_MS) return false
  return isSameCalendarDay(new Date(prevMs), new Date(currMs))
}

export function buildChatStreamRenderItems(
  messages: readonly ChatMessageItem[],
  now = new Date()
): ChatStreamRenderItem[] {
  return messages.map((message, index) => {
    const previous = index > 0 ? messages[index - 1] : null
    const next = index < messages.length - 1 ? messages[index + 1] : null
    const currDate = new Date(message.created_at)
    const prevDate = previous ? new Date(previous.created_at) : null

    let dateDivider: string | null = null
    if (!Number.isNaN(currDate.getTime())) {
      const needsDivider =
        !previous ||
        !prevDate ||
        Number.isNaN(prevDate.getTime()) ||
        !isSameCalendarDay(prevDate, currDate)
      if (needsDivider) {
        dateDivider = formatDateDividerLabel(message.created_at, now) || null
      }
    }

    const isGroupStart = !previous || !canGroupAdjacentMessages(previous, message)
    const isGroupEnd = !next || !canGroupAdjacentMessages(message, next)

    return {
      message,
      dateDivider,
      isGroupStart,
      isGroupEnd
    }
  })
}

export function parseUserQuotedMessage(content: string): ParsedUserMessage {
  const lines = content.split(/\r?\n/)
  const quoteLines: string[] = []
  let index = 0

  while (index < lines.length) {
    const match = /^>\s?(.*)$/.exec(lines[index])
    if (!match) break
    const text = match[1].trim()
    if (text) quoteLines.push(text)
    index += 1
  }

  if (!quoteLines.length) {
    return { quoteLines: [], body: content }
  }

  while (index < lines.length && lines[index].trim() === '') {
    index += 1
  }

  return {
    quoteLines,
    body: lines.slice(index).join('\n')
  }
}

export function buildChatQuoteDraft(
  message: ChatMessageItem,
  senderLabel: string
): ChatQuoteDraft | null {
  const rawText =
    message.sender_type === 1
      ? parseUserQuotedMessage(message.content).body || message.content
      : message.content
  const collapsed = rawText.replace(/\s+/g, ' ').trim()
  if (!collapsed) return null
  const snippet =
    collapsed.length > MAX_QUOTE_SNIPPET_LENGTH
      ? `${collapsed.slice(0, MAX_QUOTE_SNIPPET_LENGTH)}…`
      : collapsed
  const normalizedLabel = senderLabel.trim() || (message.sender_type === 1 ? '我' : '伙伴')
  return {
    sourceId: message.id,
    senderLabel: normalizedLabel,
    snippet
  }
}

export function composeQuotedMessageContent(body: string, quote: ChatQuoteDraft | null): string {
  const trimmedBody = body.trim()
  if (!quote) return trimmedBody
  const normalizedSnippet = quote.snippet.replace(/\s+/g, ' ').trim()
  if (!normalizedSnippet) return trimmedBody
  return `> ${normalizedSnippet}\n\n${trimmedBody}`
}

export function extractQuoteDraftForRestore(content: string): {
  quote: ChatQuoteDraft | null
  body: string
} {
  const parsed = parseUserQuotedMessage(content)
  if (!parsed.quoteLines.length || !parsed.body.trim()) {
    return { quote: null, body: content }
  }
  const snippet = parsed.quoteLines.join(' ').replace(/\s+/g, ' ').trim()
  if (!snippet) {
    return { quote: null, body: parsed.body }
  }
  return {
    quote: {
      senderLabel: '引用消息',
      snippet
    },
    body: parsed.body
  }
}

export function findQuotedMessageTargetId(
  messages: readonly ChatMessageItem[],
  currentMessageId: number,
  quoteLines: readonly string[]
): number | null {
  const normalizedQuote = quoteLines.join(' ').replace(/\s+/g, ' ').trim()
  if (!normalizedQuote) return null
  const isTruncated = normalizedQuote.endsWith('…')
  const matchNeedle = isTruncated ? normalizedQuote.slice(0, -1).trim() : normalizedQuote
  if (!matchNeedle) return null

  const currentIndex = messages.findIndex((item) => item.id === currentMessageId)
  const searchUpperBound = currentIndex >= 0 ? currentIndex : messages.length

  for (let i = searchUpperBound - 1; i >= 0; i -= 1) {
    const candidate = messages[i]
    const candidateText = (
      candidate.sender_type === 1
        ? parseUserQuotedMessage(candidate.content).body || candidate.content
        : candidate.content
    )
      .replace(/\s+/g, ' ')
      .trim()
    if (!candidateText) continue
    if (isTruncated ? candidateText.startsWith(matchNeedle) : candidateText === matchNeedle) {
      return candidate.id
    }
  }
  return null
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

export function appendMessageOrdered(
  existing: readonly ChatMessageItem[],
  nextMessage: ChatMessageItem
): ChatMessageItem[] {
  if (!existing.length || compareMessageTime(existing[existing.length - 1], nextMessage) <= 0) {
    return [...existing, nextMessage]
  }
  return [...existing, nextMessage].sort(compareMessageTime)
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
