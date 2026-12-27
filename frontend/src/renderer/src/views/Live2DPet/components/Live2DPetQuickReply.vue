<template>
  <Transition name="quick-reply-fade">
    <form
      v-if="visible"
      ref="containerRef"
      class="quick-reply-hud"
      :class="[
        { 'is-compact': isCompactLayout, 'is-micro': isMicroLayout },
        pixelStyle ? `style-${pixelStyle}` : ''
      ]"
      :style="hudStyle"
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue'

import type { Live2DPetViewportInsets } from '@shared/electronIpcContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

const COMPACT_VIEWPORT_WIDTH_PX = 220
const MICRO_VIEWPORT_WIDTH_PX = 130
const VIEWPORT_EDGE_PADDING_PX = 8

const props = withDefaults(
  defineProps<{
    visible: boolean
    sending: boolean
    scaleMultiplier?: number
    pixelStyle?: PixelPetStyle | null
    viewportInsets?: Live2DPetViewportInsets | null
  }>(),
  {
    scaleMultiplier: 1,
    pixelStyle: null,
    viewportInsets: null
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
const viewportHeight = ref<number>(typeof window !== 'undefined' ? window.innerHeight : 520)

const safeInsets = computed<Live2DPetViewportInsets>(() => ({
  left: Math.max(0, Math.round(props.viewportInsets?.left ?? 0)),
  right: Math.max(0, Math.round(props.viewportInsets?.right ?? 0)),
  top: Math.max(0, Math.round(props.viewportInsets?.top ?? 0)),
  bottom: Math.max(0, Math.round(props.viewportInsets?.bottom ?? 0))
}))

const effectiveViewportWidth = computed(() =>
  viewportWidth.value > 0
    ? Math.max(0, viewportWidth.value - safeInsets.value.left - safeInsets.value.right)
    : 0
)

const isMicroLayout = computed(
  () =>
    props.scaleMultiplier <= 0.25 ||
    (effectiveViewportWidth.value > 0 && effectiveViewportWidth.value < MICRO_VIEWPORT_WIDTH_PX)
)

const isCompactLayout = computed(
  () =>
    isMicroLayout.value ||
    props.scaleMultiplier <= 0.5 ||
    (effectiveViewportWidth.value > 0 && effectiveViewportWidth.value < COMPACT_VIEWPORT_WIDTH_PX)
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

const hudStyle = computed<CSSProperties>(() => {
  const {
    left: leftInset,
    right: rightInset,
    top: topInset,
    bottom: bottomInset
  } = safeInsets.value
  if (leftInset === 0 && rightInset === 0 && bottomInset === 0) {
    return {}
  }

  const basePad = isMicroLayout.value ? 3 : isCompactLayout.value ? 4 : 8
  const baseBottom = isMicroLayout.value ? 4 : isCompactLayout.value ? 6 : 10
  const leftPad = leftInset > 0 ? Math.max(basePad, leftInset + VIEWPORT_EDGE_PADDING_PX) : basePad
  const rightPad =
    rightInset > 0 ? Math.max(basePad, rightInset + VIEWPORT_EDGE_PADDING_PX) : basePad
  const offsetPx = (leftPad - rightPad) / 2
  const style: CSSProperties = {
    maxWidth: `calc(100% - ${leftPad + rightPad}px)`
  }
  if (offsetPx !== 0) {
    style.left = offsetPx > 0 ? `calc(50% + ${offsetPx}px)` : `calc(50% - ${Math.abs(offsetPx)}px)`
  }
  if (bottomInset > 0) {
    const rawBottom = Math.max(baseBottom, bottomInset + VIEWPORT_EDGE_PADDING_PX)
    const topFloor = topInset > 0 ? topInset + VIEWPORT_EDGE_PADDING_PX : 8
    const estimatedHudHeight = isMicroLayout.value ? 55 : isCompactLayout.value ? 62 : 40
    const maxBottom =
      viewportHeight.value > 0
        ? Math.max(baseBottom, viewportHeight.value - topFloor - estimatedHudHeight)
        : rawBottom
    style.bottom = `${Math.min(rawBottom, maxBottom)}px`
  }
  return style
})

function syncViewportWidth(): void {
  if (typeof window !== 'undefined') {
    viewportWidth.value = window.innerWidth
    viewportHeight.value = window.innerHeight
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
  --qr-bg: #fffdf8;
  --qr-border: #3d4d6b;
  --qr-border-focus: #2d5a9e;
  --qr-shadow: rgba(45, 62, 92, 0.2);
  --qr-shadow-focus: rgba(45, 90, 158, 0.28);
  --qr-text: #23344d;
  --qr-placeholder: rgba(61, 77, 107, 0.52);
  --qr-input-bg: rgba(61, 77, 107, 0.07);
  --qr-send-bg: #3b6ea8;
  --qr-send-bg-hover: #2f5c8f;
  --qr-send-text: #ffffff;
  --qr-chip-bg: rgba(61, 77, 107, 0.08);
  --qr-chip-bg-hover: rgba(61, 77, 107, 0.16);
  --qr-chip-border: rgba(61, 77, 107, 0.3);
  --qr-chip-text: #344a6e;
  --qr-close-bg: rgba(61, 77, 107, 0.1);
  --qr-close-bg-hover: rgba(61, 77, 107, 0.18);
  --qr-close-text: #4c5e7a;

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
  border: 2px solid var(--qr-border);
  border-radius: 12px;
  background: var(--qr-bg);
  background-clip: padding-box;
  box-shadow: 0 3px 0 var(--qr-shadow);
  box-sizing: border-box;
  user-select: text;
  transition:
    border-color 0.14s ease,
    box-shadow 0.14s ease;
}

.quick-reply-hud:focus-within {
  border-color: var(--qr-border-focus);
  box-shadow: 0 3px 0 var(--qr-shadow-focus);
}

/* Route A species themes for QuickReply HUD */
.quick-reply-hud.style-cat {
  --qr-bg: #fff9f0;
  --qr-border: #3b2830;
  --qr-border-focus: #c43d54;
  --qr-shadow: rgba(59, 40, 48, 0.2);
  --qr-shadow-focus: rgba(196, 61, 84, 0.26);
  --qr-text: #3b2830;
  --qr-placeholder: rgba(107, 75, 88, 0.58);
  --qr-input-bg: rgba(59, 40, 48, 0.06);
  --qr-send-bg: #d95f76;
  --qr-send-bg-hover: #c44a62;
  --qr-send-text: #ffffff;
  --qr-chip-bg: rgba(217, 95, 118, 0.1);
  --qr-chip-bg-hover: rgba(217, 95, 118, 0.18);
  --qr-chip-border: rgba(196, 61, 84, 0.36);
  --qr-chip-text: #a13a50;
  --qr-close-bg: rgba(59, 40, 48, 0.08);
  --qr-close-bg-hover: rgba(196, 61, 84, 0.14);
  --qr-close-text: #6b4b58;
}

.quick-reply-hud.style-dog {
  --qr-bg: #fffbf2;
  --qr-border: #8a5432;
  --qr-border-focus: #df8334;
  --qr-shadow: rgba(201, 126, 54, 0.26);
  --qr-shadow-focus: rgba(223, 131, 52, 0.32);
  --qr-text: #3d261c;
  --qr-placeholder: rgba(124, 81, 54, 0.56);
  --qr-input-bg: rgba(223, 131, 52, 0.09);
  --qr-send-bg: #df8334;
  --qr-send-bg-hover: #c96f22;
  --qr-send-text: #ffffff;
  --qr-chip-bg: rgba(63, 164, 136, 0.12);
  --qr-chip-bg-hover: rgba(63, 164, 136, 0.22);
  --qr-chip-border: rgba(63, 164, 136, 0.42);
  --qr-chip-text: #2c7a64;
  --qr-close-bg: rgba(138, 84, 50, 0.1);
  --qr-close-bg-hover: rgba(138, 84, 50, 0.18);
  --qr-close-text: #7c5136;
}

.quick-reply-hud.style-slime {
  --qr-bg: rgba(236, 250, 255, 0.96);
  --qr-border: #1e5b9e;
  --qr-border-focus: #2fa3f7;
  --qr-shadow: rgba(47, 163, 247, 0.26);
  --qr-shadow-focus: rgba(47, 163, 247, 0.34);
  --qr-text: #163973;
  --qr-placeholder: rgba(30, 91, 158, 0.52);
  --qr-input-bg: rgba(47, 163, 247, 0.1);
  --qr-send-bg: #2fa3f7;
  --qr-send-bg-hover: #1c8ee0;
  --qr-send-text: #ffffff;
  --qr-chip-bg: rgba(47, 163, 247, 0.12);
  --qr-chip-bg-hover: rgba(47, 163, 247, 0.22);
  --qr-chip-border: rgba(30, 91, 158, 0.34);
  --qr-chip-text: #1b65b0;
  --qr-close-bg: rgba(22, 57, 115, 0.09);
  --qr-close-bg-hover: rgba(47, 163, 247, 0.18);
  --qr-close-text: #2c5b99;
}

.quick-reply-hud.is-compact {
  bottom: 6px;
  width: min(228px, calc(100vw - 8px));
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  padding: 5px 6px;
  border-radius: 10px;
  box-shadow: 0 2px 0 var(--qr-shadow);
}

.quick-reply-hud.is-compact:focus-within {
  box-shadow: 0 2px 0 var(--qr-shadow-focus);
}

.quick-reply-hud.is-micro {
  bottom: 4px;
  width: calc(100vw - 6px);
  padding: 4px;
  gap: 3px;
  border-radius: 8px;
  box-shadow: 0 2px 0 var(--qr-shadow);
}

.quick-reply-input {
  flex: 1;
  min-width: 0;
  height: 26px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--qr-text);
  font-size: 12px;
  font-family: inherit;
  padding: 0 6px;
}

.quick-reply-input::placeholder {
  color: var(--qr-placeholder);
}

.quick-reply-hud.is-compact .quick-reply-input {
  width: 100%;
  flex: 0 0 auto;
  height: 24px;
  padding: 0 5px;
  border-radius: 6px;
  background: var(--qr-input-bg);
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
  border: 1px solid var(--qr-chip-border);
  border-radius: 7px;
  background: var(--qr-chip-bg);
  color: var(--qr-chip-text);
  font-size: 10px;
  font-weight: 700;
  font-family: inherit;
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.quick-reply-open-chat:hover {
  background: var(--qr-chip-bg-hover);
}

.quick-reply-hud.is-micro .quick-reply-open-chat {
  height: 18px;
  min-width: 18px;
  padding: 0 4px;
  border-radius: 6px;
}

.quick-reply-send {
  flex: 0 0 auto;
  height: 24px;
  padding: 0 9px;
  border: 0;
  border-radius: 8px;
  background: var(--qr-send-bg);
  color: var(--qr-send-text);
  font-size: 11px;
  font-weight: 700;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.quick-reply-send:not(:disabled):hover {
  background: var(--qr-send-bg-hover);
}

.quick-reply-hud.is-compact .quick-reply-send {
  height: 20px;
  padding: 0 7px;
  border-radius: 7px;
  font-size: 10px;
}

.quick-reply-hud.is-micro .quick-reply-send {
  height: 18px;
  padding: 0 5px;
  border-radius: 6px;
}

.quick-reply-send:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.quick-reply-close {
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 7px;
  background: var(--qr-close-bg);
  color: var(--qr-close-text);
  font-size: 14px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.quick-reply-close:hover {
  background: var(--qr-close-bg-hover);
}

.quick-reply-hud.is-compact .quick-reply-close {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  font-size: 12px;
}

.quick-reply-hud.is-micro .quick-reply-close {
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  border-radius: 5px;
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

@media (prefers-reduced-motion: reduce) {
  .quick-reply-hud,
  .quick-reply-open-chat,
  .quick-reply-send,
  .quick-reply-close,
  .quick-reply-fade-enter-active,
  .quick-reply-fade-leave-active {
    transition: none;
  }
}
</style>
