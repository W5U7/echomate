// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import type { CharacterItem } from '@renderer/types/characterServiceType'
import type { ConversationMessagesResponse } from '@renderer/types/conversationContract'

const getConversationMessagesByCharacterMock = vi.fn()
const clearConversationMessagesByCharacterMock = vi.fn()
const sendConversationMessageByCharacterMock = vi.fn()
const getCompanionActivityMock = vi.fn().mockResolvedValue({
  items: [
    {
      ts: '2026-12-20T10:15:00Z',
      observation_id: 'obs-1',
      action: 'react_only',
      app_category: 'ide',
      activity: 'coding',
      workstream_pattern: 'deep_focus',
      summary_label: '微表情陪伴 · 深度专注写代码'
    }
  ],
  companion_bond: {
    pet_affinity: 0.64,
    play_count: 3,
    bounce_count: 0,
    mood_stance: 'neutral',
    cool_down_until: null
  },
  daily_bubble_used: 4,
  daily_bubble_budget: 18
})

vi.mock('@renderer/services/companionBondService', () => ({
  getLive2DCompanionActivityByCharacter: (...args: unknown[]) => getCompanionActivityMock(...args)
}))

vi.mock('@renderer/services/conversationService', () => ({
  getConversationMessagesByCharacter: (...args: unknown[]) =>
    getConversationMessagesByCharacterMock(...args),
  clearConversationMessagesByCharacter: (...args: unknown[]) =>
    clearConversationMessagesByCharacterMock(...args),
  sendConversationMessageByCharacter: (...args: unknown[]) =>
    sendConversationMessageByCharacterMock(...args)
}))

vi.mock('@renderer/services/authSessionState', () => ({
  ensureCurrentUser: vi.fn().mockResolvedValue({
    id: 1,
    account: 'tester',
    nickname: 'Tester',
    gender: null,
    birthday: null,
    avatar_url: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    last_login_at: '2026-01-01T00:00:00Z'
  })
}))

vi.mock('@renderer/services/chatStreamManager', () => ({
  chatStreamManager: {
    connect: vi.fn(),
    subscribe: vi.fn(() => () => {})
  }
}))

import ChatPanel from './ChatPanel.vue'

function makeCharacter(id: number, name: string, withProfile: boolean): CharacterItem {
  return {
    id,
    user_id: 1,
    name,
    avatar_url: null,
    short_description: '尚未配置资料的角色',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    profile: withProfile
      ? {
          id: id * 10,
          character_id: id,
          personality_traits: '温柔',
          speaking_style: '自然',
          system_prompt: '你是桌宠',
          reply_strategy: {
            merge: { window_seconds: 10 },
            chunk_timing: {
              seconds_per_char: 0.3,
              min_delay_seconds: 0.2,
              max_delay_seconds: 4.0
            },
            live2d: {
              model_id: 'pixel-cat',
              proactive_frequency: { mode: 'medium', interval_minutes: 30, probability: 80 },
              proactive_screen_observation: { enabled: false }
            }
          },
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z'
        }
      : null
  }
}

function makeMessagesResponse(characterId: number, content: string): ConversationMessagesResponse {
  return {
    conversation: {
      id: characterId * 100,
      user_id: 1,
      character_id: characterId,
      channel: 'chat',
      last_message_content: content,
      last_message_at: '2026-12-20T10:00:00Z'
    },
    messages: [
      {
        id: characterId * 1000 + 1,
        conversation_id: characterId * 100,
        sender_type: 2,
        content,
        emotion: 'happy',
        created_at: '2026-12-20T10:00:00Z'
      }
    ],
    has_more: false,
    next_before_id: null
  }
}

async function mountChatPanel(activeCharacter: CharacterItem): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'dashboard', component: { template: '<div />' } }]
  })
  await router.push('/')
  await router.isReady()

  return mount(ChatPanel, {
    props: { activeCharacter, hasCharacters: true },
    global: {
      plugins: [router],
      stubs: { ChatHeader: true, ChatComposer: true, StateBlock: true }
    }
  })
}

describe('ChatPanel followChatWithPet resilience', () => {
  const sendCommandMock = vi.fn()
  const openPetMock = vi.fn()
  let warnSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    chatWorkspaceStore.reset()
    chatWorkspaceStore.setFollowChatWithPet(true)
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        live2dPet: { sendCommand: sendCommandMock, open: openPetMock },
        screenObservation: { reportChatActivity: vi.fn() }
      }
    })
  })

  afterEach(() => {
    warnSpy.mockRestore()
    chatWorkspaceStore.reset()
  })

  it('still loads chat history when followChatWithPet is enabled and active character has no profile', async () => {
    getConversationMessagesByCharacterMock.mockResolvedValue(
      makeMessagesResponse(11, '即使没有 Profile 也要加载的历史消息')
    )

    const wrapper = await mountChatPanel(makeCharacter(11, '无资料伙伴', false))
    await flushPromises()

    expect(sendCommandMock).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalled()
    expect(getConversationMessagesByCharacterMock).toHaveBeenCalledWith(11, {
      limit: 50,
      channel: 'chat'
    })
    expect(wrapper.text()).toContain('即使没有 Profile 也要加载的历史消息')

    // Switching to a character WITH a valid profile syncs the desktop pet and loads its history
    getConversationMessagesByCharacterMock.mockResolvedValue(
      makeMessagesResponse(12, '有 Profile 角色的聊天记录')
    )
    await wrapper.setProps({ activeCharacter: makeCharacter(12, '星见', true) })
    await flushPromises()

    expect(sendCommandMock).toHaveBeenCalledWith({
      type: 'select-character',
      characterId: 12,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    expect(getConversationMessagesByCharacterMock).toHaveBeenCalledWith(12, {
      limit: 50,
      channel: 'chat'
    })
    expect(wrapper.text()).toContain('有 Profile 角色的聊天记录')

    wrapper.unmount()
  })

  it('does not block history load if live2dPet.sendCommand throws', async () => {
    sendCommandMock.mockImplementation(() => {
      throw new Error('IPC_CHANNEL_UNAVAILABLE')
    })
    getConversationMessagesByCharacterMock.mockResolvedValue(
      makeMessagesResponse(21, 'IPC 异常后仍正常加载的历史消息')
    )

    const wrapper = await mountChatPanel(makeCharacter(21, '容错伙伴', true))
    await flushPromises()

    expect(sendCommandMock).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalled()
    expect(getConversationMessagesByCharacterMock).toHaveBeenCalledWith(21, {
      limit: 50,
      channel: 'chat'
    })
    expect(wrapper.text()).toContain('IPC 异常后仍正常加载的历史消息')

    wrapper.unmount()
  })

  it('Phase 2 OPT-SH-E4: renders toggleable SpotMe desensitized companion activity summary in live2d history tab', async () => {
    chatWorkspaceStore.setActiveHistoryChannel('live2d')
    getConversationMessagesByCharacterMock.mockResolvedValue(
      makeMessagesResponse(31, '哼，别熬太晚。')
    )

    const wrapper = await mountChatPanel(makeCharacter(31, '阿橘', true))
    await flushPromises()

    expect(getCompanionActivityMock).toHaveBeenCalledWith(31)
    expect(wrapper.find('.companion-activity-bar').exists()).toBe(true)
    expect(wrapper.text()).toContain('今日气泡 4 / 18')
    expect(wrapper.text()).toContain('亲密度 64%')

    // Collapsed by default -> clicking toggle expands desensitized activity rows
    expect(wrapper.find('.activity-list').exists()).toBe(false)
    await wrapper.find('.companion-activity-toggle').trigger('click')
    expect(wrapper.find('.activity-list').exists()).toBe(true)
    expect(wrapper.text()).toContain('微表情陪伴 · 深度专注写代码')

    // Expired sulking cool_down_until must NOT display stale "傲娇冷战中" pill
    getCompanionActivityMock.mockResolvedValueOnce({
      items: [],
      companion_bond: {
        pet_affinity: 0.2,
        play_count: 0,
        bounce_count: 0,
        mood_stance: 'sulking',
        cool_down_until: '2020-01-01T00:00:00Z'
      },
      daily_bubble_used: 1,
      daily_bubble_budget: 18
    })
    await wrapper.find('.companion-activity-toggle').trigger('click') // collapse
    await wrapper.find('.companion-activity-toggle').trigger('click') // expand & refresh
    await flushPromises()
    expect(wrapper.find('.activity-pill.is-sulking').exists()).toBe(false)

    wrapper.unmount()
  })
})
