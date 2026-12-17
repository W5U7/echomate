<template>
  <section class="chat-pane">
    <template v-if="activeCharacter">
      <ChatHeader
        v-model:active-history-channel="activeHistoryChannel"
        :active-character="activeCharacter"
        :current-mood="currentMood"
        :clearing-messages="clearingMessages"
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
      />

      <ChatMessageList
        ref="messageListRef"
        :messages="messages"
        :loading-messages="loadingMessages"
        :loading-older-messages="loadingOlderMessages"
        :is-live2-d-history="isLive2DHistory"
        :current-user="currentUser"
        :active-character="activeCharacter"
        @scroll="handleChatScroll"
        @retry-message="composer.retryFailedMessage"
        @restore-message="composer.restoreFailedMessage"
        @dismiss-message="composer.dismissFailedMessage"
      />

      <ChatComposer
        v-if="!isLive2DHistory"
        v-model="chatInput"
        :disabled="loadingMessages || clearingMessages"
        :pending="pendingRequests > 0"
        @send="sendMessage"
      />
      <footer v-else class="history-readonly">桌宠记录由桌宠主动互动事件生成。</footer>
    </template>

    <div v-else class="chat-empty">
      <StateBlock class="empty-state" title="选择一个伙伴" description="从左侧会话列表进入聊天。" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { ensureCurrentUser } from '@renderer/services/authSessionState'
import { getCachedCurrentUser } from '@renderer/services/authSessionStateStore'
import StateBlock from '@renderer/components/StateBlock.vue'
import {
  DEFAULT_LIVE2D_MODEL_ID,
  resolveCharacterLive2DModelId
} from '@renderer/services/live2dModelRegistry'
import type {
  ConversationChannel,
  ConversationSummary,
  ReplyEmotion
} from '@renderer/types/conversationContract'
import type { ChatReplyDoneEventData } from '@renderer/types/chatStreamContract'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import type { CharacterItem } from '@renderer/types/characterServiceType'
import { getErrorMessage } from '@renderer/utils'
import type { Live2DPetCharacterContext } from '@shared/electronIpcContract'

import ChatComposer from './chat/components/ChatComposer.vue'
import ChatHeader from './chat/components/ChatHeader.vue'
import ChatMessageList from './chat/components/ChatMessageList.vue'
import { useChatComposer } from './chat/composables/useChatComposer'
import { useChatStreamDelivery } from './chat/composables/useChatStreamDelivery'
import { useChatViewport } from './chat/composables/useChatViewport'
import { useConversationHistory } from './chat/composables/useConversationHistory'
import { createTemporaryMessageIdAllocator } from './chat/temporaryMessageIdAllocator'
import {
  AssistantStreamAssembler,
  type PendingAssistantDisplay
} from './chat/stream/assistantStreamAssembler'
import {
  compareMessageTime,
  promoteStreamingMessages,
  resolveCurrentMood,
  resolveLatestAssistantEmotion,
  type ChatMessageItem
} from './chat/presentation'

interface Props {
  activeCharacter: CharacterItem | null
}

interface ChatMessageListExpose {
  getScrollElement: () => HTMLElement | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  conversationUpdated: [conversation: ConversationSummary]
}>()

const errorMessage = ref('')
const messageListRef = ref<ChatMessageListExpose | null>(null)
const chatBodyRef = computed(() => messageListRef.value?.getScrollElement() ?? null)
const activeHistoryChannel = ref<ConversationChannel>('chat')
const currentUser = ref<UserMeResponse | null>(getCachedCurrentUser())
const chatViewport = useChatViewport(chatBodyRef)
const scrollToBottom = chatViewport.scrollToBottom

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
const { messages, activeConversation, loadingMessages, loadingOlderMessages, clearingMessages } =
  history
const temporaryMessageIdAllocator = createTemporaryMessageIdAllocator()

const composer = useChatComposer({
  messages,
  activeConversation,
  getActiveChannel: () => activeHistoryChannel.value,
  getCharacterId: () => props.activeCharacter?.id ?? null,
  isBlocked: () => loadingMessages.value || clearingMessages.value,
  onConversationUpdated: (conversation) => emit('conversationUpdated', conversation),
  onConnectionError: (message) => ElMessage.error(message),
  setError: (message) => {
    errorMessage.value = message
  },
  scrollToBottom,
  allocateTemporaryMessageId: temporaryMessageIdAllocator.next
})
const { chatInput, pendingRequests } = composer
const sendMessage = composer.sendMessage

const currentMood = computed(() => resolveCurrentMood(messages.value))

const isLive2DHistory = computed(() => activeHistoryChannel.value === 'live2d')

async function loadCurrentUser(): Promise<void> {
  if (currentUser.value) return
  try {
    currentUser.value = await ensureCurrentUser()
  } catch (error) {
    console.error('failed to load current user for chat panel', error)
    currentUser.value = null
  }
}

let assistantChunkOrderSequence = 0
let hasSeenStreamConnection = false

function appendStreamingAssistantChunk(item: PendingAssistantDisplay): number {
  assistantChunkOrderSequence += 1
  const tempAssistantMessage: ChatMessageItem = {
    id: temporaryMessageIdAllocator.next(),
    conversation_id: item.conversationId,
    sender_type: 2,
    content: item.content,
    emotion: item.emotion,
    created_at: item.createdAt,
    isTemporary: true,
    clientOrder: assistantChunkOrderSequence,
    streamDisplayKey: item.displayKey
  }
  messages.value = [...messages.value, tempAssistantMessage].sort(compareMessageTime)
  return tempAssistantMessage.id
}

async function afterStreamingAssistantChunk(): Promise<void> {
  await scrollToBottom()
}

function finalizeReplyDone(
  payload: ChatReplyDoneEventData,
  temporaryMessageIds: readonly number[]
): void {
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
  void scrollToBottom()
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
  if (!chatViewport.isNearTop()) return
  const character = props.activeCharacter
  if (!character) return
  void history.loadOlder(character.id)
}

async function handleHeaderCommand(command: string | number | object): Promise<void> {
  if (command === 'clearMessages') {
    await clearMessages()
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
    ElMessage.error(message)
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
  window.api.live2dPet.sendCommand({
    type: 'select-character',
    ...buildLive2DPetCharacterContext(character, emotion)
  })
}

async function clearMessages(): Promise<void> {
  const character = props.activeCharacter
  if (!character || clearingMessages.value) return

  try {
    await ElMessageBox.confirm(
      `确定要删除与「${character.name}」的全部聊天记录吗？`,
      '删除聊天记录',
      {
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        type: 'warning',
        confirmButtonClass: 'el-button--danger'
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
    clearAssistantStreamDisplays()
    ElMessage.success('聊天记录已删除')
    await scrollToBottom()
  } catch (error) {
    const message = getErrorMessage(error, '删除聊天记录失败')
    errorMessage.value = message
    ElMessage.error(message)
  }
}

watch(
  () => [props.activeCharacter?.id ?? null, activeHistoryChannel.value] as const,
  async ([characterId, historyChannel], previousValue) => {
    const previousCharacterId = previousValue?.[0] ?? null
    composer.reset()
    errorMessage.value = ''
    history.reset()
    clearAssistantStreamDisplays()
    const activeCharacter = props.activeCharacter
    if (characterId !== previousCharacterId && activeCharacter) {
      selectLive2DPetCharacter(activeCharacter)
    } else if (characterId !== previousCharacterId) {
      selectLive2DPetCharacter(null)
    }
    if (!characterId) {
      return
    }
    await history.load(characterId)
    const currentCharacter = props.activeCharacter
    if (currentCharacter?.id !== characterId || activeHistoryChannel.value !== historyChannel)
      return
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
  onReplyChunk: (payload) => {
    // 全局 SSE 流包含当前用户所有角色事件，这里只消费当前面板角色的分片。
    assistantStreamAssembler.enqueueChunk(payload)
  },
  onReplyDone: (payload) => {
    // 最终完成事件负责把流式分片落成正式消息。左侧预览由好友列表自己订阅 reply_done。
    assistantStreamAssembler.enqueueDone(payload)
  },
  onError: (payload) => {
    if (payload.request_id) {
      const orphanedTempIds = assistantStreamAssembler.discardRequest(payload.request_id)
      if (orphanedTempIds.length) {
        const orphanedSet = new Set(orphanedTempIds)
        messages.value = messages.value.filter((item) => !orphanedSet.has(item.id))
      }
    }
    errorMessage.value = payload.message
    ElMessage.error(payload.message)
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

.history-readonly {
  flex-shrink: 0;
  border-top: 1px solid var(--em-border);
  padding: 12px;
  color: var(--em-muted);
  font-size: 13px;
  background: #ffffff;
}

.chat-state-strip {
  flex-shrink: 0;
  margin: 10px 10px 0;
}

.chat-empty {
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--em-muted);
  font-size: 14px;
  background: var(--em-panel-soft);
  padding: 18px;
  box-sizing: border-box;
}

.empty-state {
  min-width: min(360px, 100%);
}
</style>
