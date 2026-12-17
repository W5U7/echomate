<template>
  <aside class="friends-pane">
    <header class="friends-header">
      <div>
        <span>会话</span>
        <h2>桌面伙伴</h2>
      </div>
    </header>

    <StateBlock
      v-if="errorMessage"
      class="list-state"
      title="加载伙伴失败"
      :description="errorMessage"
      tone="danger"
      compact
    />
    <StateBlock
      v-else-if="loading && !characters.length"
      class="list-state"
      title="正在加载伙伴"
      tone="loading"
      compact
    />
    <StateBlock
      v-else-if="!characters.length"
      class="list-state"
      title="还没有伙伴"
      description="先创建一个伙伴，再开始会话。"
      compact
    />

    <div class="friends-list">
      <button
        v-for="item in characters"
        :key="item.id"
        type="button"
        class="friend-item"
        :class="{ active: item.id === activeCharacterId }"
        @click="selectCharacter(item)"
      >
        <AvatarImage class="avatar" :src="item.avatar_url" :name="item.name" fallback="AI" />
        <div class="friend-main">
          <p class="friend-name">{{ item.name }}</p>
          <p class="friend-desc">
            {{ getConversationPreview(item) || item.short_description || '暂无消息' }}
          </p>
        </div>
        <span class="friend-time">{{ formatTime(getConversationTime(item)) }}</span>
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { getCharacterChatList } from '@renderer/services/characterService'
import { pendingProactiveAnchor } from '@renderer/services/proactiveChatHandoffStore'
import AvatarImage from '@renderer/components/AvatarImage.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import type { ConversationSummary } from '@renderer/types/conversationContract'
import type { ChatDeliveryMetadata } from '@renderer/types/chatDeliveryContract'
import type { CharacterChatListItem, CharacterItem } from '@renderer/types/characterServiceType'
import { getErrorMessage } from '@renderer/utils'

const emit = defineEmits<{
  select: [character: CharacterItem | null]
}>()

const characters = ref<CharacterChatListItem[]>([])
const activeCharacterId = ref<number | null>(null)
const loading = ref(false)
const errorMessage = ref('')

function formatTime(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

function getConversationPreview(item: CharacterChatListItem): string | null {
  return item.last_message_content || null
}

function getConversationTime(item: CharacterChatListItem): string | null {
  return item.last_message_at || null
}

function getLastMessageTime(item: CharacterChatListItem): number {
  return item.last_message_at === null ? 0 : new Date(item.last_message_at).getTime()
}

function compareByLastMessageTimeDesc(
  left: CharacterChatListItem,
  right: CharacterChatListItem
): number {
  return getLastMessageTime(right) - getLastMessageTime(left)
}

function selectCharacter(character: CharacterItem): void {
  activeCharacterId.value = character.id
  emit('select', character)
}

function selectCharacterById(characterId: number): boolean {
  const matched = characters.value.find((item) => item.id === characterId)
  if (!matched) return false
  selectCharacter(matched)
  return true
}

async function loadCharacters(): Promise<void> {
  loading.value = true
  errorMessage.value = ''
  try {
    const list = await getCharacterChatList()
    characters.value = [...list].sort(compareByLastMessageTimeDesc)

    if (!characters.value.length) {
      activeCharacterId.value = null
      emit('select', null)
      return
    }

    const preferredId = pendingProactiveAnchor.value?.characterId ?? activeCharacterId.value
    const selected = preferredId
      ? characters.value.find((item) => item.id === preferredId)
      : undefined
    const next = selected || characters.value[0]
    activeCharacterId.value = next.id
    emit('select', next)
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '加载伙伴失败')
  } finally {
    loading.value = false
  }
}

function patchConversation(conversation: ConversationSummary): void {
  if (conversation.channel !== 'chat') return
  const index = characters.value.findIndex((item) => item.id === conversation.character_id)
  if (index === -1) return

  const current = characters.value[index]
  const updated: CharacterChatListItem = {
    ...current,
    conversation_id: conversation.id,
    last_message_content: conversation.last_message_content || null,
    last_message_at: conversation.last_message_at || null
  }

  const nextList = [...characters.value]
  nextList[index] = updated
  characters.value = nextList.sort(compareByLastMessageTimeDesc)
}

function shouldRenderInChat(payload: ChatDeliveryMetadata): boolean {
  return !payload.display_target || payload.display_target === 'chat'
}

defineExpose({
  loadCharacters,
  patchConversation,
  selectCharacterById
})

watch(pendingProactiveAnchor, (anchor) => {
  if (!anchor) return
  selectCharacterById(anchor.characterId)
})

const unsubscribeStream = chatStreamManager.subscribe((event) => {
  if (event.event === 'reply_done') {
    const payload = event.data
    if (!shouldRenderInChat(payload)) return

    const assistantMessages = payload.assistant_messages
    const last = assistantMessages.length
      ? assistantMessages[assistantMessages.length - 1]
      : undefined
    if (!last) return

    patchConversation({
      id: payload.conversation_id,
      user_id: 0,
      character_id: payload.character_id,
      channel: 'chat',
      last_message_content: last.content,
      last_message_at: last.created_at
    })
  }
})

onMounted(async () => {
  await loadCharacters()
})

onBeforeUnmount(() => {
  unsubscribeStream()
})
</script>

<style scoped>
.friends-pane {
  height: 100%;
  border-right: 1px solid var(--em-border);
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--em-panel-soft);
  overflow: hidden;
}

.friends-header {
  min-height: calc(var(--app-titlebar-height) + 74px);
  padding: calc(var(--app-titlebar-height) + 14px) 14px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-sizing: border-box;
  user-select: none;
}

.friends-header span {
  display: block;
  margin-bottom: 3px;
  color: var(--em-accent);
  font-size: 12px;
  font-weight: 800;
}

.friends-header h2 {
  margin: 0;
  color: var(--em-text);
  font-size: 18px;
  line-height: 1.2;
}

.friends-list {
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px;
  display: grid;
  gap: 8px;
}

.friend-item {
  border: 1px solid transparent;
  width: 100%;
  min-height: 74px;
  text-align: left;
  padding: 10px 11px;
  border-radius: 8px;
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  background: transparent;
  cursor: pointer;
  box-sizing: border-box;
  overflow: hidden;
}

.friend-item:hover {
  border-color: var(--em-border);
  background: #ffffff;
}

.friend-item.active {
  border-color: rgba(82, 119, 255, 0.28);
  background: var(--em-accent-soft);
  box-shadow: inset 3px 0 0 var(--em-accent);
}

.avatar {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: var(--em-accent-soft);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 13px;
  overflow: hidden;
}

.friend-main {
  min-width: 0;
  overflow: hidden;
}

.friend-name,
.friend-desc {
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.friend-name {
  color: var(--em-text);
  font-weight: 700;
  font-size: 14px;
}

.friend-desc {
  margin-top: 3px;
  color: var(--em-muted);
  font-size: 12px;
}

.friend-time {
  color: var(--em-muted-2);
  font-size: 12px;
}

.list-state {
  margin: 10px;
}

.friends-list::-webkit-scrollbar {
  width: 8px;
}

.friends-list::-webkit-scrollbar-thumb {
  background: #c5d0ea;
  border-radius: 999px;
}

.friends-list::-webkit-scrollbar-track {
  background: transparent;
}

@media (max-width: 960px) {
  .friends-pane {
    max-height: 280px;
    border-right: 0;
    border-bottom: 1px solid #e2e7f0;
  }
}
</style>
