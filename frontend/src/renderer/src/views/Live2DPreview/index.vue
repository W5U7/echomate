<template>
  <main class="live2d-preview-page">
    <header class="preview-header">
      <div>
        <span class="section-kicker">桌面伙伴</span>
        <h1>桌宠工作台</h1>
        <p>
          {{
            live2dUiEnabled
              ? '切换像素桌宠或 Live2D 渲染器，实时预览状态与情绪。'
              : '切换像素桌宠风格，实时预览状态与情绪。'
          }}
        </p>
      </div>
      <div class="header-actions">
        <button
          class="desktop-pet-button"
          :class="{ active: petVisible }"
          type="button"
          @click="toggleDesktopPet"
        >
          <Monitor class="button-icon" />
          <span>{{ petVisible ? '隐藏桌宠' : '唤起桌宠' }}</span>
        </button>
        <div class="status-pill">
          <span class="status-dot" :class="{ online: petVisible }"></span>
          <strong>{{ statusText }}</strong>
        </div>
      </div>
    </header>

    <section class="preview-layout">
      <PetViewport
        ref="viewportRef"
        class="preview-stage"
        :activity="previewState.activity"
        :emotion="previewState.emotion"
        :model-id="previewModelId"
        :renderer-preferences="previewRendererPreferences"
        :show-overlay="true"
        :show-status-message="true"
        :talking-signal="talkingSignal"
        variant="preview"
      />

      <aside class="control-panel">
        <section v-if="live2dUiEnabled" class="control-group">
          <span class="control-label">渲染器</span>
          <div class="segmented">
            <button
              v-for="option in rendererOptions"
              :key="option.value"
              type="button"
              :class="{ active: previewState.renderer === option.value }"
              @click="setRenderer(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </section>

        <section v-if="!live2dUiEnabled || previewState.renderer === 'pixel'" class="control-group">
          <span class="control-label">宠物风格</span>
          <div class="style-card-list">
            <button
              v-for="option in pixelStyleOptions"
              :key="option.style"
              type="button"
              class="style-card"
              :class="{ active: previewState.pixelStyle === option.style }"
              @click="setPixelStyle(option.style)"
            >
              <PixelPetThumbnail
                :activity="previewState.activity"
                :emotion="previewState.emotion"
                :size="40"
                :style-id="option.style"
              />
              <span class="style-card-copy">
                <span class="style-card-title">
                  <strong>{{ option.name }}</strong>
                  <span v-if="defaultPixelStyle === option.style" class="default-badge">默认</span>
                </span>
                <small>{{ option.trait }}</small>
              </span>
            </button>
          </div>
          <button
            class="default-style-button"
            type="button"
            :disabled="savingDefaultStyle || defaultPixelStyle === previewState.pixelStyle"
            @click="setDefaultPixelStyle"
          >
            {{
              defaultPixelStyle === previewState.pixelStyle
                ? '当前已是默认桌宠风格'
                : savingDefaultStyle
                  ? '保存中…'
                  : '设为默认桌宠风格'
            }}
          </button>
        </section>

        <section v-else-if="live2dUiEnabled" class="control-group">
          <span class="control-label">Live2D 模型</span>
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
          <p v-if="live2DModelOptions.length === 0" class="control-hint">
            未安装 Live2D 模型；如需使用请按 docs/live2d-setup.md 放入 Cubism Core 与
            manifest.json。
          </p>
        </section>

        <section class="control-group">
          <span class="control-label">状态</span>
          <div class="segmented">
            <button
              v-for="option in activityOptions"
              :key="option.value"
              type="button"
              :class="{ active: previewState.activity === option.value }"
              @click="setActivity(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </section>

        <section class="control-group">
          <span class="control-label">情绪</span>
          <div class="segmented">
            <button
              v-for="option in emotionOptions"
              :key="option.value"
              type="button"
              :class="{ active: previewState.emotion === option.value }"
              @click="setEmotion(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </section>

        <section class="control-group">
          <span class="control-label">桌面窗口控制</span>
          <div class="scale-grid">
            <button
              v-for="option in scaleOptions"
              :key="option.value"
              type="button"
              :class="{ active: scaleMultiplier === option.value }"
              :disabled="savingScale"
              @click="setPetScale(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
          <div class="window-quick-actions">
            <button
              class="gravity-toggle-card compact"
              :class="{ active: alwaysOnTop }"
              type="button"
              :disabled="savingAlwaysOnTop"
              :aria-pressed="alwaysOnTop"
              @click="toggleAlwaysOnTop"
            >
              <span class="gravity-toggle-copy">
                <strong>保持置顶</strong>
                <small>始终显示在其他应用上方</small>
              </span>
              <span class="gravity-switch" :class="{ active: alwaysOnTop }" aria-hidden="true">
                <span class="gravity-switch-thumb"></span>
              </span>
            </button>
            <button class="reset-position-button" type="button" @click="resetPetPosition">
              重置桌宠位置
            </button>
          </div>
        </section>

        <section v-if="!live2dUiEnabled || previewState.renderer === 'pixel'" class="control-group">
          <span class="control-label">物理重力</span>
          <button
            class="gravity-toggle-card"
            :class="{ active: gravityEnabled }"
            type="button"
            :disabled="savingGravityEnabled"
            :aria-pressed="gravityEnabled"
            @click="toggleGravityEnabled"
          >
            <span class="gravity-toggle-copy">
              <strong>重力模式（可选）</strong>
              <small>拖拽抛掷后受重力落体，触底及撞墙弹性反弹</small>
            </span>
            <span class="gravity-switch" :class="{ active: gravityEnabled }" aria-hidden="true">
              <span class="gravity-switch-thumb"></span>
            </span>
          </button>
        </section>

        <section v-if="!live2dUiEnabled || previewState.renderer === 'pixel'" class="control-group">
          <span class="control-label">趣味互动试玩</span>
          <div class="segmented">
            <button
              v-for="action in previewActions"
              :key="action.value"
              type="button"
              @click="triggerPreviewAction(action.value)"
            >
              {{ action.label }}
            </button>
          </div>
        </section>
      </aside>
    </section>
  </main>
</template>

<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { Monitor } from '@element-plus/icons-vue'

import PetViewport, { type PetViewportExposed } from '@renderer/components/pet/PetViewport.vue'
import PixelPetThumbnail from '@renderer/components/pet/PixelPetThumbnail.vue'
import type { PetPreviewAction } from '@renderer/pet/rendererContract'

import { useLive2DPreview } from './useLive2DPreview'

const viewportRef = ref<PetViewportExposed | null>(null)
const previewActions: ReadonlyArray<{ value: PetPreviewAction; label: string }> = [
  { value: 'headpat', label: '摸头杀' },
  { value: 'poke', label: '轻戳一下' },
  { value: 'poke_angry', label: '连戳彩蛋' },
  { value: 'species_special', label: '专属彩蛋' },
  { value: 'gravity_drop', label: '重力抛落' },
  { value: 'mini_stretch', label: '伸个懒腰' },
  { value: 'yawn', label: '打哈欠' },
  { value: 'napping', label: '小憩打盹' }
]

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

function triggerPreviewAction(action: PetPreviewAction): void {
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
</script>

<style scoped>
.live2d-preview-page {
  width: 100%;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--em-text);
  padding: 10px 10px 22px;
  box-sizing: border-box;
}

.preview-header {
  width: 100%;
  max-width: 1180px;
  margin: 0 auto;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  min-height: 142px;
  border: 1px solid rgba(197, 208, 234, 0.84);
  border-radius: 8px;
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.14), transparent 42%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.15), transparent 48%), rgba(255, 255, 255, 0.9);
  padding: 24px 26px;
  box-sizing: border-box;
  box-shadow: 0 16px 36px rgba(31, 38, 54, 0.08);
}

.section-kicker {
  display: block;
  margin-bottom: 6px;
  color: var(--em-accent);
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0;
}

.preview-header h1 {
  margin: 0;
  font-size: 30px;
  line-height: 1.2;
}

.preview-header p {
  margin: 8px 0 0;
  color: var(--em-muted);
  font-size: 14px;
}

.header-actions {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.desktop-pet-button {
  height: 36px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  background: #ffffff;
  color: var(--em-text-soft);
  padding: 0 12px;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.desktop-pet-button:hover {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.desktop-pet-button.active {
  border-color: var(--em-accent);
  background: var(--em-accent);
  color: #ffffff;
}

.status-dot.online {
  background: #2f9e44;
  box-shadow: 0 0 0 3px rgba(47, 158, 68, 0.18);
}

.scale-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.scale-grid button {
  height: 32px;
  border: 1px solid var(--em-border);
  border-radius: 7px;
  background: #ffffff;
  color: var(--em-text-soft);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.scale-grid button:hover:not(:disabled) {
  background: var(--em-accent-soft);
  border-color: rgba(82, 119, 255, 0.34);
  color: var(--em-accent-strong);
}

.scale-grid button.active {
  border-color: var(--em-accent);
  background: var(--em-accent);
  color: #ffffff;
}

.window-quick-actions {
  display: grid;
  gap: 8px;
}

.gravity-toggle-card.compact {
  padding: 8px 10px;
}

.reset-position-button {
  height: 34px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: #ffffff;
  color: var(--em-text-soft);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.reset-position-button:hover {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
  color: var(--em-text);
}

.button-icon {
  width: 16px;
  height: 16px;
}

.status-pill {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.82);
  padding: 8px 12px;
  color: var(--em-text-soft);
  font-size: 13px;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--em-accent);
}

.preview-layout {
  width: 100%;
  max-width: 1180px;
  margin: 0 auto;
  flex: 0 0 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 12px;
  padding-bottom: 14px;
  box-sizing: border-box;
}

.preview-stage {
  align-self: start;
  height: 520px;
  min-height: 480px;
  border: 1px solid rgba(197, 208, 234, 0.92);
  border-radius: 8px;
  box-shadow: 0 16px 36px rgba(31, 38, 54, 0.08);
  overflow: hidden;
}

.control-panel {
  align-self: start;
  display: grid;
  gap: 12px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.92);
  padding: 14px;
  box-shadow: 0 12px 30px rgba(31, 38, 54, 0.07);
}

.control-group {
  display: grid;
  gap: 8px;
  border-bottom: 1px solid var(--em-border);
  padding-bottom: 12px;
}

.control-group:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}

.control-label {
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 800;
}

.control-hint {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.45;
}

.style-card-list {
  display: grid;
  gap: 8px;
}

.style-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: #ffffff;
  color: var(--em-text);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}

.style-card:hover {
  border-color: rgba(82, 119, 255, 0.36);
  background: rgba(82, 119, 255, 0.04);
}

.style-card.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
  box-shadow: 0 4px 12px rgba(82, 119, 255, 0.12);
}

.style-card-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.style-card-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.style-card-title strong {
  font-size: 13px;
  color: var(--em-text);
}

.style-card-copy small {
  font-size: 11px;
  color: var(--em-muted);
}

.default-badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  color: var(--em-accent-strong);
  background: rgba(82, 119, 255, 0.14);
}

.default-style-button {
  height: 34px;
  border: 1px solid rgba(82, 119, 255, 0.36);
  border-radius: 8px;
  background: #ffffff;
  color: var(--em-accent-strong);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.default-style-button:hover:not(:disabled) {
  background: var(--em-accent-soft);
}

.default-style-button:disabled {
  border-color: var(--em-border);
  color: var(--em-muted);
  cursor: default;
}

.model-select {
  width: 100%;
  height: 36px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: #ffffff;
  color: var(--em-text-soft);
  padding: 0 10px;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  outline: none;
}

.model-select:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.segmented {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.segmented button {
  min-width: 0;
  height: 36px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: #ffffff;
  color: var(--em-text-soft);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.segmented button:hover {
  background: var(--em-accent-soft);
  border-color: rgba(82, 119, 255, 0.34);
  color: var(--em-accent-strong);
}

.segmented button.active {
  border-color: var(--em-accent);
  background: var(--em-accent);
  color: #ffffff;
}

.gravity-toggle-card {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: #ffffff;
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}

.gravity-toggle-card:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.42);
  background: var(--em-accent-soft);
}

.gravity-toggle-card.active {
  border-color: var(--em-accent);
  background: rgba(82, 119, 255, 0.1);
  box-shadow: 0 4px 12px rgba(82, 119, 255, 0.12);
}

.gravity-toggle-card:disabled {
  opacity: 0.65;
  cursor: default;
}

.gravity-toggle-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.gravity-toggle-copy strong {
  font-size: 13px;
  color: var(--em-text);
}

.gravity-toggle-copy small {
  font-size: 11px;
  line-height: 1.35;
  color: var(--em-muted);
}

.gravity-switch {
  flex: 0 0 auto;
  width: 38px;
  height: 22px;
  border-radius: 999px;
  background: rgba(133, 146, 179, 0.36);
  padding: 2px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  transition: background-color 0.16s ease;
}

.gravity-switch.active {
  background: var(--em-accent);
}

.gravity-switch-thumb {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(31, 38, 54, 0.22);
  transform: translateX(0);
  transition: transform 0.16s ease;
}

.gravity-switch.active .gravity-switch-thumb {
  transform: translateX(16px);
}

@media (max-width: 920px) {
  .preview-header {
    align-items: flex-start;
    flex-direction: column;
  }

  .header-actions {
    align-items: flex-start;
    flex-direction: column;
  }

  .preview-layout {
    grid-template-columns: 1fr;
  }

  .preview-stage {
    min-height: 460px;
  }

  .control-panel {
    align-self: stretch;
  }
}
</style>
