<template>
  <section class="live2d-stage" :class="[`variant-${props.variant}`, { loading: !modelReady }]">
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
  background:
    radial-gradient(circle at 32% 22%, rgba(82, 119, 255, 0.16), transparent 28%),
    radial-gradient(circle at 72% 64%, rgba(255, 111, 174, 0.14), transparent 32%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.72), rgba(246, 248, 255, 0.96)), var(--em-bg);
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
  top: 10px;
  left: 10px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid rgba(197, 208, 234, 0.86);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.9);
  color: var(--em-text-soft);
  padding: 5px 9px;
  font-size: 12px;
  backdrop-filter: blur(8px);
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
  border: 1px solid rgba(197, 208, 234, 0.86);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.92);
  color: var(--em-text-soft);
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.45;
}
</style>
