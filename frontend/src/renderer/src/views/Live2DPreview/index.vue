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
          :class="{ 'is-pixel-interactive': isPixelMode }"
          @pointermove="handleStagePointerMove"
          @pointerleave="handleStagePointerLeave"
          @click="handleStageClick"
        >
          <PetViewport
            ref="viewportRef"
            class="stage-viewport"
            :activity="previewState.activity"
            :backdrop-mode="stageBackdrop"
            :emotion="previewState.emotion"
            :model-id="previewModelId"
            :renderer-preferences="previewRendererPreferences"
            :show-overlay="false"
            :show-status-message="true"
            :talking-signal="talkingSignal"
            variant="preview"
          />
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
          v-if="isPixelMode"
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
          <template v-if="activeInspectorTab === 'appearance'">
            <section v-if="live2dUiEnabled" class="inspector-section">
              <div class="section-header">
                <span class="section-title">渲染引擎</span>
              </div>
              <div class="recessed-track cols-2" role="radiogroup" aria-label="渲染引擎">
                <button
                  v-for="option in rendererOptions"
                  :key="option.value"
                  type="button"
                  role="radio"
                  :aria-checked="previewState.renderer === option.value"
                  :class="{ active: previewState.renderer === option.value }"
                  @click="setRenderer(option.value)"
                >
                  {{ option.label }}
                </button>
              </div>
            </section>

            <section v-if="isPixelMode" class="inspector-section">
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

            <section v-else-if="live2dUiEnabled" class="inspector-section">
              <div class="section-header">
                <span class="section-title">Live2D 模型</span>
              </div>
              <select
                v-model="live2DModelIdModel"
                class="model-select"
                :disabled="live2DModelOptions.length === 0"
              >
                <option v-if="live2DModelOptions.length === 0" value="">未安装模型</option>
                <option v-for="option in live2DModelOptions" :key="option.id" :value="option.id">
                  {{ option.label }}
                </option>
              </select>
              <p v-if="live2DModelOptions.length === 0" class="section-hint">
                未安装 Live2D 模型；请按 docs/live2d-setup.md 放入 Cubism Core 与 manifest.json。
              </p>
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

            <div v-if="isPixelMode" class="inspector-tip-box">
              <strong>舞台支持直接互动</strong>
              <p>单击画布轻戳、连点触发彩蛋、来回轻抚头部触发摸头杀，或使用底部悬浮栏一键试玩。</p>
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
                  v-if="isPixelMode"
                  type="button"
                  class="grouped-row"
                  :disabled="savingGravityEnabled"
                  :aria-pressed="gravityEnabled"
                  @click="toggleGravityEnabled"
                >
                  <span class="grouped-row-copy">
                    <strong>物理重力模式</strong>
                    <small>拖拽抛掷后受重力落体并在屏幕边缘弹跳</small>
                  </span>
                  <span class="pill-switch" :class="{ active: gravityEnabled }" aria-hidden="true">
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
                  <kbd>双击桌宠</kbd>
                  <span>打开当前伙伴聊天窗口</span>
                </div>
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
      </aside>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { Monitor, RefreshRight } from '@element-plus/icons-vue'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import PetViewport, { type PetViewportExposed } from '@renderer/components/pet/PetViewport.vue'
import PixelPetThumbnail from '@renderer/components/pet/PixelPetThumbnail.vue'
import type { PetPreviewAction } from '@renderer/pet/rendererContract'
import type { Live2DEmotion } from '@shared/live2dModelContract'

import { useLive2DPreview } from './useLive2DPreview'
import type { PetStageBackdropMode } from './useLive2DStage'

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

const viewportRef = ref<PetViewportExposed | null>(null)
const stageContainerRef = ref<HTMLElement | null>(null)
const activeInspectorTab = ref<InspectorTab>('appearance')
const stageBackdrop = ref<PetStageBackdropMode>(readStoredBackdrop())
const lastTriggeredAction = ref<PetPreviewAction | null>(null)

let triggeredActionTimer: ReturnType<typeof setTimeout> | null = null
let pokeComboCount = 0
let lastPokeAtMs = 0
let lastStrokeX: number | null = null
let lastStrokeDir = 0
let strokeReversals = 0
let lastHeadpatAtMs = 0

const {
  activityOptions,
  alwaysOnTop,
  defaultPixelStyle,
  emotionOptions,
  gravityEnabled,
  live2DModelIdModel,
  live2DModelOptions,
  live2dUiEnabled,
  petVisible,
  pixelStyleOptions,
  pixelStyleOverride,
  previewModelId,
  previewRendererPreferences,
  previewState,
  rendererOptions,
  resetPetPosition,
  savingAlwaysOnTop,
  savingDefaultStyle,
  savingGravityEnabled,
  savingScale,
  scaleMultiplier,
  scaleOptions,
  setActivity,
  setDefaultPixelStyle,
  setEmotion,
  setPetScale,
  setPixelStyle,
  setRenderer,
  statusText,
  talkingSignal,
  toggleAlwaysOnTop,
  toggleDesktopPet,
  toggleGravityEnabled
} = useLive2DPreview()

const isPixelMode = computed(() => !live2dUiEnabled || previewState.renderer === 'pixel')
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
  if (previewState.activity !== 'idle') {
    setActivity('idle')
  }
  if (
    (action === 'yawn' ||
      action === 'napping' ||
      action === 'species_special' ||
      action === 'mini_stretch') &&
    previewState.emotion !== 'calm'
  ) {
    setEmotion('calm')
  }
  void nextTick(() => {
    viewportRef.value?.handleInteraction({ type: 'preview-action', action })
  })
}

function handleStagePointerMove(event: PointerEvent): void {
  if (!isPixelMode.value) return
  const host = stageContainerRef.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return

  const relX = (event.clientX - rect.left) / rect.width
  const relY = (event.clientY - rect.top) / rect.height
  const dx = Math.max(-1, Math.min(1, (relX - 0.5) * 2))
  const dy = Math.max(-1, Math.min(1, (relY - 0.5) * 2))
  viewportRef.value?.handleInteraction({ type: 'pointer-look', dx, dy })

  const inHeadZone = relX >= 0.3 && relX <= 0.7 && relY >= 0.24 && relY <= 0.56
  if (!inHeadZone) {
    lastStrokeX = null
    lastStrokeDir = 0
    strokeReversals = 0
    return
  }

  if (lastStrokeX !== null) {
    const deltaX = event.clientX - lastStrokeX
    if (Math.abs(deltaX) >= 10) {
      const dir = deltaX > 0 ? 1 : -1
      if (lastStrokeDir !== 0 && dir !== lastStrokeDir) {
        strokeReversals += 1
        const now = performance.now()
        if (strokeReversals >= 2 && now - lastHeadpatAtMs >= 950) {
          lastHeadpatAtMs = now
          strokeReversals = 0
          viewportRef.value?.handleInteraction({ type: 'headpat' })
        }
      }
      lastStrokeDir = dir
      lastStrokeX = event.clientX
    }
  } else {
    lastStrokeX = event.clientX
  }
}

function handleStagePointerLeave(): void {
  lastStrokeX = null
  lastStrokeDir = 0
  strokeReversals = 0
  if (isPixelMode.value) {
    viewportRef.value?.handleInteraction({ type: 'pointer-clear' })
  }
}

function handleStageClick(event: MouseEvent): void {
  if (!isPixelMode.value) return
  const host = stageContainerRef.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return

  const relX = (event.clientX - rect.left) / rect.width
  const relY = (event.clientY - rect.top) / rect.height
  const inPetCenter = relX >= 0.24 && relX <= 0.76 && relY >= 0.2 && relY <= 0.8
  if (!inPetCenter) return

  const now = performance.now()
  if (now - lastPokeAtMs <= 900) {
    pokeComboCount += 1
  } else {
    pokeComboCount = 1
  }
  lastPokeAtMs = now
  viewportRef.value?.handleInteraction({ type: 'poke', comboCount: pokeComboCount })
}

onBeforeUnmount(() => {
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
  border-radius: 999px;
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-muted);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.runtime-badge.online {
  border-color: rgba(47, 158, 68, 0.34);
  background: rgba(47, 158, 68, 0.12);
  color: #2b8a3e;
}

.runtime-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--em-muted-2);
}

.runtime-badge.online .runtime-dot {
  background: #2f9e44;
  box-shadow: 0 0 0 3px rgba(47, 158, 68, 0.2);
}

.topbar-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.topbar-ghost-btn,
.topbar-primary-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease,
    transform 0.12s ease;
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
  background: var(--em-accent-strong);
  border-color: var(--em-accent-strong);
}

.topbar-primary-btn.active {
  border-color: rgba(82, 119, 255, 0.36);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.topbar-primary-btn.active:hover {
  background: var(--em-accent);
  border-color: var(--em-accent);
  color: #ffffff;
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
}

.stage-viewport-wrap.is-pixel-interactive {
  cursor: pointer;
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
  border-radius: 999px;
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 84%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--em-text-soft);
  font-size: 12px;
  box-shadow: 0 4px 16px rgba(15, 22, 39, 0.08);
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
  border-radius: 999px;
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 82%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 4px 16px rgba(15, 22, 39, 0.08);
}

.backdrop-switcher.on-dark {
  border-color: rgba(168, 186, 232, 0.2);
  background: rgba(20, 26, 42, 0.78);
}

.backdrop-switcher button {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--em-muted);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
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
  border-radius: 14px;
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 86%, transparent);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: 0 12px 32px rgba(15, 22, 39, 0.14);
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
  border-radius: 9px;
  background: transparent;
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    border-color 0.14s ease,
    transform 0.1s ease;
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
  border-color: rgba(82, 119, 255, 0.34);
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
  border-radius: 9px;
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  gap: 3px;
}

.recessed-tabs button {
  height: 30px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    box-shadow 0.15s ease;
}

.recessed-tabs button:hover {
  color: var(--em-text);
}

.recessed-tabs button.active {
  background: var(--em-panel);
  color: var(--em-text);
  box-shadow: 0 1px 4px rgba(15, 22, 39, 0.1);
}

.inspector-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 18px;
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

.section-hint {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.45;
}

.inline-sync-btn {
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid rgba(82, 119, 255, 0.36);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    border-color 0.14s ease;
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
  border-radius: 10px;
  background: var(--em-panel-soft);
  color: var(--em-text);
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease,
    box-shadow 0.15s ease,
    transform 0.12s ease;
}

.style-tile:hover {
  border-color: rgba(82, 119, 255, 0.36);
  transform: translateY(-1px);
}

.style-tile.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
  box-shadow: 0 4px 14px rgba(82, 119, 255, 0.14);
}

.tile-default-tag {
  position: absolute;
  top: 5px;
  right: 5px;
  padding: 1px 5px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 800;
  color: var(--em-accent-strong);
  background: var(--em-panel);
  border: 1px solid rgba(82, 119, 255, 0.24);
}

.tile-name {
  font-size: 12px;
  font-weight: 700;
  color: var(--em-text);
}

.style-trait-caption {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.4;
}

/* Recessed Segmented Track */

.recessed-track {
  display: grid;
  padding: 3px;
  gap: 3px;
  border-radius: 9px;
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
}

.recessed-track.cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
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
  border-radius: 6px;
  background: transparent;
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease;
}

.recessed-track button:hover:not(:disabled) {
  color: var(--em-text);
}

.recessed-track button.active {
  background: var(--em-panel);
  color: var(--em-accent-strong);
  box-shadow: 0 1px 4px rgba(15, 22, 39, 0.1);
}

.scale-track button {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 0 2px;
}

.scale-value-pill {
  font-size: 12px;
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
  border-radius: 9px;
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease,
    color 0.14s ease,
    transform 0.1s ease;
}

.emotion-tile:hover {
  border-color: rgba(82, 119, 255, 0.34);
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

.model-select {
  width: 100%;
  height: 36px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  color: var(--em-text);
  padding: 0 10px;
  font-size: 13px;
  font-weight: 600;
  outline: none;
}

.model-select:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.inspector-tip-box {
  margin-top: auto;
  padding: 11px 12px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-panel-soft);
  display: grid;
  gap: 4px;
}

.inspector-tip-box strong {
  font-size: 12px;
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
  border-radius: 10px;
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
  transition: background-color 0.14s ease;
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
  font-size: 13px;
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
  border-radius: 999px;
  background: rgba(133, 146, 179, 0.36);
  padding: 2px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  transition: background-color 0.16s ease;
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
  transition: transform 0.16s ease;
}

.pill-switch.active .pill-thumb {
  transform: translateX(16px);
}

.row-action-btn {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--em-border);
  border-radius: 7px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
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
  border-radius: 10px;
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
  border-radius: 5px;
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
}

@media (max-width: 920px) {
  .workbench-shell {
    height: auto;
    min-height: 100%;
    overflow: auto;
  }

  .workbench-topbar {
    flex-wrap: wrap;
  }

  .workbench-body {
    grid-template-columns: 1fr;
    overflow: visible;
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
