<template>
  <Transition name="quick-reply-fade">
    <form
      v-if="visible"
      ref="containerRef"
      class="quick-reply-hud"
      :class="{ 'is-compact': isCompactLayout, 'is-micro': isMicroLayout }"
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
        :placeholder="inputPlaceholder"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @blur="composing = false"
        @keydown="handleKeydown"
      />
      <div class="quick-reply-actions">
        <button
          v-if="isCompactLayout"
          type="button"
          class="quick-reply-open-chat"
          aria-label="在主窗口输入"
          title="在主窗口打开完整聊天"
          @click="emit('openChat')"
        >
          {{ isMicroLayout ? '↗' : '主窗 ↗' }}
        </button>
        <button type="submit" class="quick-reply-send" :disabled="sending || !draft.trim()">
          {{ sendLabel }}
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
      </div>
    </form>
  </Transition>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const COMPACT_VIEWPORT_WIDTH_PX = 220
const MICRO_VIEWPORT_WIDTH_PX = 130

const props = withDefaults(
  defineProps<{
    visible: boolean
    sending: boolean
    scaleMultiplier?: number
  }>(),
  {
    scaleMultiplier: 1
  }
)

const emit = defineEmits<{
  submit: [message: string]
  close: []
  openChat: []
}>()

const containerRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const draft = ref('')
const composing = ref(false)
const viewportWidth = ref<number>(typeof window !== 'undefined' ? window.innerWidth : 360)

const isMicroLayout = computed(
  () =>
    props.scaleMultiplier <= 0.25 ||
    (viewportWidth.value > 0 && viewportWidth.value < MICRO_VIEWPORT_WIDTH_PX)
)

const isCompactLayout = computed(
  () =>
    isMicroLayout.value ||
    props.scaleMultiplier <= 0.5 ||
    (viewportWidth.value > 0 && viewportWidth.value < COMPACT_VIEWPORT_WIDTH_PX)
)

const inputPlaceholder = computed(() => {
  if (isMicroLayout.value) return '说一句…'
  if (isCompactLayout.value) return '对 TA 说一句…'
  return '快捷对 TA 说一句… (Enter)'
})

const sendLabel = computed(() => {
  if (props.sending) return '...'
  return isMicroLayout.value ? '发' : '发送'
})

function syncViewportWidth(): void {
  if (typeof window !== 'undefined') {
    viewportWidth.value = window.innerWidth
  }
}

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
      syncViewportWidth()
      focus()
    }
  }
)

onMounted(() => {
  syncViewportWidth()
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncViewportWidth)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', syncViewportWidth)
  }
})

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

.quick-reply-hud.is-compact {
  bottom: 6px;
  width: min(228px, calc(100vw - 8px));
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  padding: 5px 6px;
  border-radius: 12px;
}

.quick-reply-hud.is-micro {
  bottom: 4px;
  width: calc(100vw - 6px);
  padding: 4px;
  gap: 3px;
  border-radius: 10px;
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

.quick-reply-hud.is-compact .quick-reply-input {
  width: 100%;
  flex: 0 0 auto;
  height: 24px;
  padding: 0 5px;
  border-radius: 7px;
  background: rgba(82, 119, 255, 0.06);
  box-sizing: border-box;
  font-size: 11px;
}

.quick-reply-hud.is-micro .quick-reply-input {
  height: 22px;
  padding: 0 4px;
  font-size: 11px;
}

.quick-reply-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 5px;
}

.quick-reply-hud.is-compact .quick-reply-actions {
  justify-content: flex-end;
  gap: 4px;
}

.quick-reply-hud.is-micro .quick-reply-actions {
  gap: 2px;
}

.quick-reply-open-chat {
  margin-right: auto;
  height: 20px;
  padding: 0 6px;
  border: 1px solid rgba(82, 119, 255, 0.28);
  border-radius: 999px;
  background: rgba(82, 119, 255, 0.08);
  color: #3657c9;
  font-size: 10px;
  font-weight: 700;
  font-family: inherit;
  line-height: 1;
  cursor: pointer;
}

.quick-reply-hud.is-micro .quick-reply-open-chat {
  height: 18px;
  min-width: 18px;
  padding: 0 4px;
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

.quick-reply-hud.is-compact .quick-reply-send {
  height: 20px;
  padding: 0 7px;
  font-size: 10px;
}

.quick-reply-hud.is-micro .quick-reply-send {
  height: 18px;
  padding: 0 5px;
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

.quick-reply-hud.is-compact .quick-reply-close {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  font-size: 12px;
}

.quick-reply-hud.is-micro .quick-reply-close {
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  font-size: 11px;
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
