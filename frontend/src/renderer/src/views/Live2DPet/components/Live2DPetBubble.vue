<template>
  <div
    v-if="visible"
    ref="elementRef"
    class="pet-bubble"
    :class="[
      {
        'is-error': tone === 'error',
        'is-compact': isCompact,
        'is-top-fallback': isTopTight,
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

import type { Live2DPetViewportInsets } from '@shared/electronIpcContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import type { Live2DPetBubbleTone } from '../composables/useLive2DPetBubble'

const TOP_FLOOR_PX = 10
const VIEWPORT_EDGE_PADDING_PX = 8
const BASE_HORIZONTAL_MARGIN_PX = 12
const COMPACT_HORIZONTAL_MARGIN_PX = 6
const MIN_ABOVE_HEAD_HEIGHT_PX = 36
const MIN_BUBBLE_WIDTH_PX = 36
const FALLBACK_MAX_HEIGHT_CAP_PX = 96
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
    viewportInsets?: Live2DPetViewportInsets | null
  }>(),
  {
    compactText: null,
    interactive: false,
    maxBottomPx: null,
    pixelStyle: null,
    viewportInsets: null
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
const viewportWidth = ref<number>(typeof window !== 'undefined' ? window.innerWidth : 360)
const viewportHeight = ref<number>(typeof window !== 'undefined' ? window.innerHeight : 520)
let resizeObserver: ResizeObserver | null = null
let pendingRafId: number | null = null
let isMounted = false

const safeInsets = computed<Live2DPetViewportInsets>(() => ({
  left: Math.max(0, Math.round(props.viewportInsets?.left ?? 0)),
  right: Math.max(0, Math.round(props.viewportInsets?.right ?? 0)),
  top: Math.max(0, Math.round(props.viewportInsets?.top ?? 0)),
  bottom: Math.max(0, Math.round(props.viewportInsets?.bottom ?? 0))
}))

const effectiveTopFloorPx = computed(() =>
  safeInsets.value.top > 0
    ? Math.max(TOP_FLOOR_PX, safeInsets.value.top + VIEWPORT_EDGE_PADDING_PX)
    : TOP_FLOOR_PX
)

const bottomReservePx = computed(() =>
  safeInsets.value.bottom > 0 ? safeInsets.value.bottom + VIEWPORT_EDGE_PADDING_PX : TOP_FLOOR_PX
)

const effectiveMaxBottomPx = computed(() => {
  if (props.maxBottomPx === null) return null
  if (viewportHeight.value <= 0) return props.maxBottomPx
  return Math.min(props.maxBottomPx, viewportHeight.value - bottomReservePx.value)
})

const availableAboveHeadPx = computed(() =>
  effectiveMaxBottomPx.value !== null
    ? effectiveMaxBottomPx.value - effectiveTopFloorPx.value
    : null
)

const isTopTight = computed(
  () => availableAboveHeadPx.value !== null && availableAboveHeadPx.value < MIN_ABOVE_HEAD_HEIGHT_PX
)

const compactAvailableHeightThreshold = computed(() =>
  props.pixelStyle === 'slime'
    ? SLIME_COMPACT_AVAILABLE_HEIGHT_PX
    : DEFAULT_COMPACT_AVAILABLE_HEIGHT_PX
)

const isCompact = computed(
  () =>
    isTopTight.value ||
    (availableAboveHeadPx.value !== null &&
      availableAboveHeadPx.value < compactAvailableHeightThreshold.value)
)

const horizontalMargins = computed(() => {
  const baseMargin = isCompact.value ? COMPACT_HORIZONTAL_MARGIN_PX : BASE_HORIZONTAL_MARGIN_PX
  let left =
    safeInsets.value.left > 0
      ? Math.max(baseMargin, safeInsets.value.left + VIEWPORT_EDGE_PADDING_PX)
      : baseMargin
  let right =
    safeInsets.value.right > 0
      ? Math.max(baseMargin, safeInsets.value.right + VIEWPORT_EDGE_PADDING_PX)
      : baseMargin

  const maxCombined = Math.max(0, viewportWidth.value - MIN_BUBBLE_WIDTH_PX)
  if (viewportWidth.value > 0 && left + right > maxCombined) {
    let overflow = left + right - maxCombined
    if (safeInsets.value.right === 0 && right > 2) {
      const trim = Math.min(overflow, right - 2)
      right -= trim
      overflow -= trim
    }
    if (overflow > 0 && safeInsets.value.left === 0 && left > 2) {
      const trim = Math.min(overflow, left - 2)
      left -= trim
      overflow -= trim
    }
    if (overflow > 0 && safeInsets.value.left > 0 && left > safeInsets.value.left) {
      const trim = Math.min(overflow, left - safeInsets.value.left)
      left -= trim
      overflow -= trim
    }
    if (overflow > 0 && safeInsets.value.right > 0 && right > safeInsets.value.right) {
      const trim = Math.min(overflow, right - safeInsets.value.right)
      right -= trim
      overflow -= trim
    }
    if (overflow > 0) {
      const trimRight = Math.min(overflow, right)
      right -= trimRight
      overflow -= trimRight
    }
    if (overflow > 0) {
      left = Math.max(0, left - overflow)
    }
  }

  return { left, right }
})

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
  const { left, right } = horizontalMargins.value
  const topFloor = effectiveTopFloorPx.value
  const bottomReserve = bottomReservePx.value
  const maxBottom = effectiveMaxBottomPx.value

  if (maxBottom === null) {
    return {
      top: `${topFloor}px`,
      left: `${left}px`,
      right: `${right}px`,
      maxHeight: `calc(100vh - ${topFloor + bottomReserve}px)`
    }
  }

  if (isTopTight.value) {
    const visibleHeight =
      viewportHeight.value > 0
        ? Math.max(
            MIN_ABOVE_HEAD_HEIGHT_PX,
            Math.round(viewportHeight.value - topFloor - bottomReserve)
          )
        : FALLBACK_MAX_HEIGHT_CAP_PX
    const fallbackMaxHeight = Math.min(FALLBACK_MAX_HEIGHT_CAP_PX, visibleHeight)
    return {
      top: `${topFloor}px`,
      left: `${left}px`,
      right: `${right}px`,
      maxHeight: `${fallbackMaxHeight}px`
    }
  }

  const boundedMaxHeight = Math.max(24, Math.round(maxBottom - topFloor))
  if (isCompact.value) {
    const measuredCompact =
      bubbleHeight.value > 0 ? Math.min(bubbleHeight.value, boundedMaxHeight) : 0
    const top =
      measuredCompact > 0 ? Math.max(topFloor, Math.round(maxBottom - measuredCompact)) : topFloor
    return {
      top: `${top}px`,
      left: `${left}px`,
      right: `${right}px`,
      maxHeight: `${boundedMaxHeight}px`
    }
  }

  const maxHeight = Math.max(56, boundedMaxHeight)
  const measuredHeight = bubbleHeight.value > 0 ? Math.min(bubbleHeight.value, maxHeight) : 0
  const top =
    measuredHeight > 0 ? Math.max(topFloor, Math.round(maxBottom - measuredHeight)) : topFloor

  return {
    top: `${top}px`,
    left: `${left}px`,
    right: `${right}px`,
    maxHeight: `${maxHeight}px`
  }
})

function syncViewportSize(): void {
  if (typeof window === 'undefined') return
  viewportWidth.value = window.innerWidth
  viewportHeight.value = window.innerHeight
}

function syncHeight(): void {
  bubbleHeight.value = elementRef.value?.offsetHeight ?? 0
}

function cancelPendingRaf(): void {
  if (pendingRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(pendingRafId)
  }
  pendingRafId = null
}

function disconnectObserver(): void {
  resizeObserver?.disconnect()
  resizeObserver = null
}

function attachObserver(): void {
  if (!isMounted || !props.visible) return
  disconnectObserver()
  const el = elementRef.value
  if (!el) return
  syncHeight()
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => syncHeight())
    resizeObserver.observe(el)
  }
}

function scheduleHeightSync(reattach: boolean): void {
  cancelPendingRaf()
  if (typeof requestAnimationFrame === 'undefined') {
    if (reattach) attachObserver()
    else syncHeight()
    return
  }
  pendingRafId = requestAnimationFrame(() => {
    pendingRafId = null
    if (!isMounted || !props.visible) return
    if (reattach || !resizeObserver) {
      attachObserver()
    } else {
      syncHeight()
    }
  })
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      scheduleHeightSync(true)
    } else {
      cancelPendingRaf()
      disconnectObserver()
      bubbleHeight.value = 0
    }
  }
)

watch(
  () => [
    props.text,
    props.compactText,
    props.maxBottomPx,
    props.pixelStyle,
    safeInsets.value.left,
    safeInsets.value.right,
    safeInsets.value.top,
    safeInsets.value.bottom
  ],
  () => {
    if (props.visible) {
      scheduleHeightSync(false)
    }
  }
)

onMounted(() => {
  isMounted = true
  syncViewportSize()
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncViewportSize)
  }
  if (props.visible) attachObserver()
})

onBeforeUnmount(() => {
  isMounted = false
  cancelPendingRaf()
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', syncViewportSize)
  }
  disconnectObserver()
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
