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
      <div class="mood-chip" :title="`当前心情：${currentMood.label}`">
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
        <el-icon><Monitor /></el-icon>
      </button>
      <el-dropdown
        trigger="click"
        placement="bottom-end"
        :disabled="clearingMessages"
        @command="handleCommand"
      >
        <button
          type="button"
          class="header-action-btn"
          :disabled="clearingMessages"
          aria-label="更多操作"
        >
          <el-icon><MoreFilled /></el-icon>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="openProfileDetail">伙伴设定</el-dropdown-item>
            <el-dropdown-item command="openProfileMemory">记忆审核</el-dropdown-item>
            <el-dropdown-item command="openProfileLorebook">世界观</el-dropdown-item>
            <el-dropdown-item divided command="clearMessages" class="danger-menu-item">
              {{ activeHistoryChannel === 'live2d' ? '清空桌宠记录' : '清空对话记录' }}
            </el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </header>
</template>

<script setup lang="ts">
import { Monitor, MoreFilled } from '@element-plus/icons-vue'
import { ElDropdown, ElDropdownItem, ElDropdownMenu, ElIcon } from 'element-plus'
import 'element-plus/es/components/dropdown/style/css'
import 'element-plus/es/components/dropdown-menu/style/css'
import 'element-plus/es/components/dropdown-item/style/css'
import 'element-plus/es/components/icon/style/css'

import AvatarImage from '@renderer/components/AvatarImage.vue'
import type { ConversationChannel } from '@renderer/types/conversationContract'
import type { CharacterItem } from '@renderer/types/characterServiceType'

import type { ChatMood } from '../presentation'

withDefaults(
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

const emit = defineEmits<{
  'update:activeHistoryChannel': [channel: ConversationChannel]
  showLive2D: []
  command: [command: string | number | object]
}>()

const historyChannelOptions: { value: ConversationChannel; label: string }[] = [
  { value: 'chat', label: '伙伴对话' },
  { value: 'live2d', label: '桌宠记录' }
]

function handleCommand(command: string | number | object): void {
  emit('command', command)
}
</script>

<style scoped>
.chat-header {
  flex-shrink: 0;
  min-height: calc(var(--app-titlebar-height) + 76px);
  border-bottom: 1px solid var(--em-border);
  padding: calc(var(--app-titlebar-height) + 12px) 16px 12px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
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
  border-radius: 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.chat-identity:hover {
  background: rgba(82, 119, 255, 0.06);
}

.chat-avatar {
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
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
  font-size: 13px;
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
  height: 34px;
  display: inline-grid;
  grid-template-columns: repeat(2, minmax(72px, auto));
  align-items: center;
  border: 1px solid var(--em-border);
  border-radius: 7px;
  background: var(--em-panel-soft);
  overflow: hidden;
}

.history-switch-btn {
  height: 32px;
  border: 0;
  border-radius: 0;
  padding: 0 10px;
  background: transparent;
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}

.history-switch-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.history-switch-btn.active {
  background: var(--em-accent);
  color: #ffffff;
}

.channel-unread-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--em-pink);
  flex: 0 0 6px;
}

.mood-chip {
  height: 34px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid rgba(255, 111, 174, 0.28);
  border-radius: 7px;
  background: var(--em-pink-soft);
  color: var(--em-pink-strong);
  padding: 0 10px;
  box-sizing: border-box;
  font-size: 13px;
  white-space: nowrap;
}

.mood-chip span {
  font-size: 16px;
  line-height: 1;
}

.mood-chip strong {
  font-size: 12px;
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
  border-radius: 7px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
}

.header-action-btn:hover {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
}

.header-action-btn.is-pet-active {
  border-color: rgba(82, 119, 255, 0.42);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.header-action-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

:deep(.danger-menu-item) {
  color: #c43737;
}
</style>
