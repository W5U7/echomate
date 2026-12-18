<template>
  <PixelPetStage
    ref="pixelStageRef"
    class="viewport-stage"
    :activity="props.activity"
    :backdrop-mode="props.backdropMode"
    :emotion="props.emotion"
    :micro-action="props.microAction"
    :pixel-style="resolvedTarget.pixelStyle"
    :reaction-sequence="props.reactionSequence"
    :talking-sequence="props.talkingSequence"
    :variant="props.variant"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import type {
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractiveBounds,
  PetStageBackdropMode
} from '@renderer/pet/rendererContract'
import type { Live2DModelId } from '@shared/live2dModelContract'
import {
  resolvePetRenderTarget,
  type PetActivity,
  type PetEmotion,
  type PetRendererPreferences,
  type ResolvedPetRenderTarget
} from '@shared/petRendererContract'

import PixelPetStage, { type PixelPetStageExposed } from './PixelPetStage.vue'

export interface PetViewportProps {
  modelId: Live2DModelId
  emotion: PetEmotion
  activity: PetActivity
  variant: 'preview' | 'pet'
  backdropMode?: PetStageBackdropMode
  rendererPreferences?: Partial<PetRendererPreferences>
  talkingSequence?: number
  microAction?: string | null
  reactionSequence?: number
}

export interface PetViewportExposed {
  hitTest: (clientX: number, clientY: number) => boolean
  getInteractiveBounds: () => PetInteractiveBounds | null
  getBubbleAnchor: () => PetBubbleAnchor
  handleInteraction: (event: PetInteractionEvent) => void
}

const props = withDefaults(defineProps<PetViewportProps>(), {
  backdropMode: 'studio',
  talkingSequence: 0,
  microAction: null,
  reactionSequence: 0
})

const pixelStageRef = ref<PixelPetStageExposed | null>(null)

const resolvedTarget = computed<ResolvedPetRenderTarget>(() =>
  resolvePetRenderTarget(props.modelId, {
    preferences: props.rendererPreferences
  })
)

function hitTest(clientX: number, clientY: number): boolean {
  return pixelStageRef.value?.hitTest(clientX, clientY) ?? false
}

function getInteractiveBounds(): PetInteractiveBounds | null {
  return pixelStageRef.value?.getInteractiveBounds() ?? null
}

function getBubbleAnchor(): PetBubbleAnchor {
  return (
    pixelStageRef.value?.getBubbleAnchor() ?? {
      centerXRatio: 0.5,
      headTopPx: 140,
      maxBubbleBottomPx: 132
    }
  )
}

function handleInteraction(event: PetInteractionEvent): void {
  pixelStageRef.value?.handleInteraction(event)
}

defineExpose<PetViewportExposed>({
  hitTest,
  getInteractiveBounds,
  getBubbleAnchor,
  handleInteraction
})
</script>

<style scoped>
.viewport-stage {
  width: 100%;
  height: 100%;
}
</style>
