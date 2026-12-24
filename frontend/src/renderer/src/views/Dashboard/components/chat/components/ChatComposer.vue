<template>
  <footer class="chat-input">
    <div
      class="composer-shell"
      :class="{ 'is-disabled': disabled, 'has-context': hasActiveContext }"
    >
      <Transition name="quote-dock-fade">
        <div v-if="hasActiveContext" class="composer-quote-dock">
          <div v-if="proactiveAnchor" class="composer-quote-card is-proactive">
            <span class="quote-rail" aria-hidden="true"></span>
            <div class="quote-card-body">
              <div class="quote-card-meta">
                <span class="quote-badge-dot" aria-hidden="true"></span>
                <span class="quote-card-label">{{ proactiveAnchorLabel }}</span>
              </div>
              <p class="quote-card-text">{{ proactiveAnchor.bubbleText }}</p>
            </div>
            <button
              type="button"
              class="quote-card-dismiss"
              :aria-label="`取消${proactiveAnchorLabel}引用`"
              title="取消引用 (Esc)"
              @click="handleClearProactiveAnchor"
            >
              <Close />
            </button>
          </div>

          <div v-if="quotedMessage" class="composer-quote-card">
            <span class="quote-rail" aria-hidden="true"></span>
            <div class="quote-card-body">
              <div class="quote-card-meta">
                <svg class="quote-reply-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M6.5 4.25 2.75 7.5l3.75 3.25M3.25 7.5h5.5a4.5 4.5 0 0 1 4.5 4.5v.25"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
                <span class="quote-card-label">回复 {{ quotedMessage.senderLabel }}</span>
              </div>
              <p class="quote-card-text">{{ quotedMessage.snippet }}</p>
            </div>
            <button
              type="button"
              class="quote-card-dismiss"
              aria-label="取消引用"
              title="取消引用 (Esc)"
              @click="handleClearQuote"
            >
              <Close />
            </button>
          </div>
        </div>
      </Transition>

      <textarea
        ref="textareaRef"
        :value="modelValue"
        rows="1"
        :maxlength="maxLength"
        :disabled="disabled"
        aria-label="输入消息"
        :placeholder="textareaPlaceholder"
        @input="handleInput"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown="handleKeydown"
      ></textarea>
      <div class="composer-bar">
        <div class="composer-hints">
          <span class="shortcut-hint">{{ shortcutHintText }}</span>
          <span
            v-if="showCounter"
            class="char-counter"
            :class="{ limit: effectiveLength >= maxLength }"
          >
            {{ effectiveLength }}/{{ maxLength }}
          </span>
        </div>
        <button
          type="button"
          class="send-btn"
          :class="{ ready: !disabled && canSend }"
          :disabled="disabled || !canSend"
          @click="emit('send')"
        >
          <Promotion class="send-icon" aria-hidden="true" />
          <span>{{ pending ? '发送中' : '发送' }}</span>
        </button>
      </div>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Close, Promotion } from '@element-plus/icons-vue'
import type { ProactiveContextAnchor } from '@shared/electronIpcContract'

import { MAX_CHAT_MESSAGE_LENGTH } from '../composables/useChatComposer'
import type { ChatQuoteDraft } from '../presentation'

const props = withDefaults(
  defineProps<{
    modelValue: string
    disabled: boolean
    pending: boolean
    maxLength?: number
    quotedMessage?: ChatQuoteDraft | null
    proactiveAnchor?: ProactiveContextAnchor | null
  }>(),
  {
    maxLength: MAX_CHAT_MESSAGE_LENGTH,
    quotedMessage: null,
    proactiveAnchor: null
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  send: []
  clearQuote: []
  clearProactiveAnchor: []
}>()

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const composing = ref(false)

const hasActiveContext = computed(() => Boolean(props.quotedMessage || props.proactiveAnchor))
const proactiveAnchorLabel = computed(() => {
  const anchor = props.proactiveAnchor
  if (!anchor) return ''
  if (anchor.observationId?.trim()) return '桌宠屏幕提示'
  if (!anchor.interactionId?.trim() && anchor.topicTag?.trim().toLowerCase() === 'quick_reply') {
    return '桌宠快捷回复'
  }
  return '桌宠主动消息'
})
const canSend = computed(() => props.modelValue.trim().length > 0)
const effectiveLength = computed(() => {
  const quoteOverhead = props.quotedMessage ? props.quotedMessage.snippet.trim().length + 4 : 0
  return props.modelValue.length + quoteOverhead
})
const showCounter = computed(() => effectiveLength.value >= Math.floor(props.maxLength * 0.9))
const textareaPlaceholder = computed(() =>
  props.quotedMessage ? `回复 ${props.quotedMessage.senderLabel}…` : '说点什么吧…'
)
const shortcutHintText = computed(() =>
  hasActiveContext.value
    ? 'Enter 发送 · Shift+Enter 换行 · Esc 取消引用'
    : 'Enter 发送 · Shift+Enter 换行'
)

function syncTextareaHeight(): void {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  const nextHeight = Math.min(Math.max(el.scrollHeight, 40), 148)
  el.style.height = `${nextHeight}px`
}

function handleInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLTextAreaElement).value)
  syncTextareaHeight()
}

function handleClearQuote(): void {
  emit('clearQuote')
  textareaRef.value?.focus()
}

function handleClearProactiveAnchor(): void {
  emit('clearProactiveAnchor')
  textareaRef.value?.focus()
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && !composing.value && !event.isComposing) {
    if (props.quotedMessage) {
      event.preventDefault()
      emit('clearQuote')
      return
    }
    if (props.proactiveAnchor) {
      event.preventDefault()
      emit('clearProactiveAnchor')
      return
    }
  }
  if (event.key !== 'Enter') return
  if (event.shiftKey) return
  if (composing.value || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (!props.disabled && canSend.value) {
    emit('send')
  }
}

watch(
  () => props.modelValue,
  () => {
    void nextTick(syncTextareaHeight)
  }
)

onMounted(() => {
  syncTextareaHeight()
})

function focus(): void {
  textareaRef.value?.focus()
}

defineExpose({ focus })
</script>

<style scoped>
.chat-input {
  flex-shrink: 0;
  padding: 6px 18px 16px;
  background: var(--em-panel-soft);
}

.composer-shell {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  box-shadow: var(--em-shadow-card);
  display: flex;
  flex-direction: column;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.composer-shell:hover:not(.is-disabled) {
  border-color: var(--em-border-strong);
}

.composer-shell:focus-within:not(.is-disabled) {
  border-color: var(--em-accent);
  box-shadow:
    0 0 0 3px rgba(82, 119, 255, 0.14),
    var(--em-shadow-card);
}

:global(html[data-theme='dark']) .composer-shell:focus-within:not(.is-disabled) {
  box-shadow:
    0 0 0 3px rgba(108, 142, 255, 0.22),
    var(--em-shadow-card);
}

.composer-shell.is-disabled {
  opacity: 0.72;
}

.composer-quote-dock {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px 10px 0;
}

.composer-quote-card {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 7px 8px 7px 10px;
  border-radius: var(--em-radius-sm);
  border: 1px solid color-mix(in srgb, var(--em-border) 82%, var(--em-accent) 18%);
  background: color-mix(in srgb, var(--em-panel-soft) 84%, var(--em-accent-soft) 16%);
  min-width: 0;
}

:global(html[data-theme='dark']) .composer-quote-card {
  border-color: color-mix(in srgb, var(--em-border-strong) 78%, var(--em-accent) 22%);
  background: color-mix(in srgb, var(--em-panel-soft) 88%, var(--em-accent) 12%);
}

.composer-quote-card.is-proactive {
  border-color: color-mix(in srgb, var(--em-border) 76%, var(--em-pink) 24%);
  background: color-mix(in srgb, var(--em-panel-soft) 82%, var(--em-pink-soft) 18%);
}

:global(html[data-theme='dark']) .composer-quote-card.is-proactive {
  border-color: color-mix(in srgb, var(--em-border-strong) 74%, var(--em-pink) 26%);
  background: color-mix(in srgb, var(--em-panel-soft) 88%, var(--em-pink) 12%);
}

.quote-rail {
  flex: 0 0 3px;
  align-self: stretch;
  min-height: 30px;
  border-radius: var(--em-radius-pill);
  background: linear-gradient(180deg, var(--em-accent), var(--em-violet));
}

.composer-quote-card.is-proactive .quote-rail {
  background: linear-gradient(180deg, var(--em-pink), var(--em-accent));
}

.quote-card-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.quote-card-meta {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--em-accent-strong);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.3;
}

.composer-quote-card.is-proactive .quote-card-meta {
  color: var(--em-pink-strong);
}

.quote-reply-icon {
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
}

.quote-badge-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: var(--em-radius-pill);
  background: var(--em-pink);
}

.quote-card-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quote-card-text {
  margin: 0;
  color: var(--em-text-soft);
  font-size: 12.5px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.quote-card-dismiss {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  margin: -1px -2px 0 0;
  padding: 0;
  border: 0;
  border-radius: var(--em-radius-pill);
  background: transparent;
  color: var(--em-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.quote-card-dismiss svg {
  width: 13px;
  height: 13px;
}

.quote-card-dismiss:hover {
  background: color-mix(in srgb, var(--em-accent) 14%, transparent);
  color: var(--em-text);
}

.composer-quote-card.is-proactive .quote-card-dismiss:hover {
  background: color-mix(in srgb, var(--em-pink) 16%, transparent);
}

.quote-card-dismiss:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 1px;
}

.quote-dock-fade-enter-active,
.quote-dock-fade-leave-active {
  transition:
    opacity var(--em-duration-fast) ease,
    transform var(--em-duration-fast) var(--em-ease-out);
}

.quote-dock-fade-enter-from,
.quote-dock-fade-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

.composer-shell textarea {
  display: block;
  width: 100%;
  min-height: 40px;
  max-height: 148px;
  resize: none;
  overflow-y: auto;
  border: 0;
  padding: 12px 15px 4px;
  outline: none;
  font-size: var(--em-font-base);
  line-height: 1.55;
  font-family: inherit;
  color: var(--em-text);
  background: transparent;
  box-sizing: border-box;
}

.composer-shell.has-context textarea {
  padding-top: 9px;
}

.composer-shell textarea::placeholder {
  color: var(--em-muted-2);
}

.composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px 9px 15px;
}

.composer-hints {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.shortcut-hint {
  color: var(--em-muted-2);
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.char-counter {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--em-muted);
  background: var(--em-panel-soft);
  border: 1px solid var(--em-border);
  padding: 1px 6px;
  border-radius: var(--em-radius-pill);
}

.char-counter.limit {
  color: var(--em-danger);
  border-color: var(--em-danger-border);
  background: var(--em-danger-soft);
  font-weight: 700;
}

.send-btn {
  flex: 0 0 auto;
  border: 0;
  height: 34px;
  padding: 0 14px;
  border-radius: var(--em-radius-sm);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: var(--em-panel-soft);
  color: var(--em-muted-2);
  font-size: var(--em-font-sm);
  font-weight: 700;
  cursor: not-allowed;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease,
    filter var(--em-duration-fast) ease;
}

.send-btn.ready {
  background: linear-gradient(135deg, var(--em-accent), var(--em-violet));
  color: #ffffff;
  cursor: pointer;
  box-shadow: 0 6px 16px rgba(82, 119, 255, 0.26);
}

.send-btn.ready:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
  box-shadow: 0 9px 20px rgba(82, 119, 255, 0.34);
}

.send-btn.ready:active:not(:disabled) {
  transform: translateY(0) scale(0.97);
}

.send-icon {
  width: 14px;
  height: 14px;
}

.composer-shell textarea:disabled {
  cursor: not-allowed;
}

@media (max-width: 560px) {
  .shortcut-hint {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .quote-dock-fade-enter-active,
  .quote-dock-fade-leave-active {
    transition: none;
  }

  .send-btn.ready:hover:not(:disabled),
  .send-btn.ready:active:not(:disabled) {
    transform: none;
  }
}
</style>
