<template>
  <div
    v-if="visible"
    ref="elementRef"
    class="pet-bubble"
    :class="[
      {
        'is-error': tone === 'error',
        'is-compact': isCompact,
        'is-interactive': interactive
      },
      pixelStyle ? `style-${pixelStyle}` : ''
    ]"
    :style="bubbleStyle"
    :title="interactive ? '点击气泡打开聊天' : undefined"
    @mouseenter="handleMouseEnter"
    @mouseleave="handleMouseLeave"
    @pointerdown="emit('bubblePointerDown', $event)"
    @contextmenu.prevent.stop="emit('bubbleContextMenu', $event)"
    @click="handleBubbleClick"
  >
    <button
      v-if="interactive"
      type="button"
      class="pet-bubble-close"
      aria-label="关闭气泡"
      title="关闭"
      @pointerdown.stop
      @click.stop="emit('dismiss')"
    >
      ×
    </button>
    <p>{{ displayText }}</p>
    <div v-if="interactive && !isCompact && text !== '...'" class="pet-bubble-footer">
      <span class="pet-bubble-handoff-hint">{{ handoffHintText }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue'

import type { PixelPetStyle } from '@shared/petRendererContract'

import type { Live2DPetBubbleTone } from '../composables/useLive2DPetBubble'

const TOP_FLOOR_PX = 10
const DEFAULT_COMPACT_AVAILABLE_HEIGHT_PX = 110
const SLIME_COMPACT_AVAILABLE_HEIGHT_PX = 92

const SPECIES_HANDOFF_HINTS: Readonly<Record<PixelPetStyle, string>> = {
  cat: '勉强聊聊 ↗',
  dog: '一起聊聊 ↗',
  slime: '啵唧聊聊 ↗'
}

const props = withDefaults(
  defineProps<{
    visible: boolean
    text: string
    compactText?: string | null
    tone: Live2DPetBubbleTone
    interactive?: boolean
    maxBottomPx?: number | null
    pixelStyle?: PixelPetStyle | null
  }>(),
  {
    compactText: null,
    interactive: false,
    maxBottomPx: null,
    pixelStyle: null
  }
)

const emit = defineEmits<{
  handoff: []
  dismiss: []
  hoverChange: [hovered: boolean]
  bubblePointerDown: [event: PointerEvent]
  bubbleContextMenu: [event: MouseEvent]
}>()

const elementRef = ref<HTMLElement | null>(null)
const bubbleHeight = ref(0)
let resizeObserver: ResizeObserver | null = null

const availableBubbleHeight = computed(() =>
  props.maxBottomPx !== null ? Math.max(0, props.maxBottomPx - TOP_FLOOR_PX) : null
)

const compactAvailableHeightThreshold = computed(() =>
  props.pixelStyle === 'slime'
    ? SLIME_COMPACT_AVAILABLE_HEIGHT_PX
    : DEFAULT_COMPACT_AVAILABLE_HEIGHT_PX
)

const isCompact = computed(
  () =>
    availableBubbleHeight.value !== null &&
    availableBubbleHeight.value < compactAvailableHeightThreshold.value
)

const displayText = computed(() =>
  isCompact.value && props.compactText ? props.compactText : props.text
)

const handoffHintText = computed(() =>
  props.pixelStyle ? SPECIES_HANDOFF_HINTS[props.pixelStyle] : '聊两句 ↗'
)

function handleMouseEnter(): void {
  emit('hoverChange', true)
}

function handleMouseLeave(): void {
  emit('hoverChange', false)
}

function handleBubbleClick(): void {
  if (!props.interactive) return
  emit('handoff')
}

const bubbleStyle = computed<CSSProperties>(() => {
  if (props.maxBottomPx === null) {
    return {
      top: `${TOP_FLOOR_PX}px`,
      maxHeight: 'calc(100vh - 20px)'
    }
  }

  const boundedMaxHeight = Math.max(24, Math.round(props.maxBottomPx - TOP_FLOOR_PX))
  if (isCompact.value) {
    const measuredCompact =
      bubbleHeight.value > 0 ? Math.min(bubbleHeight.value, boundedMaxHeight) : 0
    const top =
      measuredCompact > 0
        ? Math.max(TOP_FLOOR_PX, Math.round(props.maxBottomPx - measuredCompact))
        : TOP_FLOOR_PX
    return {
      top: `${top}px`,
      maxHeight: `${boundedMaxHeight}px`
    }
  }

  const maxHeight = Math.max(56, boundedMaxHeight)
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
  () => [props.visible, props.text, props.compactText, props.maxBottomPx, props.pixelStyle],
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
  background: rgba(255, 255, 255, 0.95);
  box-shadow: 0 10px 26px rgba(34, 64, 104, 0.18);
  color: #17375f;
  font-size: 13px;
  line-height: 1.45;
  pointer-events: auto;
  cursor: grab;
  transition:
    border-color 0.14s ease,
    box-shadow 0.14s ease;
}

/* OPT-CAT-E5: warm parchment cream + cocoa thin outline + subtle top-left ear fold */
.pet-bubble.style-cat {
  border-color: rgba(59, 40, 48, 0.45);
  border-radius: 4px 13px 13px 13px;
  background: rgba(255, 249, 240, 0.96);
  box-shadow: 0 10px 24px rgba(59, 40, 48, 0.16);
  color: #3b2830;
}

.pet-bubble.style-cat::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  width: 9px;
  height: 9px;
  background: linear-gradient(135deg, #f6ac63 0%, #f6ac63 50%, transparent 51%);
  opacity: 0.72;
  pointer-events: none;
}

.pet-bubble.style-cat.is-interactive:hover {
  border-color: rgba(196, 61, 84, 0.72);
  box-shadow: 0 12px 26px rgba(59, 40, 48, 0.22);
}

.pet-bubble.style-cat .pet-bubble-handoff-hint {
  color: #9e3d52;
}

.pet-bubble.style-cat .pet-bubble-close {
  background: rgba(59, 40, 48, 0.08);
  color: #6b4b58;
}

/* Dog bubble skin: sunlit cream + shiba matcha accent */
.pet-bubble.style-dog {
  border-color: rgba(67, 179, 152, 0.68);
  border-radius: 14px;
  background: rgba(255, 251, 242, 0.96);
  box-shadow: 0 10px 24px rgba(61, 38, 28, 0.15);
  color: #3d261c;
}

.pet-bubble.style-dog.is-interactive:hover {
  border-color: rgba(43, 137, 115, 0.92);
  box-shadow: 0 12px 26px rgba(43, 137, 115, 0.22);
}

.pet-bubble.style-dog .pet-bubble-handoff-hint {
  color: #247a66;
}

.pet-bubble.style-dog .pet-bubble-close {
  background: rgba(61, 38, 28, 0.08);
  color: #6e4e3d;
}

/* Slime bubble skin: crystal translucent gel aqua */
.pet-bubble.style-slime {
  border-color: rgba(87, 208, 255, 0.8);
  border-radius: 16px;
  background: rgba(235, 250, 255, 0.93);
  box-shadow: 0 10px 26px rgba(22, 57, 115, 0.16);
  color: #163973;
}

.pet-bubble.style-slime.is-interactive:hover {
  border-color: rgba(47, 163, 247, 0.96);
  box-shadow: 0 12px 28px rgba(47, 163, 247, 0.24);
}

.pet-bubble.style-slime .pet-bubble-handoff-hint {
  color: #1868b8;
}

.pet-bubble.style-slime .pet-bubble-close {
  background: rgba(22, 57, 115, 0.08);
  color: #295999;
}

.pet-bubble.is-interactive {
  cursor: pointer;
}

.pet-bubble:hover {
  border-color: rgba(82, 119, 255, 0.85);
  box-shadow: 0 12px 30px rgba(34, 64, 104, 0.24);
}

.pet-bubble.is-interactive:hover {
  border-color: rgba(74, 134, 212, 0.95);
  box-shadow: 0 12px 28px rgba(34, 64, 104, 0.24);
}

.pet-bubble.is-compact {
  left: 6px;
  right: 6px;
  padding: 5px 22px 5px 8px;
  border-radius: 9px;
  font-size: 11px;
  line-height: 1.3;
}

.pet-bubble.is-error {
  border-color: rgba(226, 105, 105, 0.8);
  background: rgba(255, 246, 246, 0.96);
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

.pet-bubble-close {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: rgba(23, 55, 95, 0.08);
  color: #466185;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  opacity: 0.72;
  transition:
    opacity 0.12s ease,
    background-color 0.12s ease;
}

.pet-bubble:hover .pet-bubble-close,
.pet-bubble-close:hover {
  opacity: 1;
  background: rgba(23, 55, 95, 0.15);
  color: #17375f;
}

.pet-bubble-footer {
  margin-top: 4px;
  display: flex;
  justify-content: flex-end;
}

.pet-bubble-handoff-hint {
  font-size: 11px;
  font-weight: 700;
  color: #2f6db8;
  opacity: 0.86;
  transition: opacity 0.14s ease;
}

.pet-bubble:hover .pet-bubble-handoff-hint {
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .pet-bubble,
  .pet-bubble-close,
  .pet-bubble-handoff-hint {
    transition: none;
  }
}
</style>
