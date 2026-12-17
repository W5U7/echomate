<template>
  <div ref="bodyRef" class="chat-body" @scroll="emit('scroll')">
    <StateBlock
      v-if="loadingMessages"
      class="chat-state"
      title="正在加载会话"
      description="稍等片刻，正在同步当前伙伴的消息。"
      tone="loading"
    />
    <template v-else-if="messages.length || isThinking">
      <div v-if="messages.length" class="history-top-bar">
        <StateBlock
          v-if="loadingOlderMessages"
          class="history-loading-tip"
          title="正在加载更早消息"
          tone="loading"
          compact
        />
        <button
          v-else-if="hasMoreMessages"
          type="button"
          class="load-older-btn"
          @click="emit('loadOlder')"
        >
          {{ olderLoadFailed ? '重试加载更早消息' : '加载更早消息' }}
        </button>
        <span v-else class="history-end-tip">已加载全部消息</span>
      </div>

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
        <div class="bubble" :class="{ 'is-failed': message.deliveryStatus === 'failed' }">
          <p v-if="message.sender_type === 1" class="bubble-plain">{{ message.content }}</p>
          <ChatMarkdownContent v-else :content="message.content" />
          <div class="bubble-meta">
            <span>{{ formatTime(message.created_at) }}</span>
            <span v-if="message.deliveryStatus === 'sending'" class="status-tag">发送中...</span>
            <div
              v-if="message.deliveryStatus !== 'sending' && message.deliveryStatus !== 'failed'"
              class="bubble-actions"
            >
              <button type="button" class="bubble-action-btn" @click="copyMessage(message)">
                {{ copiedMessageKey === messageRenderKey(message) ? '已复制' : '复制' }}
              </button>
              <button
                v-if="!isLive2DHistory"
                type="button"
                class="bubble-action-btn"
                @click="emit('quoteMessage', message.content)"
              >
                引用
              </button>
            </div>
          </div>
          <div v-if="message.deliveryStatus === 'failed'" class="failed-bar" role="alert">
            <span class="failed-reason">{{ message.deliveryError || '发送失败' }}</span>
            <div class="failed-actions">
              <button
                type="button"
                class="failed-action-btn primary"
                @click="emit('retryMessage', message.id)"
              >
                重试
              </button>
              <button
                type="button"
                class="failed-action-btn"
                @click="emit('restoreMessage', message.id)"
              >
                编辑
              </button>
              <button
                type="button"
                class="failed-action-btn"
                @click="emit('dismissMessage', message.id)"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      </article>

      <article
        v-if="isThinking && !isLive2DHistory"
        class="msg-row assistant thinking-row"
        role="status"
        aria-live="polite"
      >
        <AvatarImage
          class="message-avatar"
          :src="activeCharacter.avatar_url"
          :name="activeCharacter.name"
          fallback="AI"
        />
        <div class="bubble thinking-bubble">
          <div class="typing-dots" aria-hidden="true">
            <span></span>
            <span></span>
            <span></span>
          </div>
          <span class="thinking-label">{{ activeCharacter.name }} 正在思考...</span>
        </div>
      </article>
    </template>
    <StateBlock
      v-else
      class="chat-state"
      :title="isLive2DHistory ? '暂无桌宠记录' : '还没有消息'"
      :description="isLive2DHistory ? '桌宠事件生成后会出现在这里。' : '从下方输入框发送第一句话。'"
    />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import AvatarImage from '@renderer/components/AvatarImage.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import type { CharacterItem } from '@renderer/types/characterServiceType'

import ChatMarkdownContent from './ChatMarkdownContent.vue'
import { formatTime, messageRenderKey, type ChatMessageItem } from '../presentation'

const props = withDefaults(
  defineProps<{
    messages: ChatMessageItem[]
    loadingMessages: boolean
    loadingOlderMessages: boolean
    hasMoreMessages?: boolean
    olderLoadFailed?: boolean
    isThinking?: boolean
    isLive2DHistory: boolean
    currentUser: UserMeResponse | null
    activeCharacter: CharacterItem
  }>(),
  {
    hasMoreMessages: false,
    olderLoadFailed: false,
    isThinking: false
  }
)

const emit = defineEmits<{
  scroll: []
  loadOlder: []
  retryMessage: [tempId: number]
  restoreMessage: [tempId: number]
  dismissMessage: [tempId: number]
  quoteMessage: [content: string]
}>()

const bodyRef = ref<HTMLElement | null>(null)
const copiedMessageKey = ref<string | null>(null)
let copyResetTimer: ReturnType<typeof setTimeout> | null = null

function getScrollElement(): HTMLElement | null {
  return bodyRef.value
}

async function copyMessage(message: ChatMessageItem): Promise<void> {
  try {
    await navigator.clipboard.writeText(message.content)
    copiedMessageKey.value = messageRenderKey(message)
    if (copyResetTimer !== null) {
      clearTimeout(copyResetTimer)
    }
    copyResetTimer = setTimeout(() => {
      copiedMessageKey.value = null
      copyResetTimer = null
    }, 1600)
  } catch {
    ElMessage.error('复制失败，请手动选中复制')
  }
}

onBeforeUnmount(() => {
  if (copyResetTimer !== null) {
    clearTimeout(copyResetTimer)
    copyResetTimer = null
  }
})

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
  background: var(--em-panel-soft);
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

.history-top-bar {
  display: flex;
  justify-content: center;
  margin-bottom: 4px;
}

.load-older-btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--em-border);
  border-radius: 999px;
  background: var(--em-panel);
  color: var(--em-accent-strong);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease;
}

.load-older-btn:hover {
  background: var(--em-accent-soft);
  border-color: rgba(82, 119, 255, 0.35);
}

.history-end-tip {
  color: var(--em-muted-2);
  font-size: 11px;
  padding: 2px 10px;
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
  color: var(--em-text);
}

.msg-row.assistant .bubble {
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  color: var(--em-text-soft);
}

.thinking-bubble {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
}

.typing-dots {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.typing-dots span {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--em-accent);
  animation: typing-dot-bounce 1.2s ease-in-out infinite;
}

.typing-dots span:nth-child(2) {
  animation-delay: 0.16s;
}

.typing-dots span:nth-child(3) {
  animation-delay: 0.32s;
}

.thinking-label {
  color: var(--em-muted);
  font-size: 12px;
}

@keyframes typing-dot-bounce {
  0%,
  80%,
  100% {
    opacity: 0.35;
    transform: translateY(0);
  }

  40% {
    opacity: 1;
    transform: translateY(-3px);
  }
}

.bubble-plain {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.55;
}

.bubble-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
}

.bubble-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  opacity: 0;
  transition: opacity 0.14s ease;
}

.msg-row:hover .bubble-actions,
.msg-row:focus-within .bubble-actions {
  opacity: 1;
}

.bubble-action-btn {
  border: 1px solid var(--em-border);
  border-radius: 5px;
  background: var(--em-panel);
  color: var(--em-muted);
  padding: 1px 6px;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.bubble-action-btn:hover {
  border-color: rgba(82, 119, 255, 0.34);
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.bubble-meta span {
  display: inline-block;
  color: var(--em-muted-2);
  font-size: 11px;
}

.status-tag {
  color: var(--em-accent-strong);
}

.bubble.is-failed {
  border: 1px solid var(--em-danger-border);
  background: var(--em-danger-soft);
}

.failed-bar {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--em-danger-border);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.failed-reason {
  color: var(--em-danger);
  font-size: 12px;
}

.failed-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.failed-action-btn {
  border: 1px solid var(--em-border);
  border-radius: 6px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 2px 8px;
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.failed-action-btn.primary {
  border-color: var(--em-danger);
  color: var(--em-danger);
}

.failed-action-btn:hover {
  background: var(--em-panel-soft);
}

.chat-state {
  align-self: start;
}

.history-loading-tip {
  max-width: 240px;
  margin-bottom: 4px;
}
</style>
