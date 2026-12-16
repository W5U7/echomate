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
        <button class="desktop-pet-button" type="button" @click="toggleDesktopPet">
          <Monitor class="button-icon" />
          <span>桌宠窗口</span>
        </button>
        <div class="status-pill">
          <span class="status-dot"></span>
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
  { value: 'yawn', label: '打哈欠' },
  { value: 'napping', label: '小憩打盹' }
]

const {
  activityOptions,
  defaultPixelStyle,
  emotionOptions,
  live2DModelIdModel,
  live2DModelOptions,
  live2dUiEnabled,
  pixelStyleOptions,
  previewModelId,
  previewRendererPreferences,
  previewState,
  rendererOptions,
  savingDefaultStyle,
  setActivity,
  setDefaultPixelStyle,
  setEmotion,
  setPixelStyle,
  setRenderer,
  statusText,
  talkingSignal,
  toggleDesktopPet
} = useLive2DPreview()

function triggerPreviewAction(action: PetPreviewAction): void {
  if (previewState.activity !== 'idle') {
    setActivity('idle')
  }
  if (
    (action === 'yawn' || action === 'napping' || action === 'species_special') &&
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
