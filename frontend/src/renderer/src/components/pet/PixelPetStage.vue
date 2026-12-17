<template>
  <section
    class="pixel-pet-stage"
    :class="[
      `variant-${props.variant}`,
      props.variant === 'preview' ? `backdrop-${props.backdropMode}` : ''
    ]"
  >
    <div v-if="props.variant === 'preview'" class="stage-pedestal" aria-hidden="true"></div>
    <div ref="stageRef" class="pixel-canvas-host"></div>
    <div v-if="props.showOverlay" class="stage-overlay">
      <span class="status-dot" :class="props.activity"></span>
      <strong>{{ overlayLabel }}</strong>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import { petRendererRegistry } from '@renderer/pet/petRendererRegistry'
import type {
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractiveBounds,
  PetRenderState,
  PetRendererAdapter,
  PetRendererStatus
} from '@renderer/pet/rendererContract'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'
import { pixelStyleToModelId } from '@shared/petRendererContract'

export interface PixelPetStageProps {
  pixelStyle: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  variant: 'preview' | 'pet'
  backdropMode?: 'studio' | 'dark' | 'checker'
  talkingSignal: { sequence: number; energy: number }
  microAction?: string | null
  reactionSequence?: number
  scaleMultiplier: number
  showOverlay: boolean
}

export interface PixelPetStageExposed {
  hitTest: (clientX: number, clientY: number) => boolean
  getInteractiveBounds: () => PetInteractiveBounds | null
  getBubbleAnchor: () => PetBubbleAnchor
  getStatus: () => PetRendererStatus
  handleInteraction: (event: PetInteractionEvent) => void
}

const ACTIVITY_LABELS: Record<PetActivity, string> = {
  idle: '待机中',
  thinking: '思考中',
  talking: '说话中',
  error: '状态异常'
}

const props = withDefaults(defineProps<PixelPetStageProps>(), {
  backdropMode: 'studio'
})
const stageRef = useTemplateRef<HTMLElement>('stageRef')
let adapter: PetRendererAdapter | null = null

const overlayLabel = computed(() => {
  const manifest = getPixelPetManifest(props.pixelStyle)
  return `${ACTIVITY_LABELS[props.activity]} · ${manifest.name}`
})

function buildRenderState(): PetRenderState {
  return {
    variant: props.variant,
    renderer: 'pixel',
    modelId: pixelStyleToModelId(props.pixelStyle),
    pixelStyle: props.pixelStyle,
    emotion: props.emotion,
    activity: props.activity,
    talkingSignal: props.talkingSignal,
    microAction: props.microAction ?? null,
    reactionSequence: props.reactionSequence ?? 0,
    scaleMultiplier: props.scaleMultiplier,
    expression: null,
    motionRequest: null,
    showOverlay: props.showOverlay,
    showStatusMessage: false
  }
}

onMounted(() => {
  const host = stageRef.value
  if (!host) return
  adapter = petRendererRegistry.create('pixel')
  void adapter.mount(host, buildRenderState())
})

watch(
  () => [
    props.pixelStyle,
    props.emotion,
    props.activity,
    props.variant,
    props.talkingSignal.sequence,
    props.talkingSignal.energy,
    props.microAction,
    props.reactionSequence,
    props.scaleMultiplier,
    props.showOverlay
  ],
  () => {
    adapter?.updateState(buildRenderState())
  }
)

onBeforeUnmount(() => {
  adapter?.unmount()
  adapter = null
})

function hitTest(clientX: number, clientY: number): boolean {
  return adapter?.hitTest(clientX, clientY) ?? false
}

function getInteractiveBounds(): PetInteractiveBounds | null {
  return adapter?.getInteractiveBounds() ?? null
}

function getBubbleAnchor(): PetBubbleAnchor {
  return (
    adapter?.getBubbleAnchor() ?? {
      centerXRatio: 0.5,
      headTopPx: 140,
      maxBubbleBottomPx: 132
    }
  )
}

function getStatus(): PetRendererStatus {
  return (
    adapter?.getStatus() ?? {
      ready: false,
      activity: props.activity,
      statusMessage: ''
    }
  )
}

function handleInteraction(event: PetInteractionEvent): void {
  adapter?.handleInteraction?.(event)
}

defineExpose<PixelPetStageExposed>({
  hitTest,
  getInteractiveBounds,
  getBubbleAnchor,
  getStatus,
  handleInteraction
})
</script>

<style scoped>
.pixel-pet-stage {
  position: relative;
  min-width: 0;
  min-height: 260px;
  overflow: hidden;
  background: var(--em-panel-soft);
}

.pixel-pet-stage.variant-preview.backdrop-studio {
  background:
    radial-gradient(circle at 50% 42%, rgba(82, 119, 255, 0.14), transparent 50%),
    radial-gradient(circle at 68% 66%, rgba(255, 111, 174, 0.1), transparent 46%),
    radial-gradient(circle at 1px 1px, rgba(114, 128, 166, 0.2) 1px, transparent 0), var(--em-bg);
  background-size:
    100% 100%,
    100% 100%,
    22px 22px,
    100% 100%;
}

.pixel-pet-stage.variant-preview.backdrop-dark {
  background:
    radial-gradient(circle at 50% 44%, rgba(108, 142, 255, 0.18), transparent 52%),
    radial-gradient(circle at 1px 1px, rgba(168, 186, 232, 0.14) 1px, transparent 0), #0e1320;
  background-size:
    100% 100%,
    22px 22px,
    100% 100%;
}

.pixel-pet-stage.variant-preview.backdrop-checker {
  background-color: var(--em-panel-soft);
  background-image:
    linear-gradient(45deg, rgba(130, 144, 178, 0.15) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(130, 144, 178, 0.15) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(130, 144, 178, 0.15) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(130, 144, 178, 0.15) 75%);
  background-size: 20px 20px;
  background-position:
    0 0,
    0 10px,
    10px -10px,
    -10px 0;
}

.pixel-pet-stage.variant-pet {
  min-height: 0;
  background: transparent;
}

.stage-pedestal {
  position: absolute;
  left: 50%;
  top: 76%;
  transform: translate(-50%, -50%);
  width: min(260px, 46%);
  height: 36px;
  border-radius: 50%;
  background: radial-gradient(
    ellipse at center,
    rgba(31, 44, 78, 0.16) 0%,
    rgba(82, 119, 255, 0.08) 46%,
    transparent 74%
  );
  pointer-events: none;
  z-index: 0;
}

.backdrop-dark .stage-pedestal {
  background: radial-gradient(
    ellipse at center,
    rgba(0, 0, 0, 0.5) 0%,
    rgba(108, 142, 255, 0.14) 50%,
    transparent 76%
  );
}

.pixel-canvas-host {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
}

.pixel-canvas-host :deep(canvas) {
  display: block;
  width: 100% !important;
  height: 100% !important;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  pointer-events: none;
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
</style>
