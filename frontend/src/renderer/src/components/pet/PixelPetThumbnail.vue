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

import {
  renderPixelPetThumbnail,
  type PixelPetThumbnailSignaturePose
} from '@renderer/pet/pixel/pixelPetDraw'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

const props = withDefaults(
  defineProps<{
    styleId: PixelPetStyle
    size?: number
    emotion?: PetEmotion
    activity?: PetActivity
    signaturePose?: PixelPetThumbnailSignaturePose
  }>(),
  {
    size: 48,
    emotion: 'calm',
    activity: 'idle',
    signaturePose: 'portrait'
  }
)

const canvasRef = useTemplateRef<HTMLCanvasElement>('canvasRef')

function draw(): void {
  const canvas = canvasRef.value
  if (!canvas) return
  renderPixelPetThumbnail(canvas, props.styleId, {
    emotion: props.emotion,
    activity: props.activity,
    signaturePose: props.signaturePose,
    onAssetLoaded: draw
  })
}

onMounted(draw)
watch(() => [props.styleId, props.size, props.emotion, props.activity, props.signaturePose], draw)
</script>

<style scoped>
.pixel-pet-thumbnail {
  display: block;
  flex: 0 0 auto;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}
</style>
