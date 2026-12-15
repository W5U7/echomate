<template>
  <Live2DStage
    v-if="currentModel"
    class="pet-stage"
    variant="pet"
    :activity="petState.phase"
    :emotion="petState.emotion"
    :expression="null"
    :model-id="petState.modelId"
    :motion-request="null"
    :model-scale="currentModel.petScale"
    :model-url="currentModel.modelUrl"
    :model-y-offset="currentModel.petYOffset"
    :show-overlay="false"
    :show-status-message="false"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { tryResolveLive2DModelConfig } from '@renderer/services/live2dModelRegistry'
import Live2DStage from '@renderer/views/Live2DPreview/components/Live2DStage.vue'
import { live2DPetState } from '../live2dPetState'

const petState = live2DPetState
const currentModel = computed(() => tryResolveLive2DModelConfig(petState.modelId))
</script>

<style scoped>
.pet-stage {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.pet-stage :deep(canvas) {
  pointer-events: none;
}
</style>
