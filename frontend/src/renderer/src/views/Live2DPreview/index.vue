<template>
  <main class="workbench-shell">
    <header class="workbench-topbar">
      <div class="topbar-title-group">
        <h1>桌宠工作台</h1>
        <span class="runtime-badge" :class="{ online: petVisible }">
          <span class="runtime-dot" aria-hidden="true"></span>
          <span>{{ petVisible ? '桌面陪伴中' : '桌面未开启' }}</span>
        </span>
      </div>

      <div class="topbar-actions">
        <button
          class="topbar-ghost-btn"
          type="button"
          title="将桌宠恢复到主屏幕默认角落"
          @click="resetPetPosition"
        >
          <RefreshRight class="btn-icon" />
          <span>重置位置</span>
        </button>
        <button
          class="topbar-primary-btn"
          :class="{ active: petVisible }"
          type="button"
          @click="toggleDesktopPet"
        >
          <Monitor class="btn-icon" />
          <span>{{ petVisible ? '隐藏桌宠' : '唤起桌宠' }}</span>
        </button>
      </div>
    </header>

    <div class="workbench-body">
      <section class="stage-column" aria-label="桌宠实时预览舞台">
        <div
          ref="stageContainerRef"
          class="stage-viewport-wrap"
          :class="{
            'sandbox-active': sandbox.sandboxActive.value,
            'sandbox-dragging': sandbox.isDragging.value
          }"
          @pointerdown="handleStagePointerDown"
          @pointermove="handleStagePointerMove"
          @pointerup="handleStagePointerUp"
          @pointercancel="handleStagePointerCancel"
          @lostpointercapture="handleStageLostPointerCapture"
          @pointerleave="handleStagePointerLeave"
          @click="handleStageClick"
        >
          <PixelPetStage
            ref="viewportRef"
            class="stage-viewport"
            :activity="previewState.activity"
            :backdrop-mode="stageBackdrop"
            :emotion="previewState.emotion"
            :micro-action="previewState.microAction"
            :pixel-style="previewState.pixelStyle"
            :reaction-sequence="previewState.reactionSequence"
            :stage-offset-x="sandbox.offsetX.value"
            :stage-offset-y="sandbox.offsetY.value"
            :talking-sequence="previewState.talkingSequence"
            variant="preview"
          />

          <div
            v-if="sandbox.sandboxActive.value"
            class="sandbox-arena-frame"
            :class="[
              { 'on-dark': stageBackdrop === 'dark' },
              sandbox.wallFlash.value ? `hit-${sandbox.wallFlash.value}` : ''
            ]"
            aria-hidden="true"
          >
            <span class="sandbox-telemetry-pill">
              2D 碰撞沙盒 · 弹跳 {{ sandbox.stats.value.bounces }} · 撞墙
              {{ sandbox.stats.value.wallBonks }}
            </span>
          </div>
        </div>

        <div class="stage-hud-top">
          <div class="stage-status-pill" :class="{ 'on-dark': stageBackdrop === 'dark' }">
            <span class="hud-activity-dot" :class="previewState.activity"></span>
            <strong>{{ statusText }}</strong>
          </div>

          <div
            class="backdrop-switcher"
            :class="{ 'on-dark': stageBackdrop === 'dark' }"
            role="radiogroup"
            aria-label="预览舞台背景"
          >
            <button
              v-for="option in backdropOptions"
              :key="option.value"
              type="button"
              role="radio"
              :aria-checked="stageBackdrop === option.value"
              :class="{ active: stageBackdrop === option.value }"
              :title="option.title"
              @click="setStageBackdrop(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <div
          class="stage-action-dock"
          :class="{ 'on-dark': stageBackdrop === 'dark' }"
          role="toolbar"
          aria-label="趣味互动试玩"
        >
          <button
            v-for="action in previewActions"
            :key="action.value"
            type="button"
            class="dock-action-btn"
            :class="{ triggered: lastTriggeredAction === action.value }"
            @click="triggerPreviewAction(action.value)"
          >
            <span class="dock-action-emoji" aria-hidden="true">{{ action.emoji }}</span>
            <span>{{ action.label }}</span>
          </button>
        </div>
      </section>

      <aside class="inspector-pane" aria-label="桌宠参数检查器">
        <div class="inspector-tabs-bar">
          <div class="recessed-tabs" role="tablist" aria-label="检查器分区">
            <button
              type="button"
              role="tab"
              :aria-selected="activeInspectorTab === 'appearance'"
              :class="{ active: activeInspectorTab === 'appearance' }"
              @click="activeInspectorTab = 'appearance'"
            >
              外观与状态
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeInspectorTab === 'window'"
              :class="{ active: activeInspectorTab === 'window' }"
              @click="activeInspectorTab = 'window'"
            >
              桌面窗口
            </button>
          </div>
        </div>

        <div class="inspector-scroll">
          <div :key="activeInspectorTab" class="inspector-body">
            <template v-if="activeInspectorTab === 'appearance'">
              <section class="inspector-section">
                <div class="section-header">
                  <span class="section-title">宠物外观</span>
                  <button
                    type="button"
                    class="inline-sync-btn"
                    :class="{ synced: isCurrentStyleSyncedDefault }"
                    :disabled="savingDefaultStyle || isCurrentStyleSyncedDefault"
                    @click="setDefaultPixelStyle"
                  >
                    {{ defaultStyleActionLabel }}
                  </button>
                </div>

                <div class="style-grid" role="radiogroup" aria-label="像素宠物风格">
                  <button
                    v-for="option in pixelStyleOptions"
                    :key="option.style"
                    type="button"
                    role="radio"
                    class="style-tile"
                    :aria-checked="previewState.pixelStyle === option.style"
                    :class="{ active: previewState.pixelStyle === option.style }"
                    @click="setPixelStyle(option.style)"
                  >
                    <span v-if="defaultPixelStyle === option.style" class="tile-default-tag"
                      >默认</span
                    >
                    <PixelPetThumbnail
                      :activity="previewState.activity"
                      :emotion="previewState.emotion"
                      :size="48"
                      :style-id="option.style"
                    />
                    <strong class="tile-name">{{ shortStyleName(option.name) }}</strong>
                  </button>
                </div>

                <p class="style-trait-caption">{{ activePixelManifest.trait }}</p>
              </section>

              <section class="inspector-section">
                <div class="section-header">
                  <span class="section-title">行为状态</span>
                </div>
                <div class="recessed-track cols-4" role="radiogroup" aria-label="行为状态">
                  <button
                    v-for="option in activityOptions"
                    :key="option.value"
                    type="button"
                    role="radio"
                    :aria-checked="previewState.activity === option.value"
                    :class="{ active: previewState.activity === option.value }"
                    @click="setActivity(option.value)"
                  >
                    {{ option.label }}
                  </button>
                </div>
              </section>

              <section class="inspector-section">
                <div class="section-header">
                  <span class="section-title">情绪表达</span>
                </div>
                <div class="emotion-grid" role="radiogroup" aria-label="情绪表达">
                  <button
                    v-for="option in emotionOptions"
                    :key="option.value"
                    type="button"
                    role="radio"
                    class="emotion-tile"
                    :aria-checked="previewState.emotion === option.value"
                    :class="{ active: previewState.emotion === option.value }"
                    @click="setEmotion(option.value)"
                  >
                    <span class="emotion-emoji" aria-hidden="true">{{
                      emotionEmojis[option.value]
                    }}</span>
                    <span>{{ option.label }}</span>
                  </button>
                </div>
              </section>

              <section class="inspector-section">
                <div class="section-header">
                  <span class="section-title">微动作调试</span>
                </div>
                <div class="recessed-track cols-4" role="toolbar" aria-label="微动作调试">
                  <button
                    v-for="option in microActionOptions"
                    :key="option.value"
                    type="button"
                    class="micro-action-btn"
                    :class="{ active: previewState.microAction === option.value }"
                    :aria-pressed="previewState.microAction === option.value"
                    @click="triggerMicroAction(option.value)"
                  >
                    {{ option.label }}
                  </button>
                </div>
              </section>

              <section class="inspector-section">
                <div class="section-header">
                  <span class="section-title">2D 物理碰撞沙盒</span>
                  <button
                    type="button"
                    class="inline-sync-btn sandbox-toggle-btn"
                    :class="{ synced: sandbox.sandboxActive.value }"
                    :aria-pressed="sandbox.sandboxActive.value"
                    @click="sandbox.toggleSandbox()"
                  >
                    {{ sandbox.sandboxActive.value ? '退出沙盒' : '开启拖拽' }}
                  </button>
                </div>
                <div class="recessed-track cols-3" role="toolbar" aria-label="2D 物理碰撞沙盒">
                  <button
                    type="button"
                    class="sandbox-action-btn"
                    @click="sandbox.launchThrow('toss_left')"
                  >
                    左斜抛
                  </button>
                  <button
                    type="button"
                    class="sandbox-action-btn"
                    @click="sandbox.launchThrow('toss_right')"
                  >
                    右斜抛
                  </button>
                  <button
                    type="button"
                    class="sandbox-action-btn"
                    :disabled="
                      !sandbox.sandboxActive.value &&
                      sandbox.offsetX.value === 0 &&
                      sandbox.offsetY.value === 0
                    "
                    @click="handleResetSandbox"
                  >
                    复位
                  </button>
                </div>
              </section>

              <div class="inspector-tip-box">
                <strong>舞台支持直接互动</strong>
                <p>
                  单击画布轻戳、连点触发彩蛋、来回轻抚头部触发摸头杀，或使用底部悬浮栏一键试玩。
                </p>
              </div>
            </template>

            <template v-else>
              <section class="inspector-section">
                <div class="section-header">
                  <span class="section-title">桌面缩放比例</span>
                  <span class="scale-value-pill">{{ Math.round(scaleMultiplier * 100) }}%</span>
                </div>
                <div
                  class="recessed-track cols-6 scale-track"
                  role="radiogroup"
                  aria-label="缩放比例"
                >
                  <button
                    v-for="option in scaleOptions"
                    :key="option.value"
                    type="button"
                    role="radio"
                    :aria-checked="scaleMultiplier === option.value"
                    :class="{ active: scaleMultiplier === option.value }"
                    :disabled="savingScale"
                    @click="setPetScale(option.value)"
                  >
                    {{ option.label }}
                  </button>
                </div>
              </section>

              <section class="inspector-section">
                <div class="section-header">
                  <span class="section-title">窗口与物理行为</span>
                </div>
                <div class="grouped-card">
                  <button
                    type="button"
                    class="grouped-row"
                    :disabled="savingAlwaysOnTop"
                    :aria-pressed="alwaysOnTop"
                    @click="toggleAlwaysOnTop"
                  >
                    <span class="grouped-row-copy">
                      <strong>窗口保持置顶</strong>
                      <small>始终显示在其他应用窗口上方</small>
                    </span>
                    <span class="pill-switch" :class="{ active: alwaysOnTop }" aria-hidden="true">
                      <span class="pill-thumb"></span>
                    </span>
                  </button>

                  <button
                    type="button"
                    class="grouped-row"
                    :disabled="savingGravityEnabled"
                    :aria-pressed="gravityEnabled"
                    @click="toggleGravityEnabled"
                  >
                    <span class="grouped-row-copy">
                      <strong>物理重力模式</strong>
                      <small>拖拽抛掷后受重力落体，并按真实本体边距在屏幕边缘弹跳</small>
                    </span>
                    <span
                      class="pill-switch"
                      :class="{ active: gravityEnabled }"
                      aria-hidden="true"
                    >
                      <span class="pill-thumb"></span>
                    </span>
                  </button>

                  <button
                    type="button"
                    class="grouped-row"
                    :disabled="savingWindowPerchEnabled"
                    :aria-pressed="windowPerchEnabled"
                    @click="toggleWindowPerchEnabled"
                  >
                    <span class="grouped-row-copy">
                      <strong>窗口顶栏栖息</strong>
                      <small>支持停靠前台窗口顶栏与侧边粘附，自动适配多屏 DPI</small>
                    </span>
                    <span
                      class="pill-switch"
                      :class="{ active: windowPerchEnabled }"
                      aria-hidden="true"
                    >
                      <span class="pill-thumb"></span>
                    </span>
                  </button>

                  <button
                    type="button"
                    class="grouped-row"
                    :disabled="savingWorkRhythmEnabled"
                    :aria-pressed="workRhythmEnabled"
                    @click="toggleWorkRhythmEnabled"
                  >
                    <span class="grouped-row-copy">
                      <strong>系统空闲节拍感知</strong>
                      <small>零按键钩子，仅按空闲时长与切窗频率触发陪伴微动作</small>
                    </span>
                    <span
                      class="pill-switch"
                      :class="{ active: workRhythmEnabled }"
                      aria-hidden="true"
                    >
                      <span class="pill-thumb"></span>
                    </span>
                  </button>

                  <div class="grouped-row static-row">
                    <span class="grouped-row-copy">
                      <strong>屏幕位置复位</strong>
                      <small>恢复到主显示器默认右下角位置</small>
                    </span>
                    <button type="button" class="row-action-btn" @click="resetPetPosition">
                      重置
                    </button>
                  </div>
                </div>
              </section>

              <section class="inspector-section">
                <div class="section-header">
                  <span class="section-title">桌面快捷手势</span>
                </div>
                <div class="shortcut-list">
                  <div class="shortcut-row">
                    <kbd>Alt + Space</kbd>
                    <span>呼出桌宠悬浮快捷回复</span>
                  </div>
                  <div class="shortcut-row">
                    <kbd>右键桌宠</kbd>
                    <span>切换风格、缩放或主动搭话</span>
                  </div>
                </div>
              </section>
            </template>
          </div>
        </div>
      </aside>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Monitor, RefreshRight } from '@element-plus/icons-vue'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import PixelPetStage, {
  type PixelPetStageExposed
} from '@renderer/components/pet/PixelPetStage.vue'
import PixelPetThumbnail from '@renderer/components/pet/PixelPetThumbnail.vue'
import type { PetPreviewAction, PetStageBackdropMode } from '@renderer/pet/rendererContract'
import {
  PetGestureTracker,
  resolveBoundsRect
} from '@renderer/views/Live2DPet/composables/petPointerGestures'
import type { Live2DEmotion } from '@shared/live2dModelContract'

import { useLive2DPreview, type Live2DPreviewMicroAction } from './useLive2DPreview'
import { usePreviewPhysicsSandbox } from './usePreviewPhysicsSandbox'

type InspectorTab = 'appearance' | 'window'

const STORAGE_KEY_WORKBENCH_BACKDROP = 'echomate.pref.workbenchBackdrop'

function readStoredBackdrop(): PetStageBackdropMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_WORKBENCH_BACKDROP)
    if (raw === 'studio' || raw === 'dark' || raw === 'checker') return raw
    return 'studio'
  } catch {
    return 'studio'
  }
}

const backdropOptions: ReadonlyArray<{
  value: PetStageBackdropMode
  label: string
  title: string
}> = [
  { value: 'studio', label: '展台', title: '柔和点阵展台背景' },
  { value: 'dark', label: '深色', title: '模拟深色壁纸对比效果' },
  { value: 'checker', label: '透明格', title: '透明像素轮廓检查背景' }
]

const emotionEmojis: Readonly<Record<Live2DEmotion, string>> = {
  calm: '😌',
  happy: '😄',
  sad: '😢',
  angry: '😠',
  disappointed: '😔'
}

const microActionOptions: ReadonlyArray<{ value: Live2DPreviewMicroAction; label: string }> = [
  { value: 'nod', label: '点头' },
  { value: 'peek', label: '偷看' },
  { value: 'cheer', label: '欢呼' },
  { value: 'sigh', label: '叹气' }
]

const previewActions: ReadonlyArray<{ value: PetPreviewAction; label: string; emoji: string }> = [
  { value: 'headpat', label: '摸头', emoji: '✨' },
  { value: 'poke', label: '轻戳', emoji: '👆' },
  { value: 'poke_angry', label: '连戳', emoji: '💢' },
  { value: 'species_special', label: '彩蛋', emoji: '🌟' },
  { value: 'gravity_drop', label: '抛落', emoji: '🪂' },
  { value: 'mini_stretch', label: '伸懒腰', emoji: '🐾' },
  { value: 'yawn', label: '打哈欠', emoji: '🥱' },
  { value: 'napping', label: '打盹', emoji: '💤' }
]

const viewportRef = ref<PixelPetStageExposed | null>(null)
const stageContainerRef = ref<HTMLElement | null>(null)
const activeInspectorTab = ref<InspectorTab>('appearance')
const stageBackdrop = ref<PetStageBackdropMode>(readStoredBackdrop())
const lastTriggeredAction = ref<PetPreviewAction | null>(null)

let triggeredActionTimer: ReturnType<typeof setTimeout> | null = null

const {
  activityOptions,
  alwaysOnTop,
  defaultPixelStyle,
  emotionOptions,
  gravityEnabled,
  windowPerchEnabled,
  workRhythmEnabled,
  petVisible,
  pixelStyleOptions,
  pixelStyleOverride,
  previewState,
  resetPetPosition,
  savingAlwaysOnTop,
  savingDefaultStyle,
  savingGravityEnabled,
  savingWindowPerchEnabled,
  savingWorkRhythmEnabled,
  savingScale,
  scaleMultiplier,
  scaleOptions,
  setActivity,
  setDefaultPixelStyle,
  setEmotion,
  setPetScale,
  setPixelStyle,
  statusText,
  toggleAlwaysOnTop,
  toggleDesktopPet,
  toggleGravityEnabled,
  toggleWindowPerchEnabled,
  toggleWorkRhythmEnabled,
  triggerMicroAction
} = useLive2DPreview()

const gestureTracker = new PetGestureTracker(previewState.pixelStyle)
let suppressNextStageClick = false
let suppressClickResetTimer: ReturnType<typeof setTimeout> | null = null
let activeDragPointerId: number | null = null
let windowDragListenersAttached = false
let lastProcessedDragMoveEvent: Event | null = null

function clearSuppressedStageClick(): void {
  suppressNextStageClick = false
  if (suppressClickResetTimer !== null) {
    clearTimeout(suppressClickResetTimer)
    suppressClickResetTimer = null
  }
}

function armSuppressedStageClick(): void {
  clearSuppressedStageClick()
  suppressNextStageClick = true
  suppressClickResetTimer = setTimeout(() => {
    suppressNextStageClick = false
    suppressClickResetTimer = null
  }, 0)
}

function isPointInsideStage(clientX: number, clientY: number): boolean {
  const host = stageContainerRef.value
  if (!host) return false
  const rect = host.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  return (
    clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
  )
}

const sandbox = usePreviewPhysicsSandbox({
  getPixelStyle: () => previewState.pixelStyle,
  getArenaSize: () => {
    const rect = stageContainerRef.value?.getBoundingClientRect()
    return {
      width: rect && rect.width > 0 ? rect.width : 420,
      height: rect && rect.height > 0 ? rect.height : 420
    }
  },
  onBeforeLaunch: () => {
    clearSuppressedStageClick()
    if (previewState.activity !== 'idle') {
      setActivity('idle')
    }
  },
  onInteraction: (event) => {
    viewportRef.value?.handleInteraction(event)
  }
})

watch(
  () => previewState.pixelStyle,
  (nextStyle) => {
    clearSuppressedStageClick()
    gestureTracker.setPixelStyle(nextStyle)
    sandbox.resetSandbox()
  },
  { flush: 'sync' }
)

watch(
  () => sandbox.sandboxActive.value,
  (active) => {
    if (!active) {
      clearSuppressedStageClick()
    }
  },
  { flush: 'sync' }
)

watch(
  () => sandbox.isDragging.value,
  (dragging) => {
    if (!dragging) {
      cleanupDragCaptureAndListeners()
    }
  },
  { flush: 'sync' }
)

const activePixelManifest = computed(() => getPixelPetManifest(previewState.pixelStyle))

const isCurrentStyleSyncedDefault = computed(
  () => defaultPixelStyle.value === previewState.pixelStyle && pixelStyleOverride.value === null
)

const defaultStyleActionLabel = computed(() => {
  if (isCurrentStyleSyncedDefault.value) return '已是桌面默认'
  if (savingDefaultStyle.value) return '保存中…'
  if (defaultPixelStyle.value === previewState.pixelStyle) return '同步到桌面'
  return '设为默认'
})

function shortStyleName(name: string): string {
  return name.replace(/^像素/, '')
}

function setStageBackdrop(mode: PetStageBackdropMode): void {
  stageBackdrop.value = mode
  try {
    window.localStorage.setItem(STORAGE_KEY_WORKBENCH_BACKDROP, mode)
  } catch {
    // Ignore storage errors
  }
}

function markActionTriggered(action: PetPreviewAction): void {
  lastTriggeredAction.value = action
  if (triggeredActionTimer !== null) {
    clearTimeout(triggeredActionTimer)
  }
  triggeredActionTimer = setTimeout(() => {
    lastTriggeredAction.value = null
    triggeredActionTimer = null
  }, 600)
}

function triggerPreviewAction(action: PetPreviewAction): void {
  markActionTriggered(action)
  if (action === 'gravity_drop') {
    sandbox.launchThrow('drop')
    return
  }
  if (previewState.activity !== 'idle') {
    setActivity('idle')
  }
  void nextTick(() => {
    viewportRef.value?.handleInteraction({ type: 'preview-action', action })
  })
}

function handleResetSandbox(): void {
  clearSuppressedStageClick()
  sandbox.resetSandbox()
}

function releaseStagePointerCapture(pointerId: number): void {
  try {
    if (stageContainerRef.value?.hasPointerCapture?.(pointerId)) {
      stageContainerRef.value.releasePointerCapture(pointerId)
    }
  } catch {
    // Ignore pointer capture errors for synthetic or already released pointers
  }
}

function handleWindowPointerMove(event: PointerEvent): void {
  if (!sandbox.isDragging.value) return
  if (lastProcessedDragMoveEvent === event) return
  lastProcessedDragMoveEvent = event
  sandbox.handlePointerMove(event)
}

function handleWindowPointerUp(event: PointerEvent): void {
  handleStagePointerUp(event)
}

function handleWindowPointerCancel(event: PointerEvent): void {
  handleStagePointerCancel(event)
}

function handleWindowBlur(): void {
  if (!sandbox.isDragging.value) return
  clearSuppressedStageClick()
  sandbox.cancelActiveDrag()
  cleanupDragCaptureAndListeners()
}

function attachWindowDragListeners(): void {
  if (windowDragListenersAttached || typeof window === 'undefined') return
  windowDragListenersAttached = true
  window.addEventListener('pointermove', handleWindowPointerMove)
  window.addEventListener('pointerup', handleWindowPointerUp)
  window.addEventListener('pointercancel', handleWindowPointerCancel)
  window.addEventListener('blur', handleWindowBlur)
}

function detachWindowDragListeners(): void {
  if (!windowDragListenersAttached || typeof window === 'undefined') return
  windowDragListenersAttached = false
  window.removeEventListener('pointermove', handleWindowPointerMove)
  window.removeEventListener('pointerup', handleWindowPointerUp)
  window.removeEventListener('pointercancel', handleWindowPointerCancel)
  window.removeEventListener('blur', handleWindowBlur)
}

function cleanupDragCaptureAndListeners(pointerId?: number | null): void {
  const targetPointerId = pointerId ?? activeDragPointerId
  activeDragPointerId = null
  lastProcessedDragMoveEvent = null
  detachWindowDragListeners()
  if (targetPointerId !== null) {
    releaseStagePointerCapture(targetPointerId)
  }
}

function handleStagePointerDown(event: PointerEvent): void {
  clearSuppressedStageClick()
  if (!sandbox.sandboxActive.value) return
  if (sandbox.handlePointerDown(event)) {
    activeDragPointerId = event.pointerId
    attachWindowDragListeners()
    try {
      stageContainerRef.value?.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore synthetic pointerId capture errors
    }
  }
}

function handleStagePointerMove(event: PointerEvent): void {
  if (sandbox.isDragging.value) {
    if (lastProcessedDragMoveEvent !== event) {
      lastProcessedDragMoveEvent = event
      sandbox.handlePointerMove(event)
    }
    return
  }
  const host = stageContainerRef.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return

  const localX = event.clientX - rect.left - sandbox.offsetX.value
  const localY = event.clientY - rect.top - sandbox.offsetY.value
  const bounds = resolveBoundsRect(viewportRef.value?.getInteractiveBounds())
  const result = gestureTracker.recordHoverMove(localX, localY, bounds, performance.now())
  if (result.look) {
    viewportRef.value?.handleInteraction({
      type: 'pointer-look',
      dx: result.look.dx,
      dy: result.look.dy
    })
  }
  if (result.headpatTriggered) {
    const hitZone = viewportRef.value?.resolveHitZone?.(localX, localY) ?? null
    viewportRef.value?.handleInteraction(
      hitZone ? { type: 'headpat', hitZone } : { type: 'headpat' }
    )
  }
}

function handleStagePointerUp(event: PointerEvent): void {
  if (!sandbox.handlePointerUp(event)) return
  cleanupDragCaptureAndListeners(event.pointerId)
  if (isPointInsideStage(event.clientX, event.clientY)) {
    armSuppressedStageClick()
  } else {
    clearSuppressedStageClick()
  }
}

function handleStagePointerCancel(event: PointerEvent): void {
  clearSuppressedStageClick()
  if (sandbox.handlePointerCancel(event)) {
    cleanupDragCaptureAndListeners(event.pointerId)
  }
}

function handleStageLostPointerCapture(event: PointerEvent): void {
  if (!sandbox.isDragging.value) return
  clearSuppressedStageClick()
  sandbox.handlePointerCancel(event)
  cleanupDragCaptureAndListeners(event.pointerId)
}

function handleStagePointerLeave(): void {
  if (sandbox.isDragging.value) return
  gestureTracker.resetHeadStroke()
  viewportRef.value?.handleInteraction({ type: 'pointer-clear' })
}

function handleStageClick(event: MouseEvent): void {
  if (suppressNextStageClick) {
    clearSuppressedStageClick()
    return
  }
  if (sandbox.isDragging.value) return
  const host = stageContainerRef.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  ) {
    return
  }

  const localX = event.clientX - rect.left - sandbox.offsetX.value
  const localY = event.clientY - rect.top - sandbox.offsetY.value
  if (!viewportRef.value?.hitTest(localX, localY)) return

  const comboCount = gestureTracker.recordPoke(performance.now())
  const hitZone = viewportRef.value?.resolveHitZone?.(localX, localY) ?? null
  viewportRef.value?.handleInteraction(
    hitZone ? { type: 'poke', comboCount, hitZone } : { type: 'poke', comboCount }
  )
}

onBeforeUnmount(() => {
  clearSuppressedStageClick()
  cleanupDragCaptureAndListeners()
  sandbox.dispose()
  gestureTracker.resetAll()
  if (triggeredActionTimer !== null) {
    clearTimeout(triggeredActionTimer)
    triggeredActionTimer = null
  }
})
</script>

<style scoped>
.workbench-shell {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--em-text);
  background: var(--em-bg);
}

.workbench-topbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: calc(var(--app-titlebar-height) + 4px) 20px 12px;
  border-bottom: 1px solid var(--em-border);
  background: var(--em-panel);
  box-shadow: var(--em-shadow-xs);
  box-sizing: border-box;
  user-select: none;
}

.topbar-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.topbar-title-group h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
  line-height: 1.2;
  color: var(--em-text);
  white-space: nowrap;
}

.runtime-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 9px;
  border-radius: var(--em-radius-pill);
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-muted);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.runtime-badge.online {
  border-color: color-mix(in srgb, var(--em-success) 34%, transparent);
  background: color-mix(in srgb, var(--em-success) 12%, transparent);
  color: var(--em-success);
}

.runtime-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--em-muted-2);
}

.runtime-badge.online .runtime-dot {
  background: var(--em-success);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--em-success) 20%, transparent);
}

.topbar-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.topbar-ghost-btn,
.topbar-primary-btn {
  height: var(--em-control-h-sm);
  padding: 0 12px;
  border-radius: var(--em-radius-sm);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.topbar-ghost-btn {
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.topbar-ghost-btn:hover {
  border-color: var(--em-border-strong);
  background: var(--em-panel-soft);
  color: var(--em-text);
}

.topbar-primary-btn {
  border: 1px solid var(--em-accent);
  background: var(--em-accent);
  color: #ffffff;
}

.topbar-primary-btn:hover {
  background: var(--em-accent-hover);
  border-color: var(--em-accent-hover);
}

.topbar-primary-btn.active {
  border-color: color-mix(in srgb, var(--em-accent) 36%, transparent);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.topbar-primary-btn.active:hover {
  background: var(--em-accent);
  border-color: var(--em-accent);
  color: #ffffff;
}

.topbar-ghost-btn:focus-visible,
.topbar-primary-btn:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.btn-icon {
  width: 14px;
  height: 14px;
}

.workbench-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 348px;
  overflow: hidden;
}

/* ── Left Hero Stage ── */

.stage-column {
  position: relative;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.stage-viewport-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}

.stage-viewport-wrap.sandbox-active {
  cursor: grab;
  touch-action: none;
}

.stage-viewport-wrap.sandbox-dragging {
  cursor: grabbing;
}

.sandbox-arena-frame {
  position: absolute;
  inset: 12px 12px 16px;
  z-index: 4;
  border: 1.5px dashed color-mix(in srgb, var(--em-accent) 42%, transparent);
  border-radius: var(--em-radius-md);
  pointer-events: none;
  transition:
    border-color 0.14s ease,
    box-shadow 0.14s ease;
}

.sandbox-arena-frame.on-dark {
  border-color: rgba(168, 186, 232, 0.32);
}

.sandbox-arena-frame.hit-left {
  border-left-color: var(--em-accent);
  box-shadow: inset 6px 0 14px -8px var(--em-accent);
}

.sandbox-arena-frame.hit-right {
  border-right-color: var(--em-accent);
  box-shadow: inset -6px 0 14px -8px var(--em-accent);
}

.sandbox-arena-frame.hit-top {
  border-top-color: var(--em-accent);
  box-shadow: inset 0 6px 14px -8px var(--em-accent);
}

.sandbox-arena-frame.hit-bottom {
  border-bottom-color: var(--em-accent);
  box-shadow: inset 0 -6px 14px -8px var(--em-accent);
}

.sandbox-telemetry-pill {
  position: absolute;
  left: 10px;
  bottom: 58px;
  padding: 3px 9px;
  border-radius: var(--em-radius-pill);
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 84%, transparent);
  color: var(--em-text-soft);
  font-size: 11px;
  font-weight: 700;
}

.sandbox-arena-frame.on-dark .sandbox-telemetry-pill {
  border-color: rgba(168, 186, 232, 0.22);
  background: rgba(20, 26, 42, 0.78);
  color: #e4ecff;
}

.stage-viewport {
  width: 100%;
  height: 100%;
}

.stage-hud-top {
  position: absolute;
  top: 14px;
  left: 14px;
  right: 14px;
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  pointer-events: none;
}

.stage-status-pill {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--em-radius-pill);
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 84%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--em-text-soft);
  font-size: var(--em-font-xs);
  box-shadow: var(--em-shadow-card);
  max-width: min(360px, 60%);
  overflow: hidden;
}

.stage-status-pill strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 700;
}

.stage-status-pill.on-dark {
  border-color: rgba(168, 186, 232, 0.2);
  background: rgba(20, 26, 42, 0.78);
  color: #e4ecff;
}

.hud-activity-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: 0 0 7px;
  background: var(--em-muted-2);
}

.hud-activity-dot.idle {
  background: var(--em-cyan);
}

.hud-activity-dot.thinking {
  background: var(--em-violet);
}

.hud-activity-dot.talking {
  background: var(--em-accent);
}

.hud-activity-dot.error {
  background: var(--em-danger);
}

.backdrop-switcher {
  pointer-events: auto;
  display: inline-grid;
  grid-template-columns: repeat(3, auto);
  padding: 3px;
  border-radius: var(--em-radius-pill);
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 82%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: var(--em-shadow-card);
}

.backdrop-switcher.on-dark {
  border-color: rgba(168, 186, 232, 0.2);
  background: rgba(20, 26, 42, 0.78);
}

.backdrop-switcher button {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--em-radius-pill);
  background: transparent;
  color: var(--em-muted);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.backdrop-switcher.on-dark button {
  color: #9aa8ca;
}

.backdrop-switcher button.active {
  background: var(--em-accent);
  color: #ffffff;
}

.stage-action-dock {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  z-index: 6;
  max-width: calc(100% - 28px);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 5px 6px;
  border-radius: var(--em-radius-md);
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 86%, transparent);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: var(--em-shadow-card);
}

.stage-action-dock.on-dark {
  border-color: rgba(168, 186, 232, 0.2);
  background: rgba(20, 26, 42, 0.82);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
}

.dock-action-btn {
  height: 30px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--em-radius-sm);
  background: transparent;
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--em-font-xs);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.stage-action-dock.on-dark .dock-action-btn {
  color: #d6e0fa;
}

.dock-action-btn:hover {
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.dock-action-btn:active,
.dock-action-btn.triggered {
  transform: scale(0.95);
  border-color: color-mix(in srgb, var(--em-accent) 34%, transparent);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.dock-action-emoji {
  font-size: 13px;
  line-height: 1;
}

/* ── Right Precision Inspector ── */

.inspector-pane {
  height: 100%;
  min-height: 0;
  border-left: 1px solid var(--em-border);
  background: var(--em-panel);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.inspector-tabs-bar {
  flex: 0 0 auto;
  padding: 12px 16px;
  border-bottom: 1px solid var(--em-border);
}

.recessed-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 3px;
  border-radius: var(--em-radius-sm);
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  gap: 3px;
}

.recessed-tabs button {
  height: 30px;
  border: 0;
  border-radius: var(--em-radius-xs);
  background: transparent;
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.recessed-tabs button:hover {
  color: var(--em-text);
}

.recessed-tabs button.active {
  background: var(--em-panel);
  color: var(--em-text);
  box-shadow: var(--em-shadow-xs);
}

.inspector-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px;
  display: flex;
  flex-direction: column;
}

.inspector-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 18px;
  animation: em-panel-enter var(--em-duration-micro) var(--em-ease-out);
}

.inspector-section {
  display: grid;
  gap: 9px;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.section-title {
  color: var(--em-muted);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.03em;
}

.inline-sync-btn {
  height: 24px;
  padding: 0 9px;
  border-radius: var(--em-radius-pill);
  border: 1px solid color-mix(in srgb, var(--em-accent) 36%, transparent);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease;
}

.inline-sync-btn:hover:not(:disabled) {
  background: var(--em-accent);
  border-color: var(--em-accent);
  color: #ffffff;
}

.inline-sync-btn.synced,
.inline-sync-btn:disabled {
  border-color: var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-muted);
  cursor: default;
}

/* 3-col visual pet style selector */

.style-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.style-tile {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 12px 6px 10px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel-soft);
  color: var(--em-text);
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.style-tile:hover {
  border-color: color-mix(in srgb, var(--em-accent) 36%, transparent);
  transform: translateY(-1px);
}

.style-tile.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
  box-shadow: var(--em-shadow-card);
}

.tile-default-tag {
  position: absolute;
  top: 5px;
  right: 5px;
  padding: 1px 5px;
  border-radius: var(--em-radius-pill);
  font-size: 9px;
  font-weight: 800;
  color: var(--em-accent-strong);
  background: var(--em-panel);
  border: 1px solid color-mix(in srgb, var(--em-accent) 26%, transparent);
}

.tile-name {
  font-size: var(--em-font-xs);
  font-weight: 700;
  color: var(--em-text);
}

.style-trait-caption {
  margin: 0;
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  line-height: 1.4;
}

/* Recessed Segmented Track */

.recessed-track {
  display: grid;
  padding: 3px;
  gap: 3px;
  border-radius: var(--em-radius-sm);
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
}

.recessed-track.cols-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.recessed-track.cols-4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.recessed-track.cols-6 {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}

.recessed-track button {
  min-width: 0;
  height: 30px;
  border: 0;
  border-radius: var(--em-radius-xs);
  background: transparent;
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.recessed-track button:hover:not(:disabled) {
  color: var(--em-text);
}

.recessed-track button:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.recessed-track button.active {
  background: var(--em-panel);
  color: var(--em-accent-strong);
  box-shadow: var(--em-shadow-xs);
}

.scale-track button {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 0 2px;
}

.scale-value-pill {
  font-size: var(--em-font-xs);
  font-weight: 800;
  color: var(--em-accent-strong);
  font-variant-numeric: tabular-nums;
}

/* 5-col balanced emotion tiles */

.emotion-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}

.emotion-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 8px 2px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.emotion-tile:hover {
  border-color: color-mix(in srgb, var(--em-accent) 34%, transparent);
  transform: translateY(-1px);
}

.emotion-tile.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.emotion-emoji {
  font-size: 16px;
  line-height: 1.1;
}

.inspector-tip-box {
  margin-top: auto;
  padding: 11px 12px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel-soft);
  display: grid;
  gap: 4px;
}

.inspector-tip-box strong {
  font-size: var(--em-font-xs);
  color: var(--em-text);
}

.inspector-tip-box p {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--em-muted);
}

/* Grouped macOS Inset Card */

.grouped-card {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel-soft);
  overflow: hidden;
}

.grouped-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 12px;
  border: 0;
  border-bottom: 1px solid var(--em-border);
  background: transparent;
  text-align: left;
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color var(--em-duration-fast) ease;
}

.grouped-row:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: -2px;
}

.grouped-row:last-child {
  border-bottom: 0;
}

.grouped-row:not(.static-row):hover:not(:disabled) {
  background: var(--em-accent-soft);
}

.grouped-row:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.grouped-row.static-row {
  cursor: default;
}

.grouped-row-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.grouped-row-copy strong {
  font-size: var(--em-font-sm);
  color: var(--em-text);
}

.grouped-row-copy small {
  font-size: 11px;
  line-height: 1.35;
  color: var(--em-muted);
}

.pill-switch {
  flex: 0 0 auto;
  width: 36px;
  height: 20px;
  border-radius: var(--em-radius-pill);
  background: rgba(133, 146, 179, 0.36);
  padding: 2px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  transition: background-color var(--em-duration-fast) ease;
}

.pill-switch.active {
  background: var(--em-accent);
}

.pill-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 22, 39, 0.24);
  transform: translateX(0);
  transition: transform var(--em-duration-fast) ease;
}

.pill-switch.active .pill-thumb {
  transform: translateX(16px);
}

.row-action-btn {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text-soft);
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.row-action-btn:hover {
  border-color: var(--em-accent);
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.shortcut-list {
  display: grid;
  gap: 7px;
  padding: 11px 12px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel-soft);
}

.shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 11.5px;
  color: var(--em-muted);
}

.shortcut-row kbd {
  flex: 0 0 auto;
  padding: 2px 7px;
  border-radius: var(--em-radius-xs);
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
}

@media (prefers-reduced-motion: reduce) {
  .inspector-body {
    animation: none;
  }

  .dock-action-btn:active,
  .dock-action-btn.triggered,
  .style-tile:hover,
  .emotion-tile:hover {
    transform: none;
  }
}

@media (max-width: 920px) {
  .workbench-shell {
    height: 100%;
    overflow: hidden;
  }

  .workbench-topbar {
    flex-wrap: wrap;
  }

  .workbench-body {
    grid-template-columns: 1fr;
    overflow-x: hidden;
    overflow-y: auto;
  }

  .stage-column {
    height: 440px;
    min-height: 400px;
  }

  .inspector-pane {
    height: auto;
    border-left: 0;
    border-top: 1px solid var(--em-border);
  }

  .inspector-scroll {
    overflow: visible;
  }
}
</style>
