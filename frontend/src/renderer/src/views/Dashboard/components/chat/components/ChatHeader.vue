<template>
  <header class="chat-header">
    <button
      type="button"
      class="chat-identity"
      :title="`查看或编辑 ${activeCharacter.name} 的伙伴设定`"
      @click="emit('command', 'openProfileDetail')"
    >
      <AvatarImage
        class="chat-avatar"
        :src="activeCharacter.avatar_url"
        :name="activeCharacter.name"
        fallback="AI"
      />
      <div class="chat-title">
        <h2>{{ activeCharacter.name }}</h2>
        <p>{{ activeCharacter.short_description || '开始对话' }}</p>
      </div>
    </button>
    <div class="header-actions">
      <div class="history-switch" role="tablist" aria-label="会话频道切换">
        <button
          v-for="option in historyChannelOptions"
          :key="option.value"
          type="button"
          role="tab"
          class="history-switch-btn"
          :class="{ active: activeHistoryChannel === option.value }"
          :aria-selected="activeHistoryChannel === option.value"
          :disabled="clearingMessages"
          @click="emit('update:activeHistoryChannel', option.value)"
        >
          <span>{{ option.label }}</span>
          <span
            v-if="
              option.value === 'live2d' &&
              live2dUnreadCount > 0 &&
              activeHistoryChannel !== 'live2d'
            "
            class="channel-unread-dot"
            aria-label="有未读桌宠记录"
          ></span>
        </button>
      </div>
      <div
        class="mood-chip"
        :data-mood="currentMood.tone"
        :title="`当前心情：${currentMood.label}`"
      >
        <span>{{ currentMood.emoji }}</span>
        <strong>{{ currentMood.label }}</strong>
      </div>
      <button
        type="button"
        class="header-action-btn"
        :class="{ 'is-pet-active': isPetActiveForCharacter }"
        :disabled="clearingMessages"
        :title="
          isPetActiveForCharacter
            ? `${activeCharacter.name} 正在桌面陪伴（点击置顶/唤起）`
            : `打开 ${activeCharacter.name} 的桌面伙伴`
        "
        aria-label="打开桌面伙伴"
        @click="emit('showLive2D')"
      >
        <Monitor class="header-action-icon" />
      </button>
      <div ref="menuWrapRef" class="header-menu-wrap">
        <button
          type="button"
          class="header-action-btn"
          :class="{ 'is-menu-open': menuOpen }"
          :disabled="clearingMessages"
          aria-label="更多操作"
          aria-haspopup="menu"
          :aria-expanded="menuOpen"
          @click="toggleMenu"
        >
          <MoreFilled class="header-action-icon" />
        </button>
        <Transition name="header-menu-fade">
          <div v-if="menuOpen" class="header-dropdown-menu" role="menu" aria-label="对话更多操作">
            <button
              type="button"
              class="header-dropdown-item"
              role="menuitem"
              @click="handleCommand('openProfileDetail')"
            >
              伙伴设定
            </button>
            <button
              type="button"
              class="header-dropdown-item"
              role="menuitem"
              @click="handleCommand('openProfileMemory')"
            >
              长期记忆
            </button>
            <button
              type="button"
              class="header-dropdown-item"
              role="menuitem"
              @click="handleCommand('openProfileLorebook')"
            >
              世界观
            </button>
            <div class="header-dropdown-divider" role="separator"></div>
            <button
              type="button"
              class="header-dropdown-item danger-menu-item"
              role="menuitem"
              @click="handleCommand('clearMessages')"
            >
              {{ activeHistoryChannel === 'live2d' ? '清空桌宠记录' : '清空对话记录' }}
            </button>
          </div>
        </Transition>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Monitor, MoreFilled } from '@element-plus/icons-vue'

import AvatarImage from '@renderer/components/AvatarImage.vue'
import type { ConversationChannel } from '@renderer/types/conversationContract'
import type { CharacterItem } from '@renderer/types/characterServiceType'

import type { ChatMood } from '../presentation'

const props = withDefaults(
  defineProps<{
    activeCharacter: CharacterItem
    activeHistoryChannel: ConversationChannel
    currentMood: ChatMood
    clearingMessages: boolean
    isPetActiveForCharacter?: boolean
    live2dUnreadCount?: number
  }>(),
  {
    isPetActiveForCharacter: false,
    live2dUnreadCount: 0
  }
)

export type ChatHeaderCommand =
  | 'clearMessages'
  | 'openProfileDetail'
  | 'openProfileMemory'
  | 'openProfileLorebook'

const emit = defineEmits<{
  'update:activeHistoryChannel': [channel: ConversationChannel]
  showLive2D: []
  command: [command: ChatHeaderCommand]
}>()

const historyChannelOptions: { value: ConversationChannel; label: string }[] = [
  { value: 'chat', label: '伙伴对话' },
  { value: 'live2d', label: '桌宠记录' }
]

const menuWrapRef = ref<HTMLElement | null>(null)
const menuOpen = ref(false)

function closeMenu(): void {
  menuOpen.value = false
}

function toggleMenu(): void {
  if (props.clearingMessages) return
  menuOpen.value = !menuOpen.value
}

function handleCommand(command: ChatHeaderCommand): void {
  closeMenu()
  emit('command', command)
}

function handleDocumentPointerDown(event: MouseEvent): void {
  if (!menuOpen.value) return
  const target = event.target as Node | null
  if (target && menuWrapRef.value?.contains(target)) return
  closeMenu()
}

function handleDocumentKeyDown(event: KeyboardEvent): void {
  if (!menuOpen.value) return
  if (event.key === 'Escape') {
    closeMenu()
  }
}

watch(
  () => props.clearingMessages,
  (clearing) => {
    if (clearing) closeMenu()
  }
)

onMounted(() => {
  document.addEventListener('pointerdown', handleDocumentPointerDown)
  document.addEventListener('keydown', handleDocumentKeyDown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleDocumentPointerDown)
  document.removeEventListener('keydown', handleDocumentKeyDown)
})
</script>

<style scoped>
.chat-header {
  position: relative;
  z-index: 30;
  flex-shrink: 0;
  min-height: calc(var(--app-titlebar-height) + 56px);
  border-bottom: 1px solid var(--em-border);
  padding: calc(var(--app-titlebar-height) + 8px) 18px 12px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: color-mix(in srgb, var(--em-panel) 84%, transparent);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  user-select: none;
}

.chat-identity {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 4px 6px;
  margin: -4px -6px;
  border: 0;
  border-radius: var(--em-radius-sm);
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--em-duration-fast) ease;
}

.chat-identity:hover {
  background: color-mix(in srgb, var(--em-accent) 8%, transparent);
}

.chat-avatar {
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  display: grid;
  place-items: center;
  overflow: hidden;
  font-weight: 800;
}

.chat-title {
  min-width: 0;
  overflow: hidden;
}

.chat-header h2 {
  margin: 0;
  color: var(--em-text);
  font-size: 18px;
  line-height: 1.2;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.chat-header p {
  margin: 5px 0 0;
  color: var(--em-muted);
  font-size: var(--em-font-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.header-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.history-switch {
  height: var(--em-control-h-md);
  padding: 3px;
  display: inline-grid;
  grid-template-columns: repeat(2, minmax(74px, auto));
  align-items: center;
  gap: 2px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
  box-sizing: border-box;
}

.history-switch-btn {
  height: 28px;
  border: 0;
  border-radius: var(--em-radius-xs);
  padding: 0 11px;
  background: transparent;
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.history-switch-btn:hover:not(.active):not(:disabled) {
  color: var(--em-text);
}

.history-switch-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.history-switch-btn.active {
  background: var(--em-panel);
  color: var(--em-accent-strong);
  box-shadow: var(--em-shadow-xs);
}

.channel-unread-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--em-radius-pill);
  background: var(--em-pink);
  flex: 0 0 6px;
}

.mood-chip {
  height: 34px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid color-mix(in srgb, var(--em-accent) 26%, transparent);
  border-radius: var(--em-radius-pill);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  padding: 0 12px;
  box-sizing: border-box;
  font-size: var(--em-font-sm);
  white-space: nowrap;
  transition:
    background-color var(--em-duration-normal) ease,
    border-color var(--em-duration-normal) ease,
    color var(--em-duration-normal) ease;
}

.mood-chip[data-mood='happy'] {
  border-color: color-mix(in srgb, var(--em-pink) 32%, transparent);
  background: var(--em-pink-soft);
  color: var(--em-pink-strong);
}

.mood-chip[data-mood='sad'],
.mood-chip[data-mood='disappointed'] {
  border-color: var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-muted);
}

.mood-chip[data-mood='angry'] {
  border-color: var(--em-danger-border);
  background: var(--em-danger-soft);
  color: var(--em-danger);
}

.mood-chip span {
  font-size: 16px;
  line-height: 1;
}

.mood-chip strong {
  font-size: var(--em-font-xs);
}

@media (max-width: 960px) {
  .chat-header {
    min-height: 56px;
    padding-top: 10px;
  }
}

@media (max-width: 560px) {
  .history-switch {
    grid-template-columns: repeat(2, 58px);
  }

  .history-switch-btn {
    padding: 0 6px;
    font-size: 11px;
  }

  .mood-chip {
    width: 34px;
    justify-content: center;
    padding: 0;
  }

  .mood-chip strong {
    display: none;
  }
}

.header-action-btn {
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.header-action-btn:hover:not(:disabled) {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
  color: var(--em-text);
}

.header-action-btn:active:not(:disabled) {
  transform: scale(0.95);
}

.header-action-btn.is-pet-active {
  border-color: color-mix(in srgb, var(--em-accent) 44%, transparent);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.header-action-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.header-action-btn.is-menu-open {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
}

.header-action-icon {
  width: 16px;
  height: 16px;
}

.header-menu-wrap {
  position: relative;
  display: inline-flex;
}

.header-dropdown-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 40;
  min-width: 148px;
  padding: 6px;
  border-radius: var(--em-radius-md);
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 94%, transparent);
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  box-shadow: var(--em-shadow-md);
  display: grid;
  gap: 2px;
}

.header-dropdown-item {
  width: 100%;
  border: 0;
  border-radius: var(--em-radius-sm);
  padding: 8px 12px;
  background: transparent;
  color: var(--em-text-soft);
  font-size: var(--em-font-sm);
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.header-dropdown-item:hover,
.header-dropdown-item:focus-visible {
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  outline: none;
}

.header-dropdown-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--em-border);
}

.header-dropdown-item.danger-menu-item {
  color: var(--em-danger);
}

.header-dropdown-item.danger-menu-item:hover,
.header-dropdown-item.danger-menu-item:focus-visible {
  background: var(--em-danger-soft);
  color: var(--em-danger);
}

.header-menu-fade-enter-active,
.header-menu-fade-leave-active {
  transition:
    opacity var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.header-menu-fade-enter-from,
.header-menu-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

@media (prefers-reduced-motion: reduce) {
  .header-menu-fade-enter-active,
  .header-menu-fade-leave-active {
    transition: none;
  }

  .header-action-btn:active:not(:disabled) {
    transform: none;
  }
}
</style>
