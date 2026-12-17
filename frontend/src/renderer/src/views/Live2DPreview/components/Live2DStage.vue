<template>
  <section
    class="live2d-stage"
    :class="[
      `variant-${props.variant}`,
      props.variant === 'preview' ? `backdrop-${props.backdropMode ?? 'studio'}` : '',
      { loading: !modelReady }
    ]"
  >
    <div ref="stageRef" class="live2d-canvas-host"></div>
    <div v-if="props.showOverlay" class="stage-overlay">
      <span class="status-dot" :class="activity"></span>
      <strong>{{ statusLabel }}</strong>
    </div>
    <p v-if="props.showStatusMessage && statusMessage" class="stage-message">{{ statusMessage }}</p>
  </section>
</template>

<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import { useLive2DStage, type Live2DStageProps } from '@renderer/views/Live2DPreview/useLive2DStage'

const props = defineProps<Live2DStageProps>()
const emit = defineEmits<{
  loadFailed: [reason: string]
}>()
const stageRef = useTemplateRef<HTMLElement>('stageRef')
const { activity, loadFailed, modelReady, statusLabel, statusMessage } = useLive2DStage(
  props,
  stageRef
)

watch(loadFailed, (failed) => {
  if (failed) {
    emit('loadFailed', statusMessage.value)
  }
})
</script>

<style scoped>
.live2d-stage {
  position: relative;
  min-width: 0;
  min-height: 260px;
  overflow: hidden;
  background: var(--em-panel-soft);
}

.live2d-stage.variant-preview.backdrop-studio {
  background:
    radial-gradient(circle at 50% 42%, rgba(82, 119, 255, 0.14), transparent 48%),
    radial-gradient(circle at 68% 68%, rgba(255, 111, 174, 0.1), transparent 44%),
    radial-gradient(circle at 1px 1px, rgba(114, 128, 166, 0.18) 1px, transparent 0), var(--em-bg);
  background-size:
    100% 100%,
    100% 100%,
    22px 22px,
    100% 100%;
}

.live2d-stage.variant-preview.backdrop-dark {
  background:
    radial-gradient(circle at 50% 44%, rgba(108, 142, 255, 0.18), transparent 52%),
    radial-gradient(circle at 1px 1px, rgba(168, 186, 232, 0.14) 1px, transparent 0), #0e1320;
  background-size:
    100% 100%,
    22px 22px,
    100% 100%;
}

.live2d-stage.variant-preview.backdrop-checker {
  background-color: var(--em-panel-soft);
  background-image:
    linear-gradient(45deg, rgba(130, 144, 178, 0.14) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(130, 144, 178, 0.14) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(130, 144, 178, 0.14) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(130, 144, 178, 0.14) 75%);
  background-size: 20px 20px;
  background-position:
    0 0,
    0 10px,
    10px -10px,
    -10px 0;
}

.live2d-stage.variant-pet {
  min-height: 0;
  background: transparent;
}

.live2d-canvas-host {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
}

.live2d-canvas-host :deep(canvas) {
  display: block;
  width: 100% !important;
  height: 100% !important;
}

.stage-overlay {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--em-border);
  border-radius: 999px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 5px 11px;
  font-size: 12px;
  box-shadow: 0 4px 14px rgba(15, 22, 39, 0.08);
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--em-muted-2);
}

.status-dot.idle {
  background: var(--em-cyan);
}

.status-dot.thinking {
  background: var(--em-violet);
}

.status-dot.talking {
  background: var(--em-accent);
}

.status-dot.error {
  background: var(--em-danger);
}

.stage-message {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 12px;
  z-index: 3;
  margin: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.45;
}
</style>
