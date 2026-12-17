<template>
  <PetViewport
    ref="viewportRef"
    class="pet-stage"
    variant="pet"
    :activity="petState.phase"
    :emotion="petState.emotion"
    :micro-action="petState.microAction"
    :model-id="petState.modelId"
    :observing="petState.observing"
    :reaction-sequence="petState.reactionSequence"
    :renderer-preferences="petState.rendererPreferences"
    :scale-multiplier="props.scaleMultiplier"
    :show-overlay="false"
    :show-status-message="false"
    :talking-signal="talkingSignal"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import PetViewport, { type PetViewportExposed } from '@renderer/components/pet/PetViewport.vue'
import type {
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractiveBounds
} from '@renderer/pet/rendererContract'

import { live2DPetState } from '../live2dPetState'

export interface Live2DPetCharacterExposed {
  hitTest: (clientX: number, clientY: number) => boolean
  getInteractiveBounds: () => PetInteractiveBounds | null
  getBubbleAnchor: () => PetBubbleAnchor
  handleInteraction: (event: PetInteractionEvent) => void
}

const props = withDefaults(
  defineProps<{
    scaleMultiplier?: number
  }>(),
  {
    scaleMultiplier: 1
  }
)

const petState = live2DPetState
const viewportRef = ref<PetViewportExposed | null>(null)

const talkingSignal = computed(() => ({
  sequence: petState.talkingSequence,
  energy: petState.phase === 'talking' ? 1 : 0
}))

function hitTest(clientX: number, clientY: number): boolean {
  return viewportRef.value?.hitTest(clientX, clientY) ?? false
}

function getInteractiveBounds(): PetInteractiveBounds | null {
  return viewportRef.value?.getInteractiveBounds() ?? null
}

function getBubbleAnchor(): PetBubbleAnchor {
  return (
    viewportRef.value?.getBubbleAnchor() ?? {
      centerXRatio: 0.5,
      headTopPx: 140,
      maxBubbleBottomPx: 132
    }
  )
}

function handleInteraction(event: PetInteractionEvent): void {
  viewportRef.value?.handleInteraction(event)
}

defineExpose<Live2DPetCharacterExposed>({
  hitTest,
  getInteractiveBounds,
  getBubbleAnchor,
  handleInteraction
})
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
