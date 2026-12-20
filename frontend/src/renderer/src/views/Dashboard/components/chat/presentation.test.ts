import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  buildChatQuoteDraft,
  buildChatStreamRenderItems,
  compareMessageTime,
  composeQuotedMessageContent,
  extractQuoteDraftForRestore,
  findQuotedMessageTargetId,
  formatDateDividerLabel,
  parseUserQuotedMessage,
  promoteStreamingMessages,
  resolveCurrentMood,
  type ChatMessageItem
} from './presentation'
import { useChatComposer } from './composables/useChatComposer'
import { ref } from 'vue'
import type { ConversationSummary } from '@renderer/types/conversationContract'

describe('chat presentation ordering and promotion', () => {
  it('sorts equal-timestamp negative temporary assistant chunks in ascending insertion order', () => {
    const sameTs = '2026-12-16T10:00:00.000Z'
    const items: ChatMessageItem[] = [
      {
        id: -1,
        conversation_id: 1,
        sender_type: 2,
        content: '第一句',
        created_at: sameTs,
        isTemporary: true,
        clientOrder: 1
      },
      {
        id: -2,
        conversation_id: 1,
        sender_type: 2,
        content: '第二句',
        created_at: sameTs,
        isTemporary: true,
        clientOrder: 2
      },
      {
        id: -3,
        conversation_id: 1,
        sender_type: 2,
        content: '第三句',
        created_at: sameTs,
        isTemporary: true,
        clientOrder: 3
      }
    ]

    const sorted = [...items].sort(compareMessageTime)
    expect(sorted.map((item) => item.content)).toEqual(['第一句', '第二句', '第三句'])

    // Even without clientOrder, negative temporary IDs (-1, -2, -3) stay ascending
    const withoutOrder = items.map((item) => ({ ...item, clientOrder: undefined }))
    expect([...withoutOrder].sort(compareMessageTime).map((item) => item.content)).toEqual([
      '第一句',
      '第二句',
      '第三句'
    ])
  })

  it('reconciles partial streamed chunks without error or duplicate bubbles on reply_done', () => {
    const existing: ChatMessageItem[] = [
      {
        id: 101,
        conversation_id: 1,
        sender_type: 2,
        content: '第一句',
        created_at: '2026-12-16T10:00:00.000Z'
      },
      {
        id: 102,
        conversation_id: 1,
        sender_type: 2,
        content: '第二句',
        created_at: '2026-12-16T10:00:00.000Z'
      },
      {
        id: -1,
        conversation_id: 1,
        sender_type: 2,
        content: '第三句',
        created_at: '2026-12-16T10:00:00.000Z',
        isTemporary: true,
        streamDisplayKey: 'assistant-stream:req-1:3'
      }
    ]

    const promoted = promoteStreamingMessages(
      existing,
      [-1],
      [
        {
          id: 101,
          conversation_id: 1,
          sender_type: 2,
          content: '第一句',
          created_at: '2026-12-16T10:00:00.000Z'
        },
        {
          id: 102,
          conversation_id: 1,
          sender_type: 2,
          content: '第二句',
          created_at: '2026-12-16T10:00:00.000Z'
        },
        {
          id: 103,
          conversation_id: 1,
          sender_type: 2,
          content: '第三句',
          created_at: '2026-12-16T10:00:00.000Z'
        }
      ]
    )

    expect(promoted.map((item) => item.id)).toEqual([101, 102, 103])
    expect(promoted.map((item) => item.content)).toEqual(['第一句', '第二句', '第三句'])
  })

  it('deduplicates already-loaded messages on SSE replay promotion', () => {
    const existing: ChatMessageItem[] = [
      {
        id: 101,
        conversation_id: 1,
        sender_type: 2,
        content: '已加载消息',
        created_at: '2026-12-16T10:00:00.000Z'
      },
      {
        id: -1,
        conversation_id: 1,
        sender_type: 2,
        content: '已加载消息',
        created_at: '2026-12-16T10:00:00.000Z',
        isTemporary: true,
        streamDisplayKey: 'assistant-stream:req-1:1'
      }
    ]

    const promoted = promoteStreamingMessages(
      existing,
      [-1],
      [
        {
          id: 101,
          conversation_id: 1,
          sender_type: 2,
          content: '已加载消息',
          created_at: '2026-12-16T10:00:00.000Z'
        }
      ]
    )

    expect(promoted).toHaveLength(1)
    expect(promoted[0].id).toBe(101)
    expect(promoted[0].streamDisplayKey).toBe('assistant-stream:req-1:1')
  })

  it('groups consecutive same-sender bursts and emits day dividers cleanly', () => {
    const now = new Date(2026, 11, 18, 12, 0, 0)
    const messages: ChatMessageItem[] = [
      {
        id: 1,
        conversation_id: 1,
        sender_type: 2,
        content: '昨晚早点睡呀',
        created_at: new Date(2026, 11, 17, 23, 30, 0).toISOString()
      },
      {
        id: 2,
        conversation_id: 1,
        sender_type: 2,
        content: '早上好！',
        created_at: new Date(2026, 11, 18, 9, 0, 0).toISOString()
      },
      {
        id: 3,
        conversation_id: 1,
        sender_type: 2,
        content: '今天也要加油哦',
        created_at: new Date(2026, 11, 18, 9, 0, 40).toISOString()
      },
      {
        id: 4,
        conversation_id: 1,
        sender_type: 1,
        content: '嗯嗯！',
        created_at: new Date(2026, 11, 18, 9, 1, 0).toISOString()
      }
    ]

    const rendered = buildChatStreamRenderItems(messages, now)
    expect(rendered.map((item) => item.dateDivider)).toEqual(['昨天', '今天', null, null])
    expect(rendered.map((item) => [item.isGroupStart, item.isGroupEnd])).toEqual([
      [true, true],
      [true, false],
      [false, true],
      [true, true]
    ])
    expect(formatDateDividerLabel(new Date(2025, 4, 3, 10, 0).toISOString(), now)).toBe(
      '2025年5月3日'
    )
    expect(resolveCurrentMood(messages).tone).toBe('calm')
  })

  it('parses leading quote lines out of user replies without mangling regular text', () => {
    expect(parseUserQuotedMessage('> 今天天气真好\n确实很适合散步')).toEqual({
      quoteLines: ['今天天气真好'],
      body: '确实很适合散步'
    })
    expect(parseUserQuotedMessage('普通消息 > 中间符号保留')).toEqual({
      quoteLines: [],
      body: '普通消息 > 中间符号保留'
    })
  })
})

describe('useChatComposer failure recovery', () => {
  let nextTempId = 0

  beforeEach(() => {
    nextTempId = 0
  })

  it('preserves failed user messages and supports retry and restore to input', async () => {
    const messages = ref<ChatMessageItem[]>([])
    const activeConversation = ref<ConversationSummary | null>(null)
    const sendMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('网络超时'))
      .mockResolvedValueOnce({
        conversation: {
          id: 10,
          user_id: 1,
          character_id: 7,
          channel: 'chat',
          last_message_content: '重要消息',
          last_message_at: '2026-12-16T10:00:00.000Z'
        },
        user_message: {
          id: 501,
          conversation_id: 10,
          sender_type: 1,
          content: '重要消息',
          created_at: '2026-12-16T10:00:00.000Z'
        },
        queued_count: 1,
        merge_window_seconds: 5,
        request_id: 'req-1',
        trace_id: 'trace-1',
        status: 'queued'
      })

    const composer = useChatComposer({
      messages,
      activeConversation,
      getActiveChannel: () => 'chat',
      getCharacterId: () => 7,
      isBlocked: () => false,
      onConversationUpdated: vi.fn(),
      onConnectionError: vi.fn(),
      setError: vi.fn(),
      scrollToBottom: vi.fn(async () => undefined),
      allocateTemporaryMessageId: () => {
        nextTempId -= 1
        return nextTempId
      },
      gateway: {
        sendMessage: sendMock,
        connectStream: vi.fn()
      }
    })

    composer.chatInput.value = '重要消息'
    await composer.sendMessage()

    expect(messages.value).toHaveLength(1)
    expect(messages.value[0].deliveryStatus).toBe('failed')
    expect(messages.value[0].content).toBe('重要消息')

    await composer.retryFailedMessage(messages.value[0].id)
    expect(messages.value).toHaveLength(1)
    expect(messages.value[0].id).toBe(501)
    expect(messages.value[0].deliveryStatus).toBe('sent')

    // Verify restore back to input on failure
    sendMock.mockRejectedValueOnce(new Error('发送失败'))
    composer.chatInput.value = '第二条消息'
    await composer.sendMessage()
    expect(messages.value[1].deliveryStatus).toBe('failed')

    composer.restoreFailedMessage(messages.value[1].id)
    expect(composer.chatInput.value).toBe('第二条消息')
    expect(messages.value).toHaveLength(1)
  })

  it('builds structured quotes without nested >, requires non-empty body, and restores failed quoted messages cleanly', async () => {
    const longOriginal: ChatMessageItem = {
      id: 10,
      conversation_id: 1,
      sender_type: 2,
      content: '你今天倒是挺准时啊，这会儿才来找我。',
      created_at: '2026-12-20T09:00:00.000Z'
    }
    const quotedUserReply: ChatMessageItem = {
      id: 11,
      conversation_id: 1,
      sender_type: 1,
      content: '> 你今天倒是挺准时啊，这会儿才来找我。\n\n刚忙完就来啦',
      created_at: '2026-12-20T09:01:00.000Z'
    }

    const fromAssistant = buildChatQuoteDraft(longOriginal, '小猫')
    expect(fromAssistant).toEqual({
      sourceId: 10,
      senderLabel: '小猫',
      snippet: '你今天倒是挺准时啊，这会儿才来找我。'
    })

    // Quoting a quoted user message extracts only the reply body, avoiding nested > >
    const fromUser = buildChatQuoteDraft(quotedUserReply, '我')
    expect(fromUser?.snippet).toBe('刚忙完就来啦')

    // Target lookup resolves the original message before the reply
    expect(
      findQuotedMessageTargetId([longOriginal, quotedUserReply], quotedUserReply.id, [
        '你今天倒是挺准时啊，这会儿才来找我。'
      ])
    ).toBe(10)

    const composed = composeQuotedMessageContent('马上就到', fromAssistant)
    expect(composed).toBe('> 你今天倒是挺准时啊，这会儿才来找我。\n\n马上就到')
    expect(extractQuoteDraftForRestore(composed)).toEqual({
      quote: {
        senderLabel: '引用消息',
        snippet: '你今天倒是挺准时啊，这会儿才来找我。'
      },
      body: '马上就到'
    })

    const messages = ref<ChatMessageItem[]>([longOriginal])
    const activeConversation = ref<ConversationSummary | null>(null)
    const sendMock = vi.fn().mockRejectedValueOnce(new Error('网络断开'))
    const composer = useChatComposer({
      messages,
      activeConversation,
      getActiveChannel: () => 'chat',
      getCharacterId: () => 7,
      isBlocked: () => false,
      onConversationUpdated: vi.fn(),
      onConnectionError: vi.fn(),
      setError: vi.fn(),
      scrollToBottom: vi.fn(async () => undefined),
      allocateTemporaryMessageId: () => {
        nextTempId -= 1
        return nextTempId
      },
      gateway: {
        sendMessage: sendMock,
        connectStream: vi.fn()
      }
    })

    composer.setQuotedMessage(fromAssistant)
    // Empty body should not send
    composer.chatInput.value = '   '
    await composer.sendMessage()
    expect(sendMock).not.toHaveBeenCalled()

    // Non-empty body sends composed markdown quote and clears quote state
    composer.chatInput.value = '刚忙完就来找你啦'
    await composer.sendMessage()
    expect(sendMock).toHaveBeenCalledWith(7, {
      message: '> 你今天倒是挺准时啊，这会儿才来找我。\n\n刚忙完就来找你啦'
    })
    expect(composer.quotedMessage.value).toBeNull()

    // Restoring failed quoted message splits back into structured quote + clean body
    const failedTemp = messages.value.find((m) => m.deliveryStatus === 'failed')
    expect(failedTemp).toBeDefined()
    composer.restoreFailedMessage(failedTemp!.id)
    expect(composer.chatInput.value).toBe('刚忙完就来找你啦')
    expect(composer.quotedMessage.value?.snippet).toBe('你今天倒是挺准时啊，这会儿才来找我。')
  })
})
