<template>
  <footer class="chat-input">
    <div class="composer-shell" :class="{ 'is-disabled': disabled }">
      <textarea
        ref="textareaRef"
        :value="modelValue"
        rows="1"
        :maxlength="maxLength"
        :disabled="disabled"
        aria-label="输入消息"
        placeholder="说点什么吧…"
        @input="handleInput"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown="handleKeydown"
      ></textarea>
      <div class="composer-bar">
        <div class="composer-hints">
          <span class="shortcut-hint">Enter 发送 · Shift+Enter 换行</span>
          <span
            v-if="showCounter"
            class="char-counter"
            :class="{ limit: modelValue.length >= maxLength }"
          >
            {{ modelValue.length }}/{{ maxLength }}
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
import { Promotion } from '@element-plus/icons-vue'

import { MAX_CHAT_MESSAGE_LENGTH } from '../composables/useChatComposer'

const props = withDefaults(
  defineProps<{
    modelValue: string
    disabled: boolean
    pending: boolean
    maxLength?: number
  }>(),
  {
    maxLength: MAX_CHAT_MESSAGE_LENGTH
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  send: []
}>()

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const composing = ref(false)

const canSend = computed(() => props.modelValue.trim().length > 0)
const showCounter = computed(() => props.modelValue.length >= Math.floor(props.maxLength * 0.9))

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

function handleKeydown(event: KeyboardEvent): void {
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
  .send-btn.ready:hover:not(:disabled),
  .send-btn.ready:active:not(:disabled) {
    transform: none;
  }
}
</style>
