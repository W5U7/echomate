<template>
  <canvas
    ref="canvasRef"
    class="pixel-pet-thumbnail"
    :width="backingSize"
    :height="backingSize"
    :style="{ width: `${props.size}px`, height: `${props.size}px` }"
  ></canvas>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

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

function readDevicePixelRatio(): number {
  if (typeof window === 'undefined') return 1
  const raw = window.devicePixelRatio
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.max(1, raw) : 1
}

const canvasRef = useTemplateRef<HTMLCanvasElement>('canvasRef')
const dpr = ref<number>(readDevicePixelRatio())
const backingSize = computed(() => Math.max(1, Math.round(props.size * dpr.value)))

function draw(): void {
  const canvas = canvasRef.value
  if (!canvas) return
  const targetSize = backingSize.value
  if (canvas.width !== targetSize) canvas.width = targetSize
  if (canvas.height !== targetSize) canvas.height = targetSize
  renderPixelPetThumbnail(canvas, props.styleId, {
    emotion: props.emotion,
    activity: props.activity,
    signaturePose: props.signaturePose,
    onAssetLoaded: draw
  })
}

let dprMediaQuery: MediaQueryList | null = null

function clearDprMediaQuery(): void {
  if (!dprMediaQuery) return
  dprMediaQuery.removeEventListener('change', handleDprChange)
  dprMediaQuery = null
}

function observeDprMediaQuery(): void {
  clearDprMediaQuery()
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
  const currentDpr = readDevicePixelRatio()
  const mq = window.matchMedia(`(resolution: ${currentDpr}dppx)`)
  if (typeof mq?.addEventListener !== 'function') return
  dprMediaQuery = mq
  dprMediaQuery.addEventListener('change', handleDprChange)
}

function handleDprChange(): void {
  const nextDpr = readDevicePixelRatio()
  observeDprMediaQuery()
  if (nextDpr !== dpr.value) {
    dpr.value = nextDpr
    void nextTick(draw)
  }
}

onMounted(() => {
  dpr.value = readDevicePixelRatio()
  draw()
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleDprChange)
    observeDprMediaQuery()
  }
})

onBeforeUnmount(() => {
  clearDprMediaQuery()
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', handleDprChange)
  }
})

watch(
  () => [
    props.styleId,
    props.size,
    props.emotion,
    props.activity,
    props.signaturePose,
    backingSize.value
  ],
  () => {
    void nextTick(draw)
  }
)
</script>

<style scoped>
.pixel-pet-thumbnail {
  display: block;
  flex: 0 0 auto;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}
</style>
