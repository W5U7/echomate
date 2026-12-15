<template>
  <main class="live2d-preview-page">
    <header class="preview-header">
      <div>
        <span class="section-kicker">Live2D</span>
        <h1>桌宠工作台</h1>
        <p>调整模型、情绪和运行状态。</p>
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
      <Live2DStage
        v-if="currentModel"
        class="preview-stage"
        :activity="previewState.activity"
        :emotion="previewState.emotion"
        :expression="null"
        :model-id="previewState.modelId"
        :motion-request="null"
        :model-scale="currentModel.previewScale"
        :model-url="currentModel.modelUrl"
        :model-y-offset="currentModel.previewYOffset"
        variant="preview"
        :show-overlay="true"
        :show-status-message="true"
      />
      <section v-else class="preview-stage preview-empty">
        <p>未安装可渲染的 Live2D 模型。</p>
        <p>
          请阅读仓库根目录的 docs/live2d-setup.md，放入 Cubism 4 Core 与带 manifest.json
          的模型文件夹。
        </p>
      </section>

      <aside class="control-panel">
        <section class="control-group">
          <span class="control-label">模型</span>
          <select v-model="modelIdModel" class="model-select" :disabled="modelOptions.length === 0">
            <option v-if="modelOptions.length === 0" :value="previewState.modelId">
              未安装模型
            </option>
            <option v-for="option in modelOptions" :key="option.id" :value="option.id">
              {{ option.label }}
            </option>
          </select>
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
      </aside>
    </section>
  </main>
</template>

<script setup lang="ts">
import { Monitor } from '@element-plus/icons-vue'

import Live2DStage from './components/Live2DStage.vue'
import { useLive2DPreview } from './useLive2DPreview'

const {
  activityOptions,
  currentModel,
  emotionOptions,
  modelIdModel,
  modelOptions,
  previewState,
  setActivity,
  setEmotion,
  statusText,
  toggleDesktopPet
} = useLive2DPreview()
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
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 12px;
  padding-bottom: 14px;
  box-sizing: border-box;
}

.preview-stage {
  min-height: 560px;
  border: 1px solid rgba(197, 208, 234, 0.92);
  border-radius: 8px;
  box-shadow: 0 16px 36px rgba(31, 38, 54, 0.08);
}

.preview-empty {
  display: grid;
  place-content: center;
  gap: 8px;
  padding: 32px;
  text-align: center;
  color: var(--em-muted);
  background: rgba(255, 255, 255, 0.9);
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
