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

      <template v-for="entry in renderedMessages" :key="messageRenderKey(entry.message)">
        <div v-if="entry.dateDivider" class="date-divider" role="separator">
          <span>{{ entry.dateDivider }}</span>
        </div>

        <article
          class="msg-row"
          :data-message-id="entry.message.id"
          :class="[
            entry.message.sender_type === 1 ? 'user' : 'assistant',
            {
              'is-group-start': entry.isGroupStart,
              'is-group-end': entry.isGroupEnd,
              'is-jump-highlighted': highlightedMessageId === entry.message.id
            }
          ]"
        >
          <AvatarImage
            v-if="entry.isGroupEnd"
            class="message-avatar"
            :src="messageAvatarUrl(entry.message)"
            :name="messageAvatarName(entry.message)"
            :fallback="entry.message.sender_type === 1 ? 'U' : 'AI'"
          />
          <div v-else class="message-avatar-spacer" aria-hidden="true"></div>

          <div class="msg-stack">
            <div class="bubble-line">
              <div
                class="bubble"
                :class="{ 'is-failed': entry.message.deliveryStatus === 'failed' }"
              >
                <template v-if="entry.parsedUser">
                  <component
                    :is="entry.quotedTargetId !== null ? 'button' : 'div'"
                    v-if="entry.parsedUser.quoteLines.length"
                    :type="entry.quotedTargetId !== null ? 'button' : undefined"
                    class="user-quote-block"
                    :class="{ 'is-jumpable': entry.quotedTargetId !== null }"
                    :title="entry.quotedTargetId !== null ? '点击定位到原消息' : undefined"
                    @click="entry.quotedTargetId !== null && jumpToMessage(entry.quotedTargetId)"
                  >
                    <span class="user-quote-rail" aria-hidden="true"></span>
                    <div class="user-quote-body">
                      <span class="user-quote-head">
                        <svg
                          class="user-quote-icon"
                          viewBox="0 0 16 16"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M6.5 4.25 2.75 7.5l3.75 3.25M3.25 7.5h5.5a4.5 4.5 0 0 1 4.5 4.5v.25"
                            stroke="currentColor"
                            stroke-width="1.5"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                        <span>引用回复</span>
                      </span>
                      <span class="user-quote-text">
                        {{ entry.parsedUser.quoteLines.join(' ') }}
                      </span>
                    </div>
                  </component>
                  <p v-if="entry.parsedUser.body" class="bubble-plain">
                    {{ entry.parsedUser.body }}
                  </p>
                </template>
                <ChatMarkdownContent v-else :content="entry.message.content" />

                <div
                  v-if="entry.message.deliveryStatus === 'failed'"
                  class="failed-bar"
                  role="alert"
                >
                  <span class="failed-reason">{{ entry.message.deliveryError || '发送失败' }}</span>
                  <div class="failed-actions">
                    <button
                      type="button"
                      class="failed-action-btn primary"
                      @click="emit('retryMessage', entry.message.id)"
                    >
                      重试
                    </button>
                    <button
                      type="button"
                      class="failed-action-btn"
                      @click="emit('restoreMessage', entry.message.id)"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      class="failed-action-btn"
                      @click="emit('dismissMessage', entry.message.id)"
                    >
                      删除
                    </button>
                  </div>
                </div>
              </div>

              <div
                v-if="
                  entry.message.deliveryStatus !== 'sending' &&
                  entry.message.deliveryStatus !== 'failed'
                "
                class="bubble-hover-tools"
              >
                <button
                  type="button"
                  class="hover-tool-btn"
                  :class="{ copied: copiedMessageKey === messageRenderKey(entry.message) }"
                  :title="copiedMessageKey === messageRenderKey(entry.message) ? '已复制' : '复制'"
                  :aria-label="
                    copiedMessageKey === messageRenderKey(entry.message) ? '已复制' : '复制消息'
                  "
                  @click="copyMessage(entry.message)"
                >
                  <Check v-if="copiedMessageKey === messageRenderKey(entry.message)" />
                  <CopyDocument v-else />
                </button>
                <button
                  v-if="!isLive2DHistory"
                  type="button"
                  class="hover-tool-btn"
                  title="引用回复"
                  aria-label="引用消息"
                  @click="emit('quoteMessage', entry.message)"
                >
                  <ChatLineSquare />
                </button>
              </div>
            </div>

            <div
              v-if="entry.isGroupEnd || entry.message.deliveryStatus === 'sending'"
              class="bubble-meta"
            >
              <span class="bubble-time">{{ formatTime(entry.message.created_at) }}</span>
              <span v-if="entry.message.deliveryStatus === 'sending'" class="status-tag">
                发送中...
              </span>
            </div>
          </div>
        </article>
      </template>

      <article
        v-if="isThinking && !isLive2DHistory"
        class="msg-row assistant is-group-start is-group-end thinking-row"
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
import { computed, onBeforeUnmount, ref } from 'vue'
import { ChatLineSquare, Check, CopyDocument } from '@element-plus/icons-vue'
import { notify } from '@renderer/utils/uiFeedback'

import AvatarImage from '@renderer/components/AvatarImage.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import type { CharacterItem } from '@renderer/types/characterServiceType'

import ChatMarkdownContent from './ChatMarkdownContent.vue'
import {
  buildChatStreamRenderItems,
  findQuotedMessageTargetId,
  formatTime,
  messageRenderKey,
  parseUserQuotedMessage,
  type ChatMessageItem
} from '../presentation'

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
  quoteMessage: [message: ChatMessageItem]
}>()

const bodyRef = ref<HTMLElement | null>(null)
const copiedMessageKey = ref<string | null>(null)
const highlightedMessageId = ref<number | null>(null)
let copyResetTimer: ReturnType<typeof setTimeout> | null = null
let highlightResetTimer: ReturnType<typeof setTimeout> | null = null

const renderedMessages = computed(() =>
  buildChatStreamRenderItems(props.messages).map((entry) => {
    const parsedUser =
      entry.message.sender_type === 1 ? parseUserQuotedMessage(entry.message.content) : null
    const quotedTargetId =
      parsedUser && parsedUser.quoteLines.length
        ? findQuotedMessageTargetId(props.messages, entry.message.id, parsedUser.quoteLines)
        : null
    return {
      ...entry,
      parsedUser,
      quotedTargetId
    }
  })
)

function jumpToMessage(messageId: number): void {
  const container = bodyRef.value
  if (!container) return
  const target = container.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`)
  if (!target) return
  target.scrollIntoView({ behavior: 'smooth', block: 'center' })
  highlightedMessageId.value = messageId
  if (highlightResetTimer !== null) {
    clearTimeout(highlightResetTimer)
  }
  highlightResetTimer = setTimeout(() => {
    highlightedMessageId.value = null
    highlightResetTimer = null
  }, 1300)
}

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
    notify.error('复制失败，请手动选中复制')
  }
}

onBeforeUnmount(() => {
  if (copyResetTimer !== null) {
    clearTimeout(copyResetTimer)
    copyResetTimer = null
  }
  if (highlightResetTimer !== null) {
    clearTimeout(highlightResetTimer)
    highlightResetTimer = null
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
  padding: 16px 20px 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: var(--em-panel-soft);
}

.history-top-bar {
  display: flex;
  justify-content: center;
  margin-bottom: 6px;
}

.load-older-btn {
  height: 28px;
  padding: 0 13px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-pill);
  background: var(--em-panel);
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

.load-older-btn:hover {
  background: var(--em-accent-soft);
  border-color: color-mix(in srgb, var(--em-accent) 36%, transparent);
}

.load-older-btn:active {
  transform: scale(0.97);
}

.history-end-tip {
  color: var(--em-muted-2);
  font-size: 11px;
  padding: 2px 10px;
}

.date-divider {
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 10px 0 4px;
}

.date-divider span {
  padding: 3px 11px;
  border-radius: var(--em-radius-pill);
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 90%, transparent);
  color: var(--em-muted);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
  box-shadow: var(--em-shadow-xs);
}

:global(html[data-theme='dark']) .date-divider span {
  background: var(--em-panel);
  border-color: var(--em-border-strong);
  color: var(--em-text-soft);
}

.msg-row {
  display: flex;
  align-items: flex-end;
  gap: 9px;
  content-visibility: auto;
  contain-intrinsic-size: auto 76px;
  animation: bubble-appear var(--em-duration-normal) var(--em-ease-out);
}

.msg-row.is-group-start {
  margin-top: 10px;
}

.date-divider + .msg-row.is-group-start {
  margin-top: 4px;
}

.msg-row.user {
  flex-direction: row-reverse;
}

.msg-row.assistant {
  justify-content: flex-start;
}

.message-avatar,
.message-avatar-spacer {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
}

.message-avatar {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  display: grid;
  place-items: center;
  overflow: hidden;
  font-size: var(--em-font-xs);
  font-weight: 800;
  margin-bottom: 18px;
}

.thinking-row .message-avatar {
  margin-bottom: 0;
}

.msg-stack {
  min-width: 0;
  max-width: min(78%, 680px);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}

.msg-row.user .msg-stack {
  align-items: flex-end;
}

.bubble-line {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}

.msg-row.user .bubble-line {
  flex-direction: row-reverse;
}

.bubble {
  min-width: 0;
  padding: 10px 14px;
  border-radius: 16px;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

/* Directional organic bubble corners */
.msg-row.assistant.is-group-start.is-group-end .bubble {
  border-radius: 16px 16px 16px 5px;
}

.msg-row.assistant.is-group-start:not(.is-group-end) .bubble {
  border-radius: 16px 16px 16px 6px;
}

.msg-row.assistant:not(.is-group-start):not(.is-group-end) .bubble {
  border-radius: 6px 16px 16px 6px;
}

.msg-row.assistant:not(.is-group-start).is-group-end .bubble {
  border-radius: 6px 16px 16px 5px;
}

.msg-row.user.is-group-start.is-group-end .bubble {
  border-radius: 16px 16px 5px 16px;
}

.msg-row.user.is-group-start:not(.is-group-end) .bubble {
  border-radius: 16px 16px 6px 16px;
}

.msg-row.user:not(.is-group-start):not(.is-group-end) .bubble {
  border-radius: 16px 6px 6px 16px;
}

.msg-row.user:not(.is-group-start).is-group-end .bubble {
  border-radius: 16px 6px 5px 16px;
}

.msg-row.user .bubble {
  background: linear-gradient(135deg, rgba(82, 119, 255, 0.14), rgba(255, 111, 174, 0.12));
  border: 1px solid rgba(82, 119, 255, 0.24);
  color: var(--em-text);
  box-shadow: var(--em-shadow-xs);
}

:global(html[data-theme='dark']) .msg-row.user .bubble {
  background: linear-gradient(135deg, rgba(108, 142, 255, 0.28), rgba(167, 139, 250, 0.22));
  border-color: rgba(146, 173, 255, 0.36);
  color: var(--em-text);
}

.msg-row.assistant .bubble {
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  color: var(--em-text);
  box-shadow: var(--em-shadow-xs);
}

:global(html[data-theme='dark']) .msg-row.assistant .bubble {
  border-color: var(--em-border-strong);
}

.user-quote-block {
  width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: stretch;
  gap: 8px;
  margin-bottom: 8px;
  padding: 7px 10px 7px 8px;
  border: 1px solid color-mix(in srgb, var(--em-accent) 18%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--em-panel) 74%, transparent);
  color: var(--em-text-soft);
  text-align: left;
  font: inherit;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease;
}

.user-quote-block.is-jumpable {
  cursor: pointer;
}

.user-quote-block.is-jumpable:hover {
  background: color-mix(in srgb, var(--em-panel) 92%, var(--em-accent-soft) 8%);
  border-color: color-mix(in srgb, var(--em-accent) 34%, transparent);
}

.user-quote-block.is-jumpable:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 1px;
}

:global(html[data-theme='dark']) .user-quote-block {
  background: rgba(15, 19, 31, 0.42);
  border-color: rgba(146, 173, 255, 0.24);
  color: var(--em-text-soft);
}

:global(html[data-theme='dark']) .user-quote-block.is-jumpable:hover {
  background: rgba(15, 19, 31, 0.62);
  border-color: rgba(146, 173, 255, 0.44);
}

.user-quote-rail {
  flex: 0 0 3px;
  border-radius: var(--em-radius-pill);
  background: linear-gradient(180deg, var(--em-accent), var(--em-violet));
}

.user-quote-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.user-quote-head {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--em-accent-strong);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.25;
}

.user-quote-icon {
  width: 11px;
  height: 11px;
  flex: 0 0 auto;
}

.user-quote-text {
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--em-text-soft);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.msg-row.is-jump-highlighted .bubble {
  box-shadow:
    0 0 0 2px color-mix(in srgb, var(--em-accent) 55%, transparent),
    0 8px 22px rgba(82, 119, 255, 0.22);
}

.bubble-plain {
  margin: 0;
  font-size: var(--em-font-base);
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.58;
}

.bubble-hover-tools {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px;
  border-radius: var(--em-radius-sm);
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 94%, transparent);
  box-shadow: var(--em-shadow-xs);
  opacity: 0;
  transform: translateY(2px);
  pointer-events: none;
  transition:
    opacity var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

:global(html[data-theme='dark']) .bubble-hover-tools {
  border-color: var(--em-border-strong);
  background: var(--em-panel);
}

.msg-row:hover .bubble-hover-tools,
.msg-row:focus-within .bubble-hover-tools {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}

.hover-tool-btn {
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--em-radius-xs);
  background: transparent;
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.hover-tool-btn svg {
  width: 13px;
  height: 13px;
}

.hover-tool-btn:hover {
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.hover-tool-btn:active {
  transform: scale(0.92);
}

.hover-tool-btn.copied {
  color: var(--em-success);
}

.bubble-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px;
  min-height: 16px;
}

.bubble-meta .bubble-time {
  color: var(--em-muted-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.bubble-meta .status-tag {
  color: var(--em-accent-strong);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
}

.thinking-bubble {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
}

.typing-dots {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.typing-dots span {
  width: 6px;
  height: 6px;
  border-radius: var(--em-radius-pill);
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
  font-size: 12.5px;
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
  font-size: var(--em-font-xs);
}

.failed-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.failed-action-btn {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-xs);
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 2px 8px;
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease;
}

.failed-action-btn.primary {
  border-color: var(--em-danger);
  color: var(--em-danger);
}

.failed-action-btn:hover {
  background: var(--em-panel-soft);
}

.chat-body .chat-state {
  margin: auto;
  width: min(360px, 100%);
}

.chat-body .history-loading-tip {
  width: auto;
  max-width: 240px;
  margin-bottom: 4px;
}

@keyframes bubble-appear {
  from {
    opacity: 0;
    transform: translateY(4px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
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

@media (prefers-reduced-motion: reduce) {
  .msg-row,
  .typing-dots span {
    animation: none;
  }

  .load-older-btn:active,
  .hover-tool-btn:active {
    transform: none;
  }
}
</style>
