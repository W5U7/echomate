<template>
  <div
    v-if="visible"
    ref="elementRef"
    class="pet-bubble"
    :class="{ 'is-error': tone === 'error', 'is-compact': isCompact }"
    :style="bubbleStyle"
    title="点击气泡打开聊天"
    @mouseenter="emit('hoverChange', true)"
    @mouseleave="emit('hoverChange', false)"
    @pointerdown="emit('bubblePointerDown', $event)"
    @contextmenu.prevent.stop="emit('bubbleContextMenu', $event)"
  >
    <button
      type="button"
      class="bubble-close-btn"
      aria-label="关闭气泡"
      title="关闭"
      @pointerdown.stop
      @click.stop="emit('dismiss')"
    >
      ×
    </button>
    <p>{{ text }}</p>
    <span v-if="!isCompact && text !== '...'" class="bubble-reply-hint">点击打开对话 ↗</span>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue'

import type { Live2DPetBubbleTone } from '../composables/useLive2DPetBubble'

const TOP_FLOOR_PX = 10
const COMPACT_THRESHOLD_PX = 120

const props = withDefaults(
  defineProps<{
    visible: boolean
    text: string
    tone: Live2DPetBubbleTone
    maxBottomPx?: number | null
  }>(),
  {
    maxBottomPx: null
  }
)

const emit = defineEmits<{
  hoverChange: [hovered: boolean]
  dismiss: []
  bubblePointerDown: [event: PointerEvent]
  bubbleContextMenu: [event: MouseEvent]
}>()

const elementRef = ref<HTMLElement | null>(null)
const bubbleHeight = ref(0)
let resizeObserver: ResizeObserver | null = null

const isCompact = computed(
  () => props.maxBottomPx !== null && props.maxBottomPx < COMPACT_THRESHOLD_PX
)

const bubbleStyle = computed<CSSProperties>(() => {
  if (props.maxBottomPx === null || isCompact.value) {
    return {
      top: `${TOP_FLOOR_PX}px`,
      maxHeight: 'calc(100vh - 20px)'
    }
  }

  const maxHeight = Math.max(56, Math.round(props.maxBottomPx - TOP_FLOOR_PX))
  const measuredHeight = bubbleHeight.value > 0 ? Math.min(bubbleHeight.value, maxHeight) : 0
  const top =
    measuredHeight > 0
      ? Math.max(TOP_FLOOR_PX, Math.round(props.maxBottomPx - measuredHeight))
      : TOP_FLOOR_PX

  return {
    top: `${top}px`,
    maxHeight: `${maxHeight}px`
  }
})

function syncHeight(): void {
  bubbleHeight.value = elementRef.value?.offsetHeight ?? 0
}

function attachObserver(): void {
  resizeObserver?.disconnect()
  resizeObserver = null
  const el = elementRef.value
  if (!el) return
  syncHeight()
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => syncHeight())
    resizeObserver.observe(el)
  }
}

watch(
  () => [props.visible, props.text, props.maxBottomPx],
  () => {
    if (props.visible) {
      requestAnimationFrame(() => attachObserver())
    } else {
      resizeObserver?.disconnect()
      resizeObserver = null
      bubbleHeight.value = 0
    }
  }
)

onMounted(() => {
  if (props.visible) attachObserver()
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})

defineExpose({
  getElement: (): HTMLElement | null => elementRef.value
})
</script>

<style scoped>
.pet-bubble {
  position: absolute;
  top: 10px;
  left: 12px;
  right: 12px;
  z-index: 30;
  box-sizing: border-box;
  overflow: hidden;
  padding: 10px 26px 10px 12px;
  border: 1px solid rgba(126, 161, 205, 0.78);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 10px 26px rgba(34, 64, 104, 0.18);
  color: #17375f;
  font-size: 13px;
  line-height: 1.45;
  pointer-events: auto;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    box-shadow 0.14s ease;
}

.pet-bubble:hover {
  border-color: rgba(82, 119, 255, 0.85);
  box-shadow: 0 12px 30px rgba(34, 64, 104, 0.24);
}

.pet-bubble.is-compact {
  left: 6px;
  right: 6px;
  padding: 6px 22px 6px 8px;
  border-radius: 9px;
  font-size: 11px;
  line-height: 1.35;
}

.pet-bubble.is-error {
  border-color: rgba(226, 105, 105, 0.8);
  color: #8c2929;
}

.bubble-close-btn {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 999px;
  background: rgba(23, 55, 95, 0.08);
  color: #466185;
  font-size: 13px;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  opacity: 0.72;
  transition:
    opacity 0.12s ease,
    background-color 0.12s ease;
}

.pet-bubble:hover .bubble-close-btn,
.bubble-close-btn:hover {
  opacity: 1;
  background: rgba(23, 55, 95, 0.15);
}

.pet-bubble p {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
}

.pet-bubble.is-compact p {
  -webkit-line-clamp: 2;
}

.bubble-reply-hint {
  display: block;
  margin-top: 5px;
  font-size: 11px;
  font-weight: 700;
  color: #5277ff;
  opacity: 0;
  transition: opacity 0.14s ease;
}

.pet-bubble:hover .bubble-reply-hint {
  opacity: 1;
}
</style>
