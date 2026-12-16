<template>
  <div
    v-if="visible"
    ref="elementRef"
    class="pet-bubble"
    :class="{ 'is-error': tone === 'error', 'is-compact': isCompact }"
    :style="bubbleStyle"
  >
    <p>{{ text }}</p>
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
  padding: 10px 12px;
  border: 1px solid rgba(126, 161, 205, 0.78);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 10px 26px rgba(34, 64, 104, 0.18);
  color: #17375f;
  font-size: 13px;
  line-height: 1.45;
  pointer-events: none;
}

.pet-bubble.is-compact {
  left: 6px;
  right: 6px;
  padding: 6px 8px;
  border-radius: 9px;
  font-size: 11px;
  line-height: 1.35;
}

.pet-bubble.is-error {
  border-color: rgba(226, 105, 105, 0.8);
  color: #8c2929;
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
</style>
