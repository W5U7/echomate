<template>
  <header class="chat-header">
    <div class="chat-identity">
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
    </div>
    <div class="header-actions">
      <div class="history-switch" role="tablist" aria-label="history channel">
        <button
          v-for="option in historyChannelOptions"
          :key="option.value"
          type="button"
          class="history-switch-btn"
          :class="{ active: activeHistoryChannel === option.value }"
          :aria-selected="activeHistoryChannel === option.value"
          @click="emit('update:activeHistoryChannel', option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <div class="mood-chip" :title="`当前心情：${currentMood.label}`">
        <span>{{ currentMood.emoji }}</span>
        <strong>{{ currentMood.label }}</strong>
      </div>
      <button
        type="button"
        class="header-action-btn"
        :disabled="clearingMessages"
        :title="`显示 ${activeCharacter.name} 的 Live2D`"
        aria-label="显示 Live2D"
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
            <el-dropdown-item command="clearMessages" class="danger-menu-item">
              删除聊天记录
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

defineProps<{
  activeCharacter: CharacterItem
  activeHistoryChannel: ConversationChannel
  currentMood: ChatMood
  clearingMessages: boolean
}>()

const emit = defineEmits<{
  'update:activeHistoryChannel': [channel: ConversationChannel]
  showLive2D: []
  command: [command: string | number | object]
}>()

const historyChannelOptions: { value: ConversationChannel; label: string }[] = [
  { value: 'chat', label: '伙伴对话' },
  { value: 'live2d', label: 'Live2D' }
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
}

.history-switch-btn.active {
  background: var(--em-text);
  color: #ffffff;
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
  background: #ffffff;
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.header-action-btn:hover {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
}

.header-action-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

:deep(.danger-menu-item) {
  color: #c43737;
}
</style>
