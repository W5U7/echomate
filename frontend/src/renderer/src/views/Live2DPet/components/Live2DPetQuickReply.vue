<template>
  <Transition name="quick-reply-fade">
    <form
      v-if="visible"
      ref="containerRef"
      class="quick-reply-hud"
      @pointerdown.stop
      @mousedown.stop
      @submit.prevent="handleSubmit"
    >
      <input
        ref="inputRef"
        v-model="draft"
        type="text"
        class="quick-reply-input"
        maxlength="1000"
        :disabled="sending"
        placeholder="快捷对 TA 说一句… (Enter)"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @blur="composing = false"
        @keydown="handleKeydown"
      />
      <button type="submit" class="quick-reply-send" :disabled="sending || !draft.trim()">
        {{ sending ? '...' : '发送' }}
      </button>
      <button
        type="button"
        class="quick-reply-close"
        aria-label="关闭快捷回复"
        title="关闭 (Esc)"
        @click="emit('close')"
      >
        ×
      </button>
    </form>
  </Transition>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'

const props = defineProps<{
  visible: boolean
  sending: boolean
}>()

const emit = defineEmits<{
  submit: [message: string]
  close: []
}>()

const containerRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const draft = ref('')
const composing = ref(false)

function getElement(): HTMLElement | null {
  return containerRef.value
}

function focus(): void {
  void nextTick(() => {
    inputRef.value?.focus()
  })
}

function clear(): void {
  draft.value = ''
  composing.value = false
}

function handleSubmit(): void {
  const message = draft.value.trim()
  if (!message || props.sending) return
  emit('submit', message)
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'Enter' && (composing.value || event.isComposing || event.keyCode === 229)) {
    event.preventDefault()
  }
}

watch(
  () => props.visible,
  (isVisible) => {
    composing.value = false
    if (isVisible) {
      focus()
    }
  }
)

defineExpose({ getElement, focus, clear })
</script>

<style scoped>
.quick-reply-hud {
  position: absolute;
  left: 50%;
  bottom: 10px;
  transform: translateX(-50%);
  z-index: 30;
  width: min(244px, calc(100vw - 16px));
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 6px;
  border: 1px solid rgba(82, 119, 255, 0.36);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.97);
  box-shadow: 0 10px 26px rgba(24, 34, 62, 0.2);
  box-sizing: border-box;
  user-select: text;
}

.quick-reply-input {
  flex: 1;
  min-width: 0;
  height: 26px;
  border: 0;
  outline: none;
  background: transparent;
  color: #182033;
  font-size: 12px;
  font-family: inherit;
  padding: 0 6px;
}

.quick-reply-send {
  flex: 0 0 auto;
  height: 24px;
  padding: 0 9px;
  border: 0;
  border-radius: 999px;
  background: #5277ff;
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  font-family: inherit;
  cursor: pointer;
}

.quick-reply-send:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.quick-reply-close {
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 999px;
  background: rgba(82, 119, 255, 0.1);
  color: #55617c;
  font-size: 14px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.quick-reply-fade-enter-active,
.quick-reply-fade-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.14s ease;
}

.quick-reply-fade-enter-from,
.quick-reply-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, 6px);
}
</style>
