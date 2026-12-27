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
        'is-interactive': interactive,
        'has-tail': showTail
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
    <div class="pet-bubble-content">
      <p>{{ displayText }}</p>
      <div v-if="showFooter" class="pet-bubble-footer">
        <span class="pet-bubble-handoff-hint">{{ handoffHintText }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue'

import type { Live2DPetViewportInsets } from '@shared/electronIpcContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import type { Live2DPetBubbleTone } from '../composables/useLive2DPetBubble'

type BubbleCSSProperties = CSSProperties & {
  '--bubble-tail-left'?: string
  '--bubble-line-clamp'?: string
}

const TOP_FLOOR_PX = 10
const VIEWPORT_EDGE_PADDING_PX = 8
const BASE_HORIZONTAL_MARGIN_PX = 12
const COMPACT_HORIZONTAL_MARGIN_PX = 6
const MIN_ABOVE_HEAD_HEIGHT_PX = 36
const MIN_BUBBLE_WIDTH_PX = 36
const FALLBACK_MAX_HEIGHT_CAP_PX = 76
const DEFAULT_COMPACT_AVAILABLE_HEIGHT_PX = 110
const SLIME_COMPACT_AVAILABLE_HEIGHT_PX = 92
const MIN_TAIL_VIEWPORT_WIDTH_PX = 140
const MIN_TAIL_BUBBLE_WIDTH_PX = 56
const MIN_TAIL_AVAILABLE_HEIGHT_PX = 48
const NORMAL_TAIL_RESERVE_PX = 6
const COMPACT_TAIL_RESERVE_PX = 5
const NORMAL_LINE_HEIGHT_PX = 19
const COMPACT_LINE_HEIGHT_PX = 15
const NORMAL_VERTICAL_CHROME_PX = 22
const NORMAL_FOOTER_HEIGHT_PX = 18
const COMPACT_VERTICAL_CHROME_PX = 14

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

const estimatedBubbleWidthPx = computed(() =>
  viewportWidth.value > 0
    ? Math.max(
        0,
        viewportWidth.value - horizontalMargins.value.left - horizontalMargins.value.right
      )
    : 0
)

const showTail = computed(() => {
  if (isTopTight.value) return false
  if (viewportWidth.value > 0 && viewportWidth.value <= MIN_TAIL_VIEWPORT_WIDTH_PX) return false
  if (estimatedBubbleWidthPx.value > 0 && estimatedBubbleWidthPx.value < MIN_TAIL_BUBBLE_WIDTH_PX) {
    return false
  }
  if (
    availableAboveHeadPx.value !== null &&
    availableAboveHeadPx.value < MIN_TAIL_AVAILABLE_HEIGHT_PX
  ) {
    return false
  }
  return true
})

const tailReservePx = computed(() => {
  if (!showTail.value) return 0
  return isCompact.value ? COMPACT_TAIL_RESERVE_PX : NORMAL_TAIL_RESERVE_PX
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

function buildTailOffsetVar(
  left: number,
  right: number
): Pick<BubbleCSSProperties, '--bubble-tail-left'> {
  if (!showTail.value || left === right) return {}
  const deltaPx = (right - left) / 2
  const sign = deltaPx > 0 ? '+' : '-'
  return {
    '--bubble-tail-left': `clamp(18px, calc(50% ${sign} ${Math.abs(deltaPx)}px), calc(100% - 18px))`
  }
}

function resolveMaxLines(maxHeightPx: number, compact: boolean, hasFooter: boolean): number {
  const chromePx = compact
    ? COMPACT_VERTICAL_CHROME_PX
    : NORMAL_VERTICAL_CHROME_PX + (hasFooter ? NORMAL_FOOTER_HEIGHT_PX : 0)
  const lineHeightPx = compact ? COMPACT_LINE_HEIGHT_PX : NORMAL_LINE_HEIGHT_PX
  const maxAllowed = compact ? 2 : 4
  return Math.max(1, Math.min(maxAllowed, Math.floor((maxHeightPx - chromePx) / lineHeightPx)))
}

const showFooter = computed(() => props.interactive && !isCompact.value && props.text !== '...')

const bubbleStyle = computed<BubbleCSSProperties>(() => {
  const { left, right } = horizontalMargins.value
  const topFloor = effectiveTopFloorPx.value
  const bottomReserve = bottomReservePx.value
  const maxBottom = effectiveMaxBottomPx.value
  const tailOffset = tailReservePx.value
  const tailOffsetStyle = buildTailOffsetVar(left, right)

  if (maxBottom === null) {
    return {
      top: `${topFloor}px`,
      left: `${left}px`,
      right: `${right}px`,
      maxHeight: `calc(100vh - ${topFloor + bottomReserve + tailOffset}px)`,
      ...tailOffsetStyle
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
      maxHeight: `${fallbackMaxHeight}px`,
      '--bubble-line-clamp': String(resolveMaxLines(fallbackMaxHeight, true, false))
    }
  }

  const boundedMaxHeight = Math.max(24, Math.round(maxBottom - topFloor - tailOffset))
  if (isCompact.value) {
    const measuredCompact =
      bubbleHeight.value > 0 ? Math.min(bubbleHeight.value, boundedMaxHeight) : 0
    const top =
      measuredCompact > 0
        ? Math.max(topFloor, Math.round(maxBottom - measuredCompact - tailOffset))
        : topFloor
    return {
      top: `${top}px`,
      left: `${left}px`,
      right: `${right}px`,
      maxHeight: `${boundedMaxHeight}px`,
      '--bubble-line-clamp': String(resolveMaxLines(boundedMaxHeight, true, false)),
      ...tailOffsetStyle
    }
  }

  const maxHeight = Math.max(56, boundedMaxHeight)
  const measuredHeight = bubbleHeight.value > 0 ? Math.min(bubbleHeight.value, maxHeight) : 0
  const top =
    measuredHeight > 0
      ? Math.max(topFloor, Math.round(maxBottom - measuredHeight - tailOffset))
      : topFloor

  return {
    top: `${top}px`,
    left: `${left}px`,
    right: `${right}px`,
    maxHeight: `${maxHeight}px`,
    '--bubble-line-clamp': String(resolveMaxLines(maxHeight, false, showFooter.value)),
    ...tailOffsetStyle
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
      void nextTick(() => {
        if (isMounted && props.visible) {
          attachObserver()
        }
      })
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
    props.tone,
    props.interactive,
    props.maxBottomPx,
    props.pixelStyle,
    safeInsets.value.left,
    safeInsets.value.right,
    safeInsets.value.top,
    safeInsets.value.bottom
  ],
  () => {
    if (props.visible) {
      void nextTick(() => {
        if (isMounted && props.visible) {
          syncHeight()
        }
      })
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
  --bubble-bg: #fffdf8;
  --bubble-tail-bg: #fffdf8;
  --bubble-border: #3d4d6b;
  --bubble-border-hover: #2d5a9e;
  --bubble-shadow: rgba(45, 62, 92, 0.2);
  --bubble-shadow-hover: rgba(45, 90, 158, 0.24);
  --bubble-text: #23344d;
  --bubble-hint: #456896;
  --bubble-hint-hover: #2d5a9e;
  --bubble-close-bg: rgba(45, 62, 92, 0.08);
  --bubble-close-bg-hover: rgba(45, 62, 92, 0.16);
  --bubble-close-color: #4f6382;
  --bubble-close-color-hover: #23344d;
  --bubble-tail-left: 50%;
  --bubble-line-clamp: 4;

  position: absolute;
  top: 10px;
  left: 12px;
  right: 12px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: visible;
  padding: 9px 26px 9px 12px;
  border: 2px solid var(--bubble-border);
  border-radius: 10px;
  background: var(--bubble-bg);
  box-shadow: 0 3px 0 var(--bubble-shadow);
  color: var(--bubble-text);
  font-size: 13px;
  line-height: 1.45;
  opacity: 0.96;
  pointer-events: auto;
  cursor: grab;
  transition:
    border-color 0.14s ease,
    box-shadow 0.14s ease;
}

/* Double-layer pixel speech tail pointing down toward the pet's head */
.pet-bubble.has-tail::before,
.pet-bubble.has-tail::after {
  content: '';
  position: absolute;
  left: var(--bubble-tail-left);
  width: 0;
  height: 0;
  transform: translateX(-50%);
  pointer-events: none;
}

.pet-bubble.has-tail::before {
  bottom: -8px;
  border-left: 7px solid transparent;
  border-right: 7px solid transparent;
  border-top: 7px solid var(--bubble-border);
  transition: border-top-color 0.14s ease;
}

.pet-bubble.has-tail::after {
  bottom: -5px;
  border-left: 6px solid transparent;
  border-right: 6px solid transparent;
  border-top: 6px solid var(--bubble-tail-bg);
}

.pet-bubble.has-tail.is-compact::before {
  bottom: -7px;
  border-left-width: 6px;
  border-right-width: 6px;
  border-top-width: 6px;
}

.pet-bubble.has-tail.is-compact::after {
  bottom: -4px;
  border-left-width: 5px;
  border-right-width: 5px;
  border-top-width: 5px;
}

/* Route A cat skin: warm cream parchment + cocoa pixel outline + strawberry hover */
.pet-bubble.style-cat {
  --bubble-bg: #fff9f0;
  --bubble-tail-bg: #fff9f0;
  --bubble-border: #3b2830;
  --bubble-border-hover: #c43d54;
  --bubble-shadow: rgba(59, 40, 48, 0.18);
  --bubble-shadow-hover: rgba(196, 61, 84, 0.24);
  --bubble-text: #3b2830;
  --bubble-hint: #a64659;
  --bubble-hint-hover: #c43d54;
  --bubble-close-bg: rgba(59, 40, 48, 0.08);
  --bubble-close-bg-hover: rgba(196, 61, 84, 0.14);
  --bubble-close-color: #6b4b58;
  --bubble-close-color-hover: #3b2830;
  border-radius: 10px;
  opacity: 1;
}

/* Route A dog skin: warm shiba cream + caramel cocoa outline + warm orange pixel shadow + subtle matcha accent */
.pet-bubble.style-dog {
  --bubble-bg: #fffbf2;
  --bubble-tail-bg: #fffbf2;
  --bubble-border: #6e4328;
  --bubble-border-hover: #3fa488;
  --bubble-shadow: rgba(201, 126, 54, 0.26);
  --bubble-shadow-hover: rgba(63, 164, 136, 0.24);
  --bubble-text: #3d261c;
  --bubble-hint: #965c29;
  --bubble-hint-hover: #2d876f;
  --bubble-close-bg: rgba(110, 67, 40, 0.08);
  --bubble-close-bg-hover: rgba(63, 164, 136, 0.16);
  --bubble-close-color: #7c5136;
  --bubble-close-color-hover: #3d261c;
  border-radius: 10px;
  opacity: 1;
}

.pet-bubble.style-dog:not(.is-error) .pet-bubble-handoff-hint::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 1px;
  background: #3fa488;
  flex-shrink: 0;
}

/* Route A slime skin: unified crystal translucent aqua (0.94 group opacity prevents tail seam on dark wallpapers) */
.pet-bubble.style-slime {
  --bubble-bg: #ecfaff;
  --bubble-tail-bg: #ecfaff;
  --bubble-border: #163973;
  --bubble-border-hover: #3bb8f2;
  --bubble-shadow: rgba(59, 184, 242, 0.28);
  --bubble-shadow-hover: rgba(47, 163, 247, 0.34);
  --bubble-text: #163973;
  --bubble-hint: #1d6bb5;
  --bubble-hint-hover: #145ea8;
  --bubble-close-bg: rgba(22, 57, 115, 0.08);
  --bubble-close-bg-hover: rgba(59, 184, 242, 0.2);
  --bubble-close-color: #295999;
  --bubble-close-color-hover: #163973;
  border-radius: 12px;
  opacity: 0.94;
}

.pet-bubble.is-error {
  --bubble-bg: #fff5f5;
  --bubble-tail-bg: #fff5f5;
  --bubble-border: #c94c53;
  --bubble-border-hover: #c94c53;
  --bubble-shadow: rgba(176, 58, 66, 0.2);
  --bubble-shadow-hover: rgba(176, 58, 66, 0.2);
  --bubble-text: #8c2929;
  --bubble-hint: #a3383f;
  --bubble-hint-hover: #8c2929;
  --bubble-close-bg: rgba(201, 76, 83, 0.1);
  --bubble-close-bg-hover: rgba(201, 76, 83, 0.18);
  --bubble-close-color: #a3383f;
  --bubble-close-color-hover: #8c2929;
  opacity: 1;
}

.pet-bubble.is-interactive {
  cursor: pointer;
}

.pet-bubble.is-interactive:hover {
  border-color: var(--bubble-border-hover);
  box-shadow: 0 3px 0 var(--bubble-shadow-hover);
}

.pet-bubble.is-interactive.has-tail:hover::before {
  border-top-color: var(--bubble-border-hover);
}

.pet-bubble.is-compact {
  --bubble-line-clamp: 2;

  left: 6px;
  right: 6px;
  padding: 5px 22px 5px 7px;
  border-radius: 8px;
  box-shadow: 0 2px 0 var(--bubble-shadow);
  font-size: 11px;
  line-height: 1.32;
}

.pet-bubble.is-compact.is-interactive:hover {
  box-shadow: 0 2px 0 var(--bubble-shadow-hover);
}

.pet-bubble.style-slime.is-compact {
  border-radius: 9px;
}

.pet-bubble-content {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.pet-bubble p {
  display: -webkit-box;
  margin: 0;
  min-height: 0;
  overflow: hidden;
  word-break: break-word;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--bubble-line-clamp);
}

.pet-bubble-close {
  position: absolute;
  top: 5px;
  right: 5px;
  z-index: 2;
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: var(--bubble-close-bg);
  color: var(--bubble-close-color);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  opacity: 0.68;
  transition:
    opacity 0.12s ease,
    background-color 0.12s ease,
    color 0.12s ease;
}

.pet-bubble.is-compact .pet-bubble-close {
  top: 4px;
  right: 4px;
  width: 16px;
  height: 16px;
  border-radius: 5px;
  font-size: 12px;
}

.pet-bubble:hover .pet-bubble-close,
.pet-bubble-close:hover {
  opacity: 1;
  background: var(--bubble-close-bg-hover);
  color: var(--bubble-close-color-hover);
}

.pet-bubble-footer {
  flex-shrink: 0;
  margin-top: 3px;
  display: flex;
  justify-content: flex-end;
}

.pet-bubble-handoff-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  font-weight: 600;
  color: var(--bubble-hint);
  opacity: 0.56;
  transition:
    opacity 0.14s ease,
    color 0.14s ease;
}

.pet-bubble.is-interactive:hover .pet-bubble-handoff-hint {
  opacity: 0.96;
  color: var(--bubble-hint-hover);
}

@media (prefers-reduced-motion: reduce) {
  .pet-bubble,
  .pet-bubble.has-tail::before,
  .pet-bubble-close,
  .pet-bubble-handoff-hint {
    transition: none;
  }
}
</style>
