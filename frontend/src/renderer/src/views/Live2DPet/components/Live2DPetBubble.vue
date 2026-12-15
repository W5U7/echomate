<template>
  <div v-if="visible" ref="elementRef" class="pet-bubble" :class="{ 'is-error': tone === 'error' }">
    <p>{{ text }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import type { Live2DPetBubbleTone } from '../composables/useLive2DPetBubble'

defineProps<{
  visible: boolean
  text: string
  tone: Live2DPetBubbleTone
}>()

const elementRef = ref<HTMLElement | null>(null)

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
  padding: 10px 12px;
  border: 1px solid rgba(126, 161, 205, 0.75);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.94);
  box-shadow: 0 10px 26px rgba(34, 64, 104, 0.18);
  color: #17375f;
  font-size: 13px;
  line-height: 1.45;
  pointer-events: none;
}

.pet-bubble.is-error {
  border-color: rgba(226, 105, 105, 0.8);
  color: #8c2929;
}

.pet-bubble p {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
}
</style>
