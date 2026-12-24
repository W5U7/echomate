<template>
  <section class="chat-pane">
    <template v-if="activeCharacter">
      <ChatHeader
        v-model:active-history-channel="activeHistoryChannel"
        :active-character="activeCharacter"
        :current-mood="currentMood"
        :clearing-messages="clearingMessages"
        :is-pet-active-for-character="isPetActiveForCharacter"
        :live2d-unread-count="activeLive2DUnreadCount"
        @show-live2-d="showActiveCharacterLive2D"
        @command="handleHeaderCommand"
      />

      <StateBlock
        v-if="errorMessage"
        class="chat-state-strip"
        title="会话异常"
        :description="errorMessage"
        tone="danger"
        compact
      >
        <button v-if="loadFailed" type="button" class="strip-retry-btn" @click="retryHistoryLoad">
          重新加载
        </button>
      </StateBlock>

      <div class="chat-body-wrap">
        <section v-if="isLive2DHistory" class="companion-activity-bar" aria-label="桌宠陪伴摘要">
          <div class="companion-activity-head">
            <div class="companion-activity-pills">
              <strong class="companion-activity-title">静默陪伴摘要</strong>
              <span v-if="companionActivity" class="activity-pill">
                今日气泡 {{ companionActivity.daily_bubble_used }} /
                {{ companionActivity.daily_bubble_budget }}
              </span>
              <span v-if="companionActivity" class="activity-pill">
                亲密度 {{ Math.round(companionActivity.companion_bond.pet_affinity * 100) }}%
              </span>
              <span v-if="isCompanionSulking" class="activity-pill is-sulking"> 傲娇冷战中 </span>
            </div>
            <button
              type="button"
              class="companion-activity-toggle"
              :aria-expanded="showCompanionActivity"
              @click="toggleCompanionActivity"
            >
              {{ showCompanionActivity ? '收起摘要' : '查看静默记录' }}
            </button>
          </div>
          <div v-if="showCompanionActivity" class="companion-activity-body">
            <p
              v-if="loadingCompanionActivity && !companionActivity"
              class="companion-activity-empty"
            >
              正在读取陪伴摘要…
            </p>
            <ul
              v-else-if="companionActivity && companionActivity.items.length"
              class="activity-list"
            >
              <li
                v-for="item in companionActivity.items.slice(0, 8)"
                :key="`${item.observation_id}:${item.ts}`"
                class="activity-row"
              >
                <span class="activity-badge" :class="`action-${item.action}`">
                  {{ item.summary_label }}
                </span>
                <time class="activity-time">{{ formatActivityTime(item.ts) }}</time>
              </li>
            </ul>
            <p v-else class="companion-activity-empty">
              暂无近期静默观察记录（仅展示脱敏场景标签，不保存原始截图）。
            </p>
          </div>
        </section>

        <ChatMessageList
          ref="messageListRef"
          :messages="messages"
          :loading-messages="loadingMessages"
          :loading-older-messages="loadingOlderMessages"
          :has-more-messages="hasMoreMessages"
          :older-load-failed="olderLoadFailed"
          :is-thinking="isActiveCharacterThinking"
          :is-live2-d-history="isLive2DHistory"
          :current-user="currentUser"
          :active-character="activeCharacter"
          @scroll="handleChatScroll"
          @load-older="handleManualLoadOlder"
          @retry-message="composer.retryFailedMessage"
          @restore-message="composer.restoreFailedMessage"
          @dismiss-message="composer.dismissFailedMessage"
          @quote-message="handleQuoteMessage"
        />

        <Transition name="scroll-fab-fade">
          <button
            v-if="!isAtBottom && (newMessagesBelowCount > 0 || messages.length > 0)"
            type="button"
            class="scroll-latest-fab"
            @click="jumpToLatest"
          >
            <ArrowDown class="scroll-fab-icon" aria-hidden="true" />
            <span>{{
              newMessagesBelowCount > 0 ? `${newMessagesBelowCount} 条新消息` : '回到最新'
            }}</span>
          </button>
        </Transition>
      </div>

      <ChatComposer
        v-if="!isLive2DHistory"
        ref="composerRef"
        v-model="chatInput"
        :disabled="loadingMessages || clearingMessages"
        :pending="pendingRequests > 0"
        :quoted-message="quotedMessage"
        :proactive-anchor="activeProactiveAnchor"
        @clear-quote="composer.clearQuotedMessage"
        @clear-proactive-anchor="dismissProactiveAnchor"
        @send="sendMessage"
      />
      <footer v-else class="history-readonly">
        <span>桌宠记录由桌宠主动互动事件自动生成，仅供浏览。</span>
        <button type="button" class="back-chat-btn" @click="activeHistoryChannel = 'chat'">
          返回伙伴对话
        </button>
      </footer>
    </template>

    <div v-else class="chat-empty">
      <StateBlock
        class="empty-state"
        :title="hasCharacters === false ? '还没有伙伴' : '选择一个伙伴'"
        :description="
          hasCharacters === false
            ? '创建一个桌面伙伴，随时对话并在桌面陪伴你。'
            : '从左侧会话列表进入聊天。'
        "
      >
        <button
          v-if="hasCharacters === false"
          type="button"
          class="empty-cta-btn"
          @click="goCreateCharacter"
        >
          创建第一个伙伴
        </button>
      </StateBlock>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowDown } from '@element-plus/icons-vue'
import { confirmDialog, notify } from '@renderer/utils/uiFeedback'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { getLive2DCompanionActivityByCharacter } from '@renderer/services/companionBondService'
import { ensureCurrentUser } from '@renderer/services/authSessionState'
import { getCachedCurrentUser } from '@renderer/services/authSessionStateStore'
import {
  clearPendingProactiveAnchor,
  pendingProactiveAnchor
} from '@renderer/services/proactiveChatHandoffStore'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import StateBlock from '@renderer/components/StateBlock.vue'
import { resolveCharacterLive2DModelId } from '@renderer/services/characterService'
import { DEFAULT_LIVE2D_MODEL_ID } from '@shared/live2dModelContract'
import type {
  ConversationChannel,
  ConversationSummary,
  ReplyEmotion
} from '@renderer/types/conversationContract'
import type { ChatReplyDoneEventData } from '@renderer/types/chatStreamContract'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import type { CharacterItem } from '@renderer/types/characterServiceType'
import type { Live2DCompanionActivityResponse } from '@renderer/types/screenObservationContract'
import { getErrorMessage } from '@renderer/utils'
import type { Live2DPetCharacterContext } from '@shared/electronIpcContract'

import ChatComposer from './chat/components/ChatComposer.vue'
import ChatHeader from './chat/components/ChatHeader.vue'
import ChatMessageList from './chat/components/ChatMessageList.vue'
import { useChatComposer } from './chat/composables/useChatComposer'
import { useChatStreamDelivery } from './chat/composables/useChatStreamDelivery'
import { useChatViewport } from './chat/composables/useChatViewport'
import { useConversationHistory } from './chat/composables/useConversationHistory'
import {
  AssistantStreamAssembler,
  type PendingAssistantDisplay
} from './chat/stream/assistantStreamAssembler'
import {
  appendMessageOrdered,
  buildChatQuoteDraft,
  promoteStreamingMessages,
  resolveCurrentMood,
  resolveLatestAssistantEmotion,
  type ChatMessageItem
} from './chat/presentation'

interface Props {
  activeCharacter: CharacterItem | null
  hasCharacters?: boolean | null
}

interface ChatMessageListExpose {
  getScrollElement: () => HTMLElement | null
}

interface ChatComposerExpose {
  focus: () => void
}

const props = withDefaults(defineProps<Props>(), {
  hasCharacters: null
})

const emit = defineEmits<{
  conversationUpdated: [conversation: ConversationSummary]
}>()

const router = useRouter()
const errorMessage = ref('')
const messageListRef = ref<ChatMessageListExpose | null>(null)
const composerRef = ref<ChatComposerExpose | null>(null)
const chatBodyRef = computed(() => messageListRef.value?.getScrollElement() ?? null)
const activeHistoryChannel = ref<ConversationChannel>(chatWorkspaceStore.state.activeHistoryChannel)
const currentUser = computed<UserMeResponse | null>(() => getCachedCurrentUser())
const newMessagesBelowCount = ref(0)
const showCompanionActivity = ref(false)
const loadingCompanionActivity = ref(false)
const companionActivity = ref<Live2DCompanionActivityResponse | null>(null)
let companionActivityLoadEpoch = 0
const chatViewport = useChatViewport(chatBodyRef)
const { isAtBottom, scrollToBottom } = chatViewport

const history = useConversationHistory({
  getActiveChannel: () => activeHistoryChannel.value,
  getScrollElement: () => chatBodyRef.value,
  onConversationUpdated: (conversation) => emit('conversationUpdated', conversation),
  setError: (message) => {
    errorMessage.value = message
  },
  scrollToBottom,
  restoreAfterPrepend: chatViewport.restoreAfterPrepend
})
const {
  messages,
  activeConversation,
  loadingMessages,
  loadingOlderMessages,
  clearingMessages,
  hasMoreMessages,
  loadFailed,
  olderLoadFailed
} = history
let nextTemporaryMessageId = -1
const allocateTemporaryMessageId = (): number => nextTemporaryMessageId--

const activeProactiveAnchor = computed(() => {
  const anchor = pendingProactiveAnchor.value
  if (!anchor || props.activeCharacter?.id !== anchor.characterId) return null
  return anchor
})

function dismissProactiveAnchor(): void {
  clearPendingProactiveAnchor()
}

const composer = useChatComposer({
  messages,
  activeConversation,
  getActiveChannel: () => activeHistoryChannel.value,
  getCharacterId: () => props.activeCharacter?.id ?? null,
  isBlocked: () => loadingMessages.value || clearingMessages.value,
  onConversationUpdated: (conversation) => emit('conversationUpdated', conversation),
  onMessageQueued: (characterId) => {
    chatWorkspaceStore.markCharacterThinking(characterId, true)
  },
  onConnectionError: (message) => notify.error(message),
  setError: (message) => {
    errorMessage.value = message
  },
  scrollToBottom: async () => {
    newMessagesBelowCount.value = 0
    await scrollToBottom()
  },
  allocateTemporaryMessageId,
  getProactiveAnchor: () => activeProactiveAnchor.value,
  clearProactiveAnchor: dismissProactiveAnchor,
  draftStorage: {
    get: (characterId) => chatWorkspaceStore.getDraft(characterId),
    set: (characterId, value) => chatWorkspaceStore.setDraft(characterId, value)
  }
})
const { chatInput, quotedMessage, pendingRequests } = composer
const sendMessage = composer.sendMessage

const currentMood = computed(() => resolveCurrentMood(messages.value))

const isLive2DHistory = computed(() => activeHistoryChannel.value === 'live2d')
const isCompanionSulking = computed(() => {
  const bond = companionActivity.value?.companion_bond
  if (!bond || bond.mood_stance !== 'sulking') return false
  if (!bond.cool_down_until) return false
  const parsed = Date.parse(bond.cool_down_until)
  return Number.isFinite(parsed) && parsed > Date.now()
})

async function loadCompanionActivity(characterId: number): Promise<void> {
  const epoch = ++companionActivityLoadEpoch
  loadingCompanionActivity.value = true
  try {
    const result = await getLive2DCompanionActivityByCharacter(characterId)
    if (epoch !== companionActivityLoadEpoch || props.activeCharacter?.id !== characterId) return
    companionActivity.value = result
  } catch {
    if (epoch === companionActivityLoadEpoch) {
      companionActivity.value = null
    }
  } finally {
    if (epoch === companionActivityLoadEpoch) {
      loadingCompanionActivity.value = false
    }
  }
}

function toggleCompanionActivity(): void {
  showCompanionActivity.value = !showCompanionActivity.value
  if (showCompanionActivity.value && props.activeCharacter?.id && !loadingCompanionActivity.value) {
    void loadCompanionActivity(props.activeCharacter.id)
  }
}

function formatActivityTime(ts: string): string {
  const parsed = new Date(ts)
  if (Number.isNaN(parsed.getTime())) return ''
  const hh = String(parsed.getHours()).padStart(2, '0')
  const mm = String(parsed.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

const isActiveCharacterThinking = computed(() =>
  chatWorkspaceStore.isCharacterThinking(props.activeCharacter?.id ?? null)
)

const activeLive2DUnreadCount = computed(() => {
  const id = props.activeCharacter?.id
  return id ? chatWorkspaceStore.getLive2DUnreadCount(id) : 0
})

const isPetActiveForCharacter = computed(() => {
  const id = props.activeCharacter?.id
  if (!id) return false
  const petState = chatWorkspaceStore.state.petState
  return petState.visible && petState.context.characterId === id
})

async function loadCurrentUser(): Promise<void> {
  if (currentUser.value) return
  try {
    await ensureCurrentUser()
  } catch (error) {
    console.error('failed to load current user for chat panel', error)
  }
}

let assistantChunkOrderSequence = 0
let hasSeenStreamConnection = false
let pendingChunkAutoScroll = true

function appendStreamingAssistantChunk(item: PendingAssistantDisplay): number {
  pendingChunkAutoScroll = chatViewport.isNearBottom()
  assistantChunkOrderSequence += 1
  const tempAssistantMessage: ChatMessageItem = {
    id: allocateTemporaryMessageId(),
    conversation_id: item.conversationId,
    sender_type: 2,
    content: item.content,
    emotion: item.emotion,
    created_at: item.createdAt,
    isTemporary: true,
    clientOrder: assistantChunkOrderSequence,
    streamDisplayKey: item.displayKey
  }
  messages.value = appendMessageOrdered(messages.value, tempAssistantMessage)
  return tempAssistantMessage.id
}

async function afterStreamingAssistantChunk(): Promise<void> {
  if (pendingChunkAutoScroll) {
    await chatViewport.scrollToBottom({ settle: false })
  } else {
    newMessagesBelowCount.value += 1
    chatViewport.syncBottomState()
  }
}

function finalizeReplyDone(
  payload: ChatReplyDoneEventData,
  temporaryMessageIds: readonly number[]
): void {
  const wasNearBottom = chatViewport.isNearBottom()
  const assistantMessages = payload.assistant_messages
  if (temporaryMessageIds.length || assistantMessages.length) {
    messages.value = promoteStreamingMessages(
      messages.value,
      temporaryMessageIds,
      assistantMessages
    )
  }
  const lastAssistant = assistantMessages.length
    ? assistantMessages[assistantMessages.length - 1]
    : undefined
  if (
    lastAssistant &&
    activeConversation.value &&
    activeConversation.value.id === payload.conversation_id
  ) {
    activeConversation.value = {
      ...activeConversation.value,
      last_message_content: lastAssistant.content,
      last_message_at: lastAssistant.created_at
    }
  }
  if (wasNearBottom) {
    void scrollToBottom()
  } else if (temporaryMessageIds.length === 0 && assistantMessages.length > 0) {
    newMessagesBelowCount.value += assistantMessages.length
    chatViewport.syncBottomState()
  }
}

const assistantStreamAssembler = new AssistantStreamAssembler({
  appendChunk: appendStreamingAssistantChunk,
  afterChunk: afterStreamingAssistantChunk,
  finalize: finalizeReplyDone
})

function clearAssistantStreamDisplays(): void {
  assistantStreamAssembler.clear()
  chatViewport.invalidate()
}

function handleChatScroll(): void {
  if (chatViewport.syncBottomState()) {
    newMessagesBelowCount.value = 0
  }
  if (!chatViewport.isNearTop()) return
  const character = props.activeCharacter
  if (!character) return
  void history.loadOlder(character.id)
}

function handleManualLoadOlder(): void {
  const character = props.activeCharacter
  if (!character) return
  void history.loadOlder(character.id, { manual: true })
}

function retryHistoryLoad(): void {
  const character = props.activeCharacter
  if (!character || loadingMessages.value) return
  void history.load(character.id)
}

function jumpToLatest(): void {
  newMessagesBelowCount.value = 0
  void scrollToBottom()
}

function handleQuoteMessage(message: ChatMessageItem): void {
  const senderLabel =
    message.sender_type === 1
      ? currentUser.value?.nickname || currentUser.value?.account || '我'
      : props.activeCharacter?.name || '伙伴'
  const draft = buildChatQuoteDraft(message, senderLabel)
  if (!draft) return
  composer.setQuotedMessage(draft)
  composerRef.value?.focus()
}

function goCreateCharacter(): void {
  void router.push({ name: 'character-create' })
}

function openCharacterProfile(tab: 'detail' | 'memory' | 'lorebook'): void {
  const character = props.activeCharacter
  if (!character) return
  void router.push({
    name: 'character-profile-create',
    params: { characterId: String(character.id) },
    query: { tab, from: 'dashboard' }
  })
}

async function handleHeaderCommand(
  command: 'clearMessages' | 'openProfileDetail' | 'openProfileMemory' | 'openProfileLorebook'
): Promise<void> {
  if (command === 'clearMessages') {
    await clearMessages()
    return
  }
  if (command === 'openProfileDetail') {
    openCharacterProfile('detail')
    return
  }
  if (command === 'openProfileMemory') {
    openCharacterProfile('memory')
    return
  }
  if (command === 'openProfileLorebook') {
    openCharacterProfile('lorebook')
  }
}

async function showActiveCharacterLive2D(): Promise<void> {
  const character = props.activeCharacter
  if (!character) return

  errorMessage.value = ''
  chatStreamManager.connect()

  try {
    await openLive2DForCharacter(character)
  } catch (error) {
    const message = getErrorMessage(error, '打开桌面伙伴失败')
    errorMessage.value = message
    notify.error(message)
  }
}

async function openLive2DForCharacter(character: CharacterItem): Promise<void> {
  await window.api.live2dPet.open(
    buildLive2DPetCharacterContext(
      character,
      resolveLatestAssistantEmotion(messages.value) ?? 'calm'
    )
  )
}

function buildLive2DPetCharacterContext(
  character: CharacterItem | null,
  emotion: ReplyEmotion = 'calm'
): Live2DPetCharacterContext {
  return {
    characterId: character?.id ?? null,
    modelId: character ? resolveCharacterLive2DModelId(character) : DEFAULT_LIVE2D_MODEL_ID,
    emotion
  }
}

function selectLive2DPetCharacter(
  character: CharacterItem | null,
  emotion: ReplyEmotion = 'calm'
): void {
  try {
    window.api.live2dPet.sendCommand({
      type: 'select-character',
      ...buildLive2DPetCharacterContext(character, emotion)
    })
  } catch (error) {
    console.warn('[ChatPanel] skipped syncing desktop pet character', error)
  }
}

async function clearMessages(): Promise<void> {
  const character = props.activeCharacter
  if (!character || clearingMessages.value) return

  const channelLabel = activeHistoryChannel.value === 'live2d' ? '桌宠记录' : '对话记录'

  try {
    await confirmDialog(
      `确定要清空与「${character.name}」的全部${channelLabel}吗？`,
      `清空${channelLabel}`,
      {
        confirmButtonText: '清空',
        cancelButtonText: '取消',
        type: 'warning',
        confirmTone: 'danger'
      }
    )
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') {
      console.error('failed to confirm message clearing', error)
    }
    return
  }

  try {
    const response = await history.clear(character.id)
    if (!response) return
    clearPendingProactiveAnchor()
    composer.clearQuotedMessage()
    clearAssistantStreamDisplays()
    newMessagesBelowCount.value = 0
    notify.success(`${channelLabel}已清空`)
    await scrollToBottom()
  } catch (error) {
    const message = getErrorMessage(error, `清空${channelLabel}失败`)
    errorMessage.value = message
    notify.error(message)
  }
}

watch(activeHistoryChannel, (channel) => {
  chatWorkspaceStore.setActiveHistoryChannel(channel)
})

watch(
  () => chatWorkspaceStore.state.activeHistoryChannel,
  (channel) => {
    if (activeHistoryChannel.value !== channel) {
      activeHistoryChannel.value = channel
    }
  }
)

watch(isActiveCharacterThinking, (thinking) => {
  if (thinking && !isLive2DHistory.value && chatViewport.isNearBottom()) {
    void scrollToBottom()
  }
})

watch(
  () => [props.activeCharacter?.id ?? null, activeHistoryChannel.value] as const,
  async ([characterId, historyChannel], previousValue) => {
    const previousCharacterId = previousValue?.[0] ?? null
    composer.reset()
    errorMessage.value = ''
    newMessagesBelowCount.value = 0
    history.reset()
    clearAssistantStreamDisplays()
    const activeCharacter = props.activeCharacter
    if (characterId !== previousCharacterId) {
      if (
        pendingProactiveAnchor.value &&
        pendingProactiveAnchor.value.characterId !== (activeCharacter?.id ?? null)
      ) {
        clearPendingProactiveAnchor()
      }
      if (chatWorkspaceStore.state.followChatWithPet) {
        if (activeCharacter) {
          selectLive2DPetCharacter(activeCharacter)
        } else {
          selectLive2DPetCharacter(null)
        }
      }
    }
    if (!characterId) {
      companionActivity.value = null
      return
    }
    if (characterId !== previousCharacterId) {
      companionActivity.value = null
    }
    if (historyChannel === 'live2d') {
      void loadCompanionActivity(characterId)
    } else {
      companionActivity.value = null
    }
    await history.load(characterId)
    const currentCharacter = props.activeCharacter
    if (currentCharacter?.id !== characterId || activeHistoryChannel.value !== historyChannel)
      return
  },
  { immediate: true }
)

watch(
  pendingProactiveAnchor,
  (anchor) => {
    if (!anchor) return
    if (activeHistoryChannel.value !== 'chat') {
      activeHistoryChannel.value = 'chat'
    }
  },
  { immediate: true }
)

const unsubscribeStream = useChatStreamDelivery({
  getActiveCharacterId: () => props.activeCharacter?.id ?? null,
  getActiveConversationId: () => activeConversation.value?.id ?? null,
  getActiveHistoryChannel: () => activeHistoryChannel.value,
  onConnected: () => {
    const isReconnect = hasSeenStreamConnection
    hasSeenStreamConnection = true
    const characterId = props.activeCharacter?.id
    if (isReconnect && characterId) {
      void history.reconcile(characterId)
    }
  },
  onProcessing: (payload) => {
    if (!isLive2DHistory.value) {
      chatWorkspaceStore.markCharacterThinking(payload.character_id, true)
    }
  },
  onReplyChunk: (payload) => {
    // 全局 SSE 流包含当前用户所有角色事件，这里只消费当前面板角色的分片。
    chatWorkspaceStore.markCharacterThinking(payload.character_id, false)
    assistantStreamAssembler.enqueueChunk(payload)
  },
  onReplyDone: (payload) => {
    // 最终完成事件负责把流式分片落成正式消息。左侧预览由好友列表自己订阅 reply_done。
    if (!payload.display_target || payload.display_target === 'chat') {
      window.api?.screenObservation?.reportChatActivity?.(Date.now())
    }
    chatWorkspaceStore.markCharacterThinking(payload.character_id, false)
    assistantStreamAssembler.enqueueDone(payload)
  },
  onError: (payload) => {
    if (payload.character_id) {
      chatWorkspaceStore.markCharacterThinking(payload.character_id, false)
    }
    if (payload.request_id) {
      const orphanedTempIds = assistantStreamAssembler.discardRequest(payload.request_id)
      if (orphanedTempIds.length) {
        const orphanedSet = new Set(orphanedTempIds)
        messages.value = messages.value.filter((item) => !orphanedSet.has(item.id))
      }
    }
    errorMessage.value = payload.message
    notify.error(payload.message)
  }
})

onMounted(() => {
  void loadCurrentUser()
})

onBeforeUnmount(() => {
  unsubscribeStream()
  composer.dispose()
  history.dispose()
  assistantStreamAssembler.dispose()
  chatViewport.invalidate()
})
</script>

<style scoped>
.chat-pane {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.chat-body-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.companion-activity-bar {
  flex-shrink: 0;
  border-bottom: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel-soft) 72%, var(--em-panel));
  padding: 9px 16px;
  display: grid;
  gap: 8px;
}

.companion-activity-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.companion-activity-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.companion-activity-title {
  font-size: var(--em-font-xs);
  color: var(--em-text);
}

.activity-pill {
  padding: 2px 8px;
  border-radius: var(--em-radius-pill);
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  color: var(--em-text-soft);
  font-size: 11px;
  font-weight: 600;
}

.activity-pill.is-sulking {
  border-color: var(--em-warning-border);
  background: var(--em-warning-soft);
  color: var(--em-warning);
}

.companion-activity-toggle {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-accent-strong);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.companion-activity-toggle:hover {
  background: var(--em-accent-soft);
}

.companion-activity-body {
  display: grid;
  gap: 6px;
}

.companion-activity-empty {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
}

.activity-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 5px;
  max-height: 150px;
  overflow-y: auto;
}

.activity-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.activity-badge {
  padding: 2px 8px;
  border-radius: var(--em-radius-pill);
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  color: var(--em-text-soft);
  font-size: 11px;
  font-weight: 600;
}

.activity-badge.action-react_only {
  border-color: color-mix(in srgb, var(--em-accent) 32%, var(--em-border));
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.activity-time {
  color: var(--em-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.scroll-latest-fab {
  position: absolute;
  right: 20px;
  bottom: 14px;
  z-index: 12;
  height: 34px;
  padding: 0 14px;
  border: 1px solid color-mix(in srgb, var(--em-accent) 34%, transparent);
  border-radius: var(--em-radius-pill);
  background: color-mix(in srgb, var(--em-panel) 92%, transparent);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  color: var(--em-accent-strong);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font: inherit;
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  box-shadow: var(--em-shadow-card);
  transition:
    transform var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.scroll-fab-icon {
  width: 13px;
  height: 13px;
}

.scroll-latest-fab:hover {
  background: var(--em-accent);
  color: #ffffff;
  border-color: var(--em-accent);
  transform: translateY(-1px);
}

.scroll-latest-fab:active {
  transform: translateY(0) scale(0.96);
}

.scroll-fab-fade-enter-active,
.scroll-fab-fade-leave-active {
  transition:
    opacity var(--em-duration-fast) ease,
    transform var(--em-duration-fast) var(--em-ease-out);
}

.scroll-fab-fade-enter-from,
.scroll-fab-fade-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

.history-readonly {
  flex-shrink: 0;
  border-top: 1px solid var(--em-border);
  padding: 11px 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--em-muted);
  font-size: var(--em-font-sm);
  background: var(--em-panel);
}

.back-chat-btn {
  flex: 0 0 auto;
  height: var(--em-control-h-sm);
  padding: 0 12px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
  color: var(--em-accent-strong);
  font: inherit;
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.back-chat-btn:hover {
  border-color: color-mix(in srgb, var(--em-accent) 36%, transparent);
  background: var(--em-accent-soft);
}

.back-chat-btn:active {
  transform: scale(0.97);
}

.chat-pane .chat-state-strip {
  width: auto;
  flex-shrink: 0;
  margin: var(--em-space-3) var(--em-space-3) 0;
}

.strip-retry-btn {
  margin-top: 6px;
  width: max-content;
  height: var(--em-control-h-sm);
  padding: 0 12px;
  border: 1px solid var(--em-danger-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-danger);
  font: inherit;
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.strip-retry-btn:hover {
  background: var(--em-danger);
  color: #ffffff;
  border-color: var(--em-danger);
}

.chat-empty {
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--em-muted);
  font-size: var(--em-font-base);
  background: var(--em-panel-soft);
  padding: 18px;
  box-sizing: border-box;
}

.chat-empty .empty-state {
  width: min(360px, 100%);
}

.empty-cta-btn {
  margin-top: 8px;
  width: max-content;
  height: var(--em-control-h-md);
  padding: 0 14px;
  border: 0;
  border-radius: var(--em-radius-sm);
  background: var(--em-accent);
  color: #ffffff;
  font: inherit;
  font-size: var(--em-font-sm);
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.empty-cta-btn:hover {
  background: var(--em-accent-hover);
  box-shadow: 0 6px 16px rgba(82, 119, 255, 0.24);
}

@media (prefers-reduced-motion: reduce) {
  .scroll-fab-fade-enter-active,
  .scroll-fab-fade-leave-active {
    transition: none;
  }

  .scroll-latest-fab:hover,
  .scroll-latest-fab:active,
  .back-chat-btn:active {
    transform: none;
  }
}
</style>
