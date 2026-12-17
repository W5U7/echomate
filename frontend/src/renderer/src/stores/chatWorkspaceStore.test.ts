import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createChatWorkspaceStore } from './chatWorkspaceStore'

describe('chatWorkspaceStore', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('preserves per-character drafts across switches and clears them on reset', () => {
    const store = createChatWorkspaceStore({
      defaultDeveloperMode: false,
      defaultFollowChatWithPet: false
    })

    store.setDraft(1, '给伙伴1的草稿')
    store.setDraft(2, '给伙伴2的草稿')
    expect(store.getDraft(1)).toBe('给伙伴1的草稿')
    expect(store.getDraft(2)).toBe('给伙伴2的草稿')

    store.setDraft(1, '')
    expect(store.getDraft(1)).toBe('')
    expect(store.getDraft(2)).toBe('给伙伴2的草稿')

    store.reset()
    expect(store.getDraft(2)).toBe('')
  })

  it('tracks unread counts per channel and clears when character becomes visible on dashboard', () => {
    const store = createChatWorkspaceStore({
      defaultDeveloperMode: false,
      defaultFollowChatWithPet: false
    })

    store.setDashboardRouteActive(true)
    store.setActiveCharacterId(1)
    store.setActiveHistoryChannel('chat')

    // Active character on chat channel should not increment chat unread
    store.handleStreamEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-1',
        ts: '2026-01-01T00:00:00Z',
        conversation_id: 10,
        character_id: 1,
        request_id: 'r1',
        display_target: 'chat',
        merge_history_id: 1,
        assistant_message_ids: [101],
        assistant_messages: [
          {
            id: 101,
            conversation_id: 10,
            sender_type: 2,
            content: 'hello',
            created_at: '2026-01-01T00:00:00Z'
          }
        ]
      }
    })
    expect(store.getUnreadCount(1)).toBe(0)
    expect(store.totalUnreadCount.value).toBe(0)

    // Inactive character increments unread
    store.handleStreamEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-2',
        ts: '2026-01-01T00:00:02Z',
        conversation_id: 20,
        character_id: 2,
        request_id: 'r2',
        display_target: 'chat',
        merge_history_id: 2,
        assistant_message_ids: [201, 202],
        assistant_messages: [
          {
            id: 201,
            conversation_id: 20,
            sender_type: 2,
            content: 'hi',
            created_at: '2026-01-01T00:00:01Z'
          },
          {
            id: 202,
            conversation_id: 20,
            sender_type: 2,
            content: 'there',
            created_at: '2026-01-01T00:00:02Z'
          }
        ]
      }
    })
    expect(store.getUnreadCount(2)).toBe(2)
    expect(store.totalUnreadCount.value).toBe(2)

    // Live2D message for active character while viewing chat channel increments live2d unread only
    store.handleStreamEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-3',
        ts: '2026-01-01T00:00:03Z',
        conversation_id: 11,
        character_id: 1,
        request_id: 'r3',
        display_target: 'live2d',
        merge_history_id: 3,
        assistant_message_ids: [301],
        assistant_messages: [
          {
            id: 301,
            conversation_id: 11,
            sender_type: 2,
            content: 'pet ping',
            created_at: '2026-01-01T00:00:03Z'
          }
        ]
      }
    })
    expect(store.getLive2DUnreadCount(1)).toBe(1)
    expect(store.totalUnreadCount.value).toBe(2)

    // Switching to character 2 clears its chat unread
    store.setActiveCharacterId(2)
    expect(store.getUnreadCount(2)).toBe(0)
    expect(store.totalUnreadCount.value).toBe(0)

    // Switching back to character 1 and live2d channel clears live2d unread
    store.setActiveCharacterId(1)
    store.setActiveHistoryChannel('live2d')
    expect(store.getLive2DUnreadCount(1)).toBe(0)
  })

  it('auto-expires stuck thinking indicator via watchdog timer', () => {
    const store = createChatWorkspaceStore({
      defaultDeveloperMode: false,
      defaultFollowChatWithPet: false
    })

    store.markCharacterThinking(5, true, 5000)
    expect(store.isCharacterThinking(5)).toBe(true)

    vi.advanceTimersByTime(4999)
    expect(store.isCharacterThinking(5)).toBe(true)

    vi.advanceTimersByTime(1)
    expect(store.isCharacterThinking(5)).toBe(false)
  })
})
