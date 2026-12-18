<template>
  <footer class="chat-input">
    <div class="input-box">
      <textarea
        ref="textareaRef"
        :value="modelValue"
        rows="1"
        :maxlength="maxLength"
        :disabled="disabled"
        aria-label="输入消息"
        placeholder="输入消息（Enter 发送，Shift + Enter 换行）"
        @input="handleInput"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown="handleKeydown"
      ></textarea>
      <span
        v-if="showCounter"
        class="char-counter"
        :class="{ limit: modelValue.length >= maxLength }"
      >
        {{ modelValue.length }}/{{ maxLength }}
      </span>
    </div>
    <button type="button" class="send-btn" :disabled="disabled || !canSend" @click="emit('send')">
      {{ pending ? '发送中' : '发送' }}
    </button>
  </footer>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'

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
  const nextHeight = Math.min(Math.max(el.scrollHeight, 42), 144)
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
  border-top: 1px solid var(--em-border);
  padding: 12px;
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: end;
  gap: 8px;
  background: var(--em-panel);
}

.input-box {
  position: relative;
  min-width: 0;
}

.chat-input textarea {
  display: block;
  width: 100%;
  min-height: 42px;
  max-height: 144px;
  resize: none;
  overflow-y: auto;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  padding: 10px 12px;
  outline: none;
  font-size: 14px;
  line-height: 1.45;
  font-family: inherit;
  color: var(--em-text);
  background: var(--em-panel);
  box-sizing: border-box;
}

.chat-input textarea:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.char-counter {
  position: absolute;
  right: 10px;
  bottom: 6px;
  font-size: 11px;
  color: var(--em-muted);
  background: var(--em-panel);
  padding: 0 4px;
  border-radius: 4px;
  pointer-events: none;
}

.char-counter.limit {
  color: var(--em-danger);
  font-weight: 700;
}

.send-btn {
  border: 0;
  width: 76px;
  height: 42px;
  border-radius: 8px;
  background: var(--em-accent);
  color: #ffffff;
  font-weight: 700;
  cursor: pointer;
}

.send-btn:hover:not(:disabled) {
  background: var(--em-accent-strong);
}

.send-btn:disabled,
.chat-input textarea:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}
</style>
