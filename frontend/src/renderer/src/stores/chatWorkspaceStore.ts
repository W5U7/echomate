import { computed, reactive, readonly } from 'vue'

import type { ChatStreamEvent } from '@renderer/types/chatStreamContract'
import type { ConversationChannel } from '@renderer/types/conversationContract'
import type { Live2DPetSyncSnapshot } from '@shared/electronIpcContract'
import {
  DEFAULT_LIVE2D_MODEL_ID,
  DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER
} from '@shared/live2dModelContract'
import {
  DEFAULT_PET_RENDERER_PREFERENCES,
  normalizePetRendererPreferences
} from '@shared/petRendererContract'

const STORAGE_KEY_FOLLOW_CHAT = 'echomate.pref.followChatWithPet'
const STORAGE_KEY_DEV_MODE = 'echomate.pref.developerModeEnabled'
const STORAGE_KEY_THEME_MODE = 'echomate.pref.themeMode'
export const DEFAULT_THINKING_WATCHDOG_MS = 45_000

export type AppThemeMode = 'light' | 'dark' | 'system'

export interface ChatWorkspaceState {
  activeCharacterId: number | null
  activeHistoryChannel: ConversationChannel
  isDashboardRouteActive: boolean
  draftsByCharacter: Record<number, string>
  unreadByCharacter: Record<number, number>
  live2dUnreadByCharacter: Record<number, number>
  thinkingByCharacter: Record<number, boolean>
  followChatWithPet: boolean
  developerModeEnabled: boolean
  themeMode: AppThemeMode
  petState: Live2DPetSyncSnapshot
}

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (raw === 'true') return true
    if (raw === 'false') return false
    return fallback
  } catch {
    return fallback
  }
}

function writeStoredBoolean(key: string, value: boolean): void {
  try {
    globalThis.localStorage?.setItem(key, value ? 'true' : 'false')
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

function readStoredThemeMode(fallback: AppThemeMode): AppThemeMode {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY_THEME_MODE)
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
    return fallback
  } catch {
    return fallback
  }
}

function writeStoredThemeMode(mode: AppThemeMode): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY_THEME_MODE, mode)
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

export function resolveEffectiveTheme(mode: AppThemeMode): 'light' | 'dark' {
  if (mode === 'dark') return 'dark'
  if (mode === 'light') return 'light'
  try {
    return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function applyThemeToDocument(mode: AppThemeMode): 'light' | 'dark' {
  const effective = resolveEffectiveTheme(mode)
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = effective
    document.documentElement.style.colorScheme = effective
  }
  return effective
}

function createDefaultPetSnapshot(): Live2DPetSyncSnapshot {
  return {
    visible: false,
    alwaysOnTop: true,
    gravityEnabled: false,
    scaleMultiplier: DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER,
    context: {
      characterId: null,
      modelId: DEFAULT_LIVE2D_MODEL_ID,
      emotion: 'calm'
    },
    rendererPreferences: { ...DEFAULT_PET_RENDERER_PREFERENCES },
    screenObservationPaused: false
  }
}

export interface ChatWorkspaceStore {
  state: Readonly<ChatWorkspaceState>
  totalUnreadCount: Readonly<{ value: number }>
  setActiveCharacterId: (characterId: number | null) => void
  setActiveHistoryChannel: (channel: ConversationChannel) => void
  setDashboardRouteActive: (active: boolean) => void
  getDraft: (characterId: number | null) => string
  setDraft: (characterId: number | null, text: string) => void
  getUnreadCount: (characterId: number) => number
  getLive2DUnreadCount: (characterId: number) => number
  clearUnread: (characterId: number, channel?: ConversationChannel) => void
  markCharacterThinking: (characterId: number, thinking: boolean, timeoutMs?: number) => void
  isCharacterThinking: (characterId: number | null) => boolean
  handleStreamEvent: (event: ChatStreamEvent) => void
  setFollowChatWithPet: (enabled: boolean) => void
  setDeveloperModeEnabled: (enabled: boolean) => void
  setThemeMode: (mode: AppThemeMode) => void
  toggleLightDarkTheme: () => 'light' | 'dark'
  syncPetState: (snapshot: Live2DPetSyncSnapshot) => void
  setScreenObservationPausedLocal: (paused: boolean) => void
  removeCharacterState: (characterId: number) => void
  reset: () => void
}

export function createChatWorkspaceStore(options?: {
  defaultDeveloperMode?: boolean
  defaultFollowChatWithPet?: boolean
}): ChatWorkspaceStore {
  const defaultDevMode = options?.defaultDeveloperMode ?? Boolean(import.meta.env?.DEV)
  const defaultFollowChat = options?.defaultFollowChatWithPet ?? false

  const mutableState = reactive<ChatWorkspaceState>({
    activeCharacterId: null,
    activeHistoryChannel: 'chat',
    isDashboardRouteActive: false,
    draftsByCharacter: {},
    unreadByCharacter: {},
    live2dUnreadByCharacter: {},
    thinkingByCharacter: {},
    followChatWithPet: readStoredBoolean(STORAGE_KEY_FOLLOW_CHAT, defaultFollowChat),
    developerModeEnabled: readStoredBoolean(STORAGE_KEY_DEV_MODE, defaultDevMode),
    themeMode: readStoredThemeMode('light'),
    petState: createDefaultPetSnapshot()
  })

  const thinkingTimers = new Map<number, ReturnType<typeof setTimeout>>()

  const totalUnreadCount = computed(() =>
    Object.values(mutableState.unreadByCharacter).reduce((sum, count) => sum + count, 0)
  )

  function clearThinkingTimer(characterId: number): void {
    const timer = thinkingTimers.get(characterId)
    if (timer !== undefined) {
      clearTimeout(timer)
      thinkingTimers.delete(characterId)
    }
  }

  function clearAllThinkingTimers(): void {
    for (const timer of thinkingTimers.values()) {
      clearTimeout(timer)
    }
    thinkingTimers.clear()
  }

  function clearUnread(characterId: number, channel?: ConversationChannel): void {
    if (!channel || channel === 'chat') {
      delete mutableState.unreadByCharacter[characterId]
    }
    if (!channel || channel === 'live2d') {
      delete mutableState.live2dUnreadByCharacter[characterId]
    }
  }

  function clearActiveVisibleUnread(): void {
    if (!mutableState.isDashboardRouteActive || mutableState.activeCharacterId === null) return
    clearUnread(mutableState.activeCharacterId, mutableState.activeHistoryChannel)
  }

  function setActiveCharacterId(characterId: number | null): void {
    mutableState.activeCharacterId = characterId
    clearActiveVisibleUnread()
  }

  function setActiveHistoryChannel(channel: ConversationChannel): void {
    mutableState.activeHistoryChannel = channel
    clearActiveVisibleUnread()
  }

  function setDashboardRouteActive(active: boolean): void {
    mutableState.isDashboardRouteActive = active
    if (active) {
      clearActiveVisibleUnread()
    }
  }

  function getDraft(characterId: number | null): string {
    if (characterId === null) return ''
    return mutableState.draftsByCharacter[characterId] ?? ''
  }

  function setDraft(characterId: number | null, text: string): void {
    if (characterId === null) return
    if (text.length === 0) {
      delete mutableState.draftsByCharacter[characterId]
      return
    }
    mutableState.draftsByCharacter[characterId] = text
  }

  function getUnreadCount(characterId: number): number {
    return mutableState.unreadByCharacter[characterId] ?? 0
  }

  function getLive2DUnreadCount(characterId: number): number {
    return mutableState.live2dUnreadByCharacter[characterId] ?? 0
  }

  function markCharacterThinking(
    characterId: number,
    thinking: boolean,
    timeoutMs = DEFAULT_THINKING_WATCHDOG_MS
  ): void {
    clearThinkingTimer(characterId)
    if (!thinking) {
      delete mutableState.thinkingByCharacter[characterId]
      return
    }

    mutableState.thinkingByCharacter[characterId] = true
    const timer = setTimeout(() => {
      thinkingTimers.delete(characterId)
      delete mutableState.thinkingByCharacter[characterId]
    }, timeoutMs)
    thinkingTimers.set(characterId, timer)
  }

  function isCharacterThinking(characterId: number | null): boolean {
    if (characterId === null) return false
    return Boolean(mutableState.thinkingByCharacter[characterId])
  }

  function isViewingCharacterChannel(characterId: number, channel: ConversationChannel): boolean {
    return (
      mutableState.isDashboardRouteActive &&
      mutableState.activeCharacterId === characterId &&
      mutableState.activeHistoryChannel === channel
    )
  }

  function handleStreamEvent(event: ChatStreamEvent): void {
    if (event.event === 'connected' || event.event === 'heartbeat') return

    if (event.event === 'processing') {
      const target = event.data.display_target
      if (!target || target === 'chat') {
        markCharacterThinking(event.data.character_id, true)
      }
      return
    }

    if (event.event === 'reply_chunk') {
      const target = event.data.display_target
      if (!target || target === 'chat') {
        markCharacterThinking(event.data.character_id, false)
      }
      return
    }

    if (event.event === 'reply_done') {
      const target: ConversationChannel = event.data.display_target === 'live2d' ? 'live2d' : 'chat'
      const characterId = event.data.character_id
      if (target === 'chat') {
        markCharacterThinking(characterId, false)
      }
      if (!event.data.assistant_messages.length) return
      if (!isViewingCharacterChannel(characterId, target)) {
        if (target === 'chat') {
          mutableState.unreadByCharacter[characterId] =
            (mutableState.unreadByCharacter[characterId] ?? 0) +
            event.data.assistant_messages.length
        } else {
          mutableState.live2dUnreadByCharacter[characterId] =
            (mutableState.live2dUnreadByCharacter[characterId] ?? 0) +
            event.data.assistant_messages.length
        }
      }
      return
    }

    if (event.event === 'error' && event.data.character_id) {
      const target = event.data.display_target
      if (!target || target === 'chat') {
        markCharacterThinking(event.data.character_id, false)
      }
    }
  }

  function setFollowChatWithPet(enabled: boolean): void {
    mutableState.followChatWithPet = enabled
    writeStoredBoolean(STORAGE_KEY_FOLLOW_CHAT, enabled)
  }

  function setDeveloperModeEnabled(enabled: boolean): void {
    mutableState.developerModeEnabled = enabled
    writeStoredBoolean(STORAGE_KEY_DEV_MODE, enabled)
  }

  function setThemeMode(mode: AppThemeMode): void {
    mutableState.themeMode = mode
    writeStoredThemeMode(mode)
    applyThemeToDocument(mode)
  }

  function toggleLightDarkTheme(): 'light' | 'dark' {
    const next: 'light' | 'dark' =
      resolveEffectiveTheme(mutableState.themeMode) === 'dark' ? 'light' : 'dark'
    setThemeMode(next)
    return next
  }

  function syncPetState(snapshot: Live2DPetSyncSnapshot): void {
    mutableState.petState = {
      visible: snapshot.visible,
      alwaysOnTop: snapshot.alwaysOnTop,
      gravityEnabled: snapshot.gravityEnabled,
      scaleMultiplier: snapshot.scaleMultiplier,
      context: { ...snapshot.context },
      rendererPreferences: normalizePetRendererPreferences(snapshot.rendererPreferences),
      screenObservationPaused: snapshot.screenObservationPaused
    }
  }

  function setScreenObservationPausedLocal(paused: boolean): void {
    mutableState.petState = {
      ...mutableState.petState,
      screenObservationPaused: paused
    }
  }

  function removeCharacterState(characterId: number): void {
    clearThinkingTimer(characterId)
    delete mutableState.draftsByCharacter[characterId]
    delete mutableState.unreadByCharacter[characterId]
    delete mutableState.live2dUnreadByCharacter[characterId]
    delete mutableState.thinkingByCharacter[characterId]
    if (mutableState.activeCharacterId === characterId) {
      mutableState.activeCharacterId = null
    }
  }

  function reset(): void {
    clearAllThinkingTimers()
    mutableState.activeCharacterId = null
    mutableState.activeHistoryChannel = 'chat'
    mutableState.draftsByCharacter = {}
    mutableState.unreadByCharacter = {}
    mutableState.live2dUnreadByCharacter = {}
    mutableState.thinkingByCharacter = {}
    mutableState.petState = createDefaultPetSnapshot()
  }

  return {
    state: readonly(mutableState) as Readonly<ChatWorkspaceState>,
    totalUnreadCount,
    setActiveCharacterId,
    setActiveHistoryChannel,
    setDashboardRouteActive,
    getDraft,
    setDraft,
    getUnreadCount,
    getLive2DUnreadCount,
    clearUnread,
    markCharacterThinking,
    isCharacterThinking,
    handleStreamEvent,
    setFollowChatWithPet,
    setDeveloperModeEnabled,
    setThemeMode,
    toggleLightDarkTheme,
    syncPetState,
    setScreenObservationPausedLocal,
    removeCharacterState,
    reset
  }
}

export const chatWorkspaceStore = createChatWorkspaceStore()

export function resetChatWorkspaceStore(): void {
  chatWorkspaceStore.reset()
}
