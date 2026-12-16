<template>
  <canvas
    ref="canvasRef"
    class="pixel-pet-thumbnail"
    :width="props.size"
    :height="props.size"
    :style="{ width: `${props.size}px`, height: `${props.size}px` }"
  ></canvas>
</template>

<script setup lang="ts">
import { onMounted, useTemplateRef, watch } from 'vue'

import { renderPixelPetThumbnail } from '@renderer/pet/pixel/PixelPetRendererAdapter'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

const props = withDefaults(
  defineProps<{
    styleId: PixelPetStyle
    size?: number
    emotion?: PetEmotion
    activity?: PetActivity
  }>(),
  {
    size: 48,
    emotion: 'calm',
    activity: 'idle'
  }
)

const canvasRef = useTemplateRef<HTMLCanvasElement>('canvasRef')

function draw(): void {
  const canvas = canvasRef.value
  if (!canvas) return
  renderPixelPetThumbnail(canvas, props.styleId, {
    emotion: props.emotion,
    activity: props.activity,
    onAssetLoaded: draw
  })
}

onMounted(draw)
watch(() => [props.styleId, props.size, props.emotion, props.activity], draw)
</script>

<style scoped>
.pixel-pet-thumbnail {
  display: block;
  flex: 0 0 auto;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}
</style>
