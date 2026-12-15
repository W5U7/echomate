<template>
  <div ref="bodyRef" class="chat-body" @scroll="emit('scroll')">
    <StateBlock
      v-if="loadingMessages"
      class="chat-state"
      title="正在加载会话"
      description="稍等片刻，正在同步当前伙伴的消息。"
      tone="loading"
    />
    <template v-else-if="messages.length">
      <StateBlock
        v-if="loadingOlderMessages"
        class="history-loading-tip"
        title="正在加载更早消息"
        tone="loading"
        compact
      />
      <article
        v-for="message in messages"
        :key="messageRenderKey(message)"
        class="msg-row"
        :class="message.sender_type === 1 ? 'user' : 'assistant'"
      >
        <AvatarImage
          class="message-avatar"
          :src="messageAvatarUrl(message)"
          :name="messageAvatarName(message)"
          :fallback="message.sender_type === 1 ? 'U' : 'AI'"
        />
        <div class="bubble">
          <p>{{ message.content }}</p>
          <span>{{ formatTime(message.created_at) }}</span>
        </div>
      </article>
    </template>
    <StateBlock
      v-else
      class="chat-state"
      :title="isLive2DHistory ? '暂无 Live2D 记录' : '还没有消息'"
      :description="isLive2DHistory ? '桌宠事件生成后会出现在这里。' : '从下方输入框发送第一句话。'"
    />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import AvatarImage from '@renderer/components/AvatarImage.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import type { CharacterItem } from '@renderer/types/characterServiceType'

import { formatTime, messageRenderKey, type ChatMessageItem } from '../presentation'

const props = defineProps<{
  messages: ChatMessageItem[]
  loadingMessages: boolean
  loadingOlderMessages: boolean
  isLive2DHistory: boolean
  currentUser: UserMeResponse | null
  activeCharacter: CharacterItem
}>()

const emit = defineEmits<{
  scroll: []
}>()

const bodyRef = ref<HTMLElement | null>(null)

function getScrollElement(): HTMLElement | null {
  return bodyRef.value
}

function messageAvatarUrl(message: ChatMessageItem): string {
  const value =
    message.sender_type === 1 ? props.currentUser?.avatar_url : props.activeCharacter.avatar_url
  return value?.trim() || ''
}

function messageAvatarName(message: ChatMessageItem): string {
  if (message.sender_type === 1) {
    return props.currentUser?.nickname || props.currentUser?.account || ''
  }
  return props.activeCharacter.name
}

defineExpose({ getScrollElement })
</script>

<style scoped>
.chat-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 18px;
  display: grid;
  gap: 12px;
  align-content: start;
  background: #fbfcff;
}

.chat-body::-webkit-scrollbar {
  width: 8px;
}

.chat-body::-webkit-scrollbar-thumb {
  background: #c5d0ea;
  border-radius: 999px;
}

.chat-body::-webkit-scrollbar-track {
  background: transparent;
}

.msg-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.msg-row.user {
  flex-direction: row-reverse;
}

.msg-row.assistant {
  justify-content: flex-start;
}

.message-avatar {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  border: 1px solid var(--em-border);
  border-radius: 9px;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  display: grid;
  place-items: center;
  overflow: hidden;
  font-size: 12px;
  font-weight: 800;
}

.bubble {
  max-width: min(78%, 700px);
  border-radius: 10px;
  padding: 10px 12px;
}

.msg-row.user .bubble {
  background: linear-gradient(135deg, var(--em-accent-soft), var(--em-pink-soft));
  color: #25325f;
}

.msg-row.assistant .bubble {
  background: #ffffff;
  border: 1px solid var(--em-border);
  color: var(--em-text-soft);
}

.bubble p {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.55;
}

.bubble span {
  display: block;
  margin-top: 6px;
  color: var(--em-muted-2);
  font-size: 11px;
}

.chat-state {
  align-self: start;
}

.history-loading-tip {
  margin-bottom: 4px;
}
</style>
