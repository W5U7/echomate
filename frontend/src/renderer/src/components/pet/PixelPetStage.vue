<template>
  <section
    class="pixel-pet-stage"
    :class="[
      `variant-${props.variant}`,
      props.variant === 'preview' ? `backdrop-${props.backdropMode}` : ''
    ]"
  >
    <div
      v-if="props.variant === 'preview' && props.stageOffsetX === 0 && props.stageOffsetY === 0"
      class="stage-pedestal"
      aria-hidden="true"
    ></div>
    <div ref="stageRef" class="pixel-canvas-host" :style="canvasHostStyle"></div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'

import { PixelPetRendererAdapter } from '@renderer/pet/pixel/PixelPetRendererAdapter'
import type {
  CompanionBehaviorSignal,
  CompanionBondHydration,
  DesktopWorkRhythmPayload,
  PetBodyHitZone,
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractionOutcome,
  PetInteractiveBounds,
  PetRenderState,
  PetStageBackdropMode
} from '@renderer/pet/rendererContract'
import type { DesktopPerchSurfaceKind } from '@shared/electronIpcContract'
import type {
  SessionAffinitySnapshot,
  SpeciesIdleStateId
} from '@renderer/pet/pixel/species/speciesProfile'
import type { Live2DModelId } from '@shared/live2dModelContract'
import {
  resolvePetRenderTarget,
  type PetActivity,
  type PetEmotion,
  type PetRendererPreferences,
  type PixelPetStyle
} from '@shared/petRendererContract'

export interface PixelPetStageProps {
  pixelStyle?: PixelPetStyle
  modelId?: Live2DModelId
  rendererPreferences?: Partial<PetRendererPreferences>
  emotion: PetEmotion
  activity: PetActivity
  variant: 'preview' | 'pet'
  backdropMode?: PetStageBackdropMode
  talkingSequence?: number
  microAction?: string | null
  reactionSequence?: number
  emotionSyncSequence?: number
  characterKey?: string | null
  powerPaused?: boolean
  preserveCatSulking?: boolean
  desktopWorkRhythm?: DesktopWorkRhythmPayload | null
  desktopPerchSurface?: DesktopPerchSurfaceKind
  stageOffsetX?: number
  stageOffsetY?: number
}

export interface PixelPetStageExposed {
  hitTest: (clientX: number, clientY: number) => boolean
  resolveHitZone?: (clientX: number, clientY: number) => PetBodyHitZone | null
  getInteractiveBounds: () => PetInteractiveBounds | null
  getBubbleAnchor: () => PetBubbleAnchor
  handleInteraction: (event: PetInteractionEvent) => PetInteractionOutcome | null
  getCurrentIdleState?: () => SpeciesIdleStateId | null
  getAffinitySnapshot?: () => SessionAffinitySnapshot | null
  isSulkingLocked?: () => boolean
  hydrateCompanionBond?: (bond: CompanionBondHydration) => void
  setPowerPaused?: (paused: boolean) => void
  resetSession?: (reason?: 'character-changed' | 'style-changed' | 'manual') => void
}

const props = withDefaults(defineProps<PixelPetStageProps>(), {
  backdropMode: 'studio',
  talkingSequence: 0,
  microAction: null,
  reactionSequence: 0,
  emotionSyncSequence: 0,
  characterKey: null,
  powerPaused: false,
  preserveCatSulking: false,
  desktopWorkRhythm: null,
  desktopPerchSurface: 'none',
  stageOffsetX: 0,
  stageOffsetY: 0
})
const emit = defineEmits<{
  'bubble-anchor-change': [anchor: PetBubbleAnchor]
  'companion-signal': [signal: CompanionBehaviorSignal]
}>()
const stageRef = useTemplateRef<HTMLElement>('stageRef')
let adapter: PixelPetRendererAdapter | null = null

const effectivePixelStyle = computed<PixelPetStyle>(() => {
  if (props.pixelStyle) return props.pixelStyle
  return resolvePetRenderTarget(props.modelId ?? 'default', {
    preferences: props.rendererPreferences
  }).pixelStyle
})

const canvasHostStyle = computed(() =>
  props.stageOffsetX !== 0 || props.stageOffsetY !== 0
    ? { transform: `translate3d(${props.stageOffsetX}px, ${props.stageOffsetY}px, 0)` }
    : undefined
)

function buildRenderState(): PetRenderState {
  return {
    variant: props.variant,
    pixelStyle: effectivePixelStyle.value,
    emotion: props.emotion,
    activity: props.activity,
    talkingSequence: props.talkingSequence,
    microAction: props.microAction ?? null,
    reactionSequence: props.reactionSequence ?? 0,
    emotionSyncSequence: props.emotionSyncSequence ?? 0,
    characterKey: props.characterKey ?? null,
    powerPaused: props.powerPaused ?? false,
    preserveCatSulking: props.preserveCatSulking ?? false,
    desktopWorkRhythm: props.desktopWorkRhythm ?? null,
    desktopPerchSurface: props.desktopPerchSurface ?? 'none'
  }
}

onMounted(() => {
  const host = stageRef.value
  if (!host) return
  adapter = new PixelPetRendererAdapter()
  adapter.setBubbleAnchorListener((anchor) => {
    emit('bubble-anchor-change', anchor)
  })
  adapter.setCompanionSignalListener((signal) => {
    emit('companion-signal', signal)
  })
  adapter.mount(host, buildRenderState())
})

watch(
  () => [
    effectivePixelStyle.value,
    props.emotion,
    props.activity,
    props.variant,
    props.talkingSequence,
    props.microAction,
    props.reactionSequence,
    props.emotionSyncSequence,
    props.characterKey,
    props.powerPaused,
    props.preserveCatSulking,
    props.desktopWorkRhythm,
    props.desktopPerchSurface
  ],
  () => {
    adapter?.updateState(buildRenderState())
  }
)

onBeforeUnmount(() => {
  adapter?.setBubbleAnchorListener(null)
  adapter?.setCompanionSignalListener(null)
  adapter?.unmount()
  adapter = null
})

function hitTest(clientX: number, clientY: number): boolean {
  return adapter?.hitTest(clientX, clientY) ?? false
}

function resolveHitZone(clientX: number, clientY: number): PetBodyHitZone | null {
  return adapter?.resolveHitZone(clientX, clientY) ?? null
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

function handleInteraction(event: PetInteractionEvent): PetInteractionOutcome | null {
  return adapter?.handleInteraction(event) ?? null
}

function getCurrentIdleState(): SpeciesIdleStateId | null {
  return adapter?.getCurrentIdleState() ?? null
}

function getAffinitySnapshot(): SessionAffinitySnapshot | null {
  return adapter?.getStateMachine().getAffinitySnapshot() ?? null
}

function isSulkingLocked(): boolean {
  return adapter?.isSulkingLocked() ?? false
}

function hydrateCompanionBond(bond: CompanionBondHydration): void {
  adapter?.hydrateCompanionBond(bond)
}

function setPowerPaused(paused: boolean): void {
  adapter?.setPowerPaused(paused)
}

function resetSession(reason?: 'character-changed' | 'style-changed' | 'manual'): void {
  adapter?.resetSession(reason)
}

defineExpose<PixelPetStageExposed>({
  hitTest,
  resolveHitZone,
  getInteractiveBounds,
  getBubbleAnchor,
  handleInteraction,
  getCurrentIdleState,
  getAffinitySnapshot,
  isSulkingLocked,
  hydrateCompanionBond,
  setPowerPaused,
  resetSession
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
</style>
