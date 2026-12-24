<template>
  <aside class="friends-pane">
    <header class="friends-header">
      <div class="header-copy">
        <span>会话</span>
        <h2>桌面伙伴</h2>
      </div>
      <div v-if="characters.length" class="search-box">
        <Search class="search-icon" />
        <input
          v-model="searchQuery"
          type="search"
          placeholder="搜索伙伴或最近消息..."
          aria-label="搜索伙伴"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="search-clear"
          aria-label="清空搜索"
          @click="searchQuery = ''"
        >
          <Close />
        </button>
      </div>
    </header>

    <StateBlock
      v-if="errorMessage"
      class="list-state"
      title="加载伙伴失败"
      :description="errorMessage"
      tone="danger"
      compact
    >
      <button type="button" class="state-action-btn" @click="loadCharacters()">重试</button>
    </StateBlock>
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
    >
      <button type="button" class="state-action-btn primary" @click="goCreateCharacter">
        创建第一个伙伴
      </button>
    </StateBlock>

    <div v-else-if="!filteredCharacters.length" class="list-state">
      <StateBlock
        title="未找到匹配的伙伴"
        :description="`没有包含「${searchQuery.trim()}」的会话`"
        compact
      >
        <button type="button" class="state-action-btn" @click="searchQuery = ''">清除筛选</button>
      </StateBlock>
    </div>

    <div v-else class="friends-list">
      <button
        v-for="item in filteredCharacters"
        :key="item.id"
        type="button"
        class="friend-item"
        :class="{ active: item.id === activeCharacterId }"
        @click="selectCharacter(item)"
      >
        <AvatarImage class="avatar" :src="item.avatar_url" :name="item.name" fallback="AI" />
        <div class="friend-main">
          <div class="friend-name-row">
            <p class="friend-name">{{ item.name }}</p>
            <span
              v-if="getLive2DUnread(item.id) > 0"
              class="live2d-dot"
              title="有新的桌宠互动记录"
            ></span>
          </div>
          <p class="friend-desc" :class="{ 'is-thinking': isThinking(item.id) }">
            {{
              isThinking(item.id)
                ? '正在思考回复...'
                : getConversationPreview(item) || item.short_description || '暂无消息'
            }}
          </p>
        </div>
        <div class="friend-meta">
          <span class="friend-time">{{ formatSmartTime(getConversationTime(item)) }}</span>
          <span v-if="getChatUnread(item.id) > 0" class="unread-badge">
            {{ formatUnreadBadge(getChatUnread(item.id)) }}
          </span>
        </div>
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Close, Search } from '@element-plus/icons-vue'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { getCharacterChatList } from '@renderer/services/characterService'
import { pendingProactiveAnchor } from '@renderer/services/proactiveChatHandoffStore'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import AvatarImage from '@renderer/components/AvatarImage.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import type { ConversationSummary } from '@renderer/types/conversationContract'
import type { ChatDeliveryMetadata } from '@renderer/types/chatDeliveryContract'
import type { CharacterChatListItem, CharacterItem } from '@renderer/types/characterServiceType'
import { getErrorMessage } from '@renderer/utils'

const emit = defineEmits<{
  select: [character: CharacterItem | null]
  charactersLoaded: [hasCharacters: boolean]
}>()

const router = useRouter()
const characters = ref<CharacterChatListItem[]>([])
const activeCharacterId = ref<number | null>(chatWorkspaceStore.state.activeCharacterId)
const searchQuery = ref('')
const loading = ref(false)
const errorMessage = ref('')
let hasLoadedOnce = false

const filteredCharacters = computed(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  if (!keyword) return characters.value
  return characters.value.filter((item) => {
    const nameMatch = item.name.toLowerCase().includes(keyword)
    const descMatch = (item.short_description || '').toLowerCase().includes(keyword)
    const previewMatch = (item.last_message_content || '').toLowerCase().includes(keyword)
    return nameMatch || descMatch || previewMatch
  })
})

function formatSmartTime(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''

  const now = new Date()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')

  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (isSameDay) {
    return `${hh}:${mm}`
  }

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  if (isYesterday) {
    return `昨天 ${hh}:${mm}`
  }

  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`
  }

  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

function formatUnreadBadge(count: number): string {
  return count > 99 ? '99+' : String(count)
}

function getChatUnread(characterId: number): number {
  return chatWorkspaceStore.getUnreadCount(characterId)
}

function getLive2DUnread(characterId: number): number {
  return chatWorkspaceStore.getLive2DUnreadCount(characterId)
}

function isThinking(characterId: number): boolean {
  return chatWorkspaceStore.isCharacterThinking(characterId)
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
  chatWorkspaceStore.setActiveCharacterId(character.id)
  emit('select', character)
}

function selectCharacterById(characterId: number): boolean {
  const matched = characters.value.find((item) => item.id === characterId)
  if (!matched) return false
  selectCharacter(matched)
  return true
}

function goCreateCharacter(): void {
  void router.push({ name: 'character-create' })
}

let loadGeneration = 0
let unmounted = false

async function loadCharacters(options: { background?: boolean } = {}): Promise<void> {
  const requestGeneration = ++loadGeneration
  if (!options.background) {
    loading.value = true
  }
  errorMessage.value = ''
  try {
    const list = await getCharacterChatList()
    if (unmounted || requestGeneration !== loadGeneration) return
    hasLoadedOnce = true
    characters.value = [...list].sort(compareByLastMessageTimeDesc)
    emit('charactersLoaded', characters.value.length > 0)

    if (!characters.value.length) {
      activeCharacterId.value = null
      chatWorkspaceStore.setActiveCharacterId(null)
      emit('select', null)
      return
    }

    const desiredId =
      pendingProactiveAnchor.value?.characterId ??
      chatWorkspaceStore.state.activeCharacterId ??
      activeCharacterId.value
    const selected = desiredId ? characters.value.find((item) => item.id === desiredId) : undefined
    const next = selected || characters.value[0]
    activeCharacterId.value = next.id
    chatWorkspaceStore.setActiveCharacterId(next.id)
    emit('select', next)
  } catch (error) {
    if (unmounted || requestGeneration !== loadGeneration) return
    if (!options.background || !characters.value.length) {
      errorMessage.value = getErrorMessage(error, '加载伙伴失败')
    }
  } finally {
    if (!options.background && !unmounted && requestGeneration === loadGeneration) {
      loading.value = false
    }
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

watch(
  () => chatWorkspaceStore.state.activeCharacterId,
  (targetId) => {
    if (!targetId || targetId === activeCharacterId.value) return
    const target = characters.value.find((item) => item.id === targetId)
    if (target) {
      activeCharacterId.value = target.id
      emit('select', target)
    } else if (hasLoadedOnce) {
      void loadCharacters({ background: true })
    }
  }
)

defineExpose({
  loadCharacters,
  patchConversation,
  selectCharacterById
})

watch(pendingProactiveAnchor, (anchor) => {
  if (!anchor) return
  selectCharacterById(anchor.characterId)
})

let unsubscribeStream: (() => void) | null = null

onMounted(async () => {
  unsubscribeStream = chatStreamManager.subscribe((event) => {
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
  await loadCharacters()
})

onActivated(() => {
  if (hasLoadedOnce) {
    void loadCharacters({ background: true })
  } else if (!loading.value) {
    void loadCharacters()
  }
})

onBeforeUnmount(() => {
  unmounted = true
  loadGeneration += 1
  unsubscribeStream?.()
  unsubscribeStream = null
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
  padding: calc(var(--app-titlebar-height) + 8px) 14px 12px;
  border-bottom: 1px solid var(--em-border);
  display: grid;
  gap: 10px;
  box-sizing: border-box;
  user-select: none;
}

.header-copy span {
  display: block;
  margin-bottom: 3px;
  color: var(--em-accent);
  font-size: var(--em-font-xs);
  font-weight: 800;
}

.header-copy h2 {
  margin: 0;
  color: var(--em-text);
  font-size: 18px;
  line-height: 1.2;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
  height: var(--em-control-h-md);
  padding: 0 11px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  gap: 7px;
  box-sizing: border-box;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.search-box:hover {
  border-color: var(--em-border-strong);
}

.search-box:focus-within {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:global(html[data-theme='dark']) .search-box:focus-within {
  box-shadow: 0 0 0 3px rgba(108, 142, 255, 0.22);
}

.search-icon {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
  color: var(--em-muted-2);
}

.search-box input {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--em-text);
  font: inherit;
  font-size: var(--em-font-sm);
  outline: none;
}

.search-box input::placeholder {
  color: var(--em-muted-2);
}

.search-box input::-webkit-search-cancel-button {
  -webkit-appearance: none;
}

.search-clear {
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: var(--em-radius-pill);
  background: var(--em-panel-soft);
  color: var(--em-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  flex: 0 0 auto;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.search-clear:hover {
  background: var(--em-border);
  color: var(--em-text);
}

.search-clear svg {
  width: 11px;
  height: 11px;
}

.friends-list {
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px;
  display: grid;
  gap: 6px;
  align-content: start;
}

.friend-item {
  border: 1px solid transparent;
  width: 100%;
  min-height: 64px;
  text-align: left;
  padding: 9px 11px;
  border-radius: var(--em-radius-sm);
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  background: transparent;
  cursor: pointer;
  box-sizing: border-box;
  overflow: hidden;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.friend-item:hover {
  border-color: var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 88%, transparent);
}

.friend-item:active {
  transform: scale(0.99);
}

.friend-item.active {
  border-color: color-mix(in srgb, var(--em-accent) 34%, transparent);
  background: var(--em-accent-soft);
  box-shadow:
    inset 3px 0 0 var(--em-accent),
    var(--em-shadow-xs);
}

.avatar {
  width: 40px;
  height: 40px;
  border-radius: var(--em-radius-sm);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: var(--em-font-sm);
  overflow: hidden;
}

.friend-main {
  min-width: 0;
  overflow: hidden;
}

.friend-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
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

.live2d-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--em-pink);
  flex: 0 0 7px;
}

.friend-desc {
  margin-top: 3px;
  color: var(--em-muted);
  font-size: 12px;
}

.friend-desc.is-thinking {
  color: var(--em-accent-strong);
  font-weight: 600;
}

.friend-meta {
  display: grid;
  justify-items: end;
  align-content: center;
  gap: 5px;
}

.friend-time {
  color: var(--em-muted-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.unread-badge {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--em-radius-pill);
  background: var(--em-accent);
  color: #ffffff;
  font-size: 11px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 18px;
  text-align: center;
  box-sizing: border-box;
}

.friends-pane .list-state {
  width: auto;
  margin: var(--em-space-3);
}

.state-action-btn {
  margin-top: 6px;
  width: max-content;
  height: var(--em-control-h-sm);
  padding: 0 12px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text-soft);
  font: inherit;
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.state-action-btn:hover {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
  color: var(--em-text);
}

.state-action-btn.primary {
  border-color: transparent;
  background: var(--em-accent);
  color: #ffffff;
}

.state-action-btn.primary:hover {
  background: var(--em-accent-hover);
  border-color: transparent;
  color: #ffffff;
}

@media (max-width: 960px) {
  .friends-pane {
    height: auto;
    max-height: min(280px, 42dvh);
    border-right: 0;
    border-bottom: 1px solid var(--em-border);
  }
}

@media (prefers-reduced-motion: reduce) {
  .friend-item {
    transition:
      background-color var(--em-duration-fast) ease,
      border-color var(--em-duration-fast) ease,
      box-shadow var(--em-duration-fast) ease;
  }

  .friend-item:active {
    transform: none;
  }
}
</style>
