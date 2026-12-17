<template>
  <PixelPetStage
    v-if="isRenderingPixel"
    ref="pixelStageRef"
    class="viewport-stage"
    :activity="props.activity"
    :backdrop-mode="props.backdropMode"
    :emotion="props.emotion"
    :micro-action="props.microAction"
    :pixel-style="resolvedTarget.pixelStyle"
    :reaction-sequence="props.reactionSequence"
    :scale-multiplier="props.scaleMultiplier"
    :show-overlay="props.showOverlay"
    :talking-signal="props.talkingSignal"
    :variant="props.variant"
  />
  <Live2DStage
    v-else-if="shouldRenderLive2D && live2dModel"
    class="viewport-stage"
    :activity="props.activity"
    :backdrop-mode="props.backdropMode"
    :emotion="props.emotion"
    :expression="props.expression"
    :model-id="live2dModel.id"
    :model-scale="props.variant === 'pet' ? live2dModel.petScale : live2dModel.previewScale"
    :model-url="live2dModel.modelUrl"
    :model-y-offset="props.variant === 'pet' ? live2dModel.petYOffset : live2dModel.previewYOffset"
    :motion-request="props.motionRequest"
    :show-overlay="props.showOverlay"
    :show-status-message="props.showStatusMessage"
    :variant="props.variant"
    @load-failed="handleLive2DLoadFailed"
  />
  <section
    v-else-if="LIVE2D_UI_ENABLED && props.variant === 'preview'"
    class="viewport-stage viewport-empty"
  >
    <p>{{ emptyTitle }}</p>
    <p>
      请阅读仓库根目录的 docs/live2d-setup.md，放入 Cubism 4 Core 与带 manifest.json 的模型文件夹。
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch, type ComputedRef } from 'vue'

import { hitTestLive2DEllipse } from '@renderer/pet/live2d/Live2DRendererAdapter'
import type {
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractiveBounds,
  PetRendererStatus
} from '@renderer/pet/rendererContract'
import {
  LIVE2D_MODEL_IDS,
  tryResolveLive2DModelConfig,
  type Live2DExpressionId,
  type Live2DModelId,
  type Live2DMotionRequest
} from '@renderer/services/live2dModelRegistry'
const Live2DStage = defineAsyncComponent(
  () => import('@renderer/views/Live2DPreview/components/Live2DStage.vue')
)
import {
  LIVE2D_UI_ENABLED,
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
  backdropMode?: 'studio' | 'dark' | 'checker'
  rendererPreferences?: Partial<PetRendererPreferences>
  talkingSignal?: { sequence: number; energy: number }
  microAction?: string | null
  reactionSequence?: number
  scaleMultiplier?: number
  expression?: Live2DExpressionId | null
  motionRequest?: Live2DMotionRequest | null
  showOverlay?: boolean
  showStatusMessage?: boolean
}

export interface PetViewportExposed {
  hitTest: (clientX: number, clientY: number) => boolean
  getInteractiveBounds: () => PetInteractiveBounds | null
  getBubbleAnchor: () => PetBubbleAnchor
  handleInteraction: (event: PetInteractionEvent) => void
  resolvedTarget: ComputedRef<ResolvedPetRenderTarget>
  status: ComputedRef<PetRendererStatus>
}

const props = withDefaults(defineProps<PetViewportProps>(), {
  backdropMode: 'studio',
  talkingSignal: () => ({ sequence: 0, energy: 0 }),
  microAction: null,
  reactionSequence: 0,
  scaleMultiplier: 1,
  expression: null,
  motionRequest: null,
  showOverlay: false,
  showStatusMessage: false
})

const pixelStageRef = ref<PixelPetStageExposed | null>(null)
const live2dLoadFailed = ref(false)

const resolvedTarget = computed<ResolvedPetRenderTarget>(() =>
  resolvePetRenderTarget(props.modelId, {
    preferences: props.rendererPreferences,
    installedLive2DModelIds: LIVE2D_MODEL_IDS
  })
)

const live2dModel = computed(() => {
  if (resolvedTarget.value.renderer !== 'live2d') return null
  if (!resolvedTarget.value.live2dModelId) return null
  return tryResolveLive2DModelConfig(resolvedTarget.value.live2dModelId)
})

watch(
  () => [props.modelId, live2dModel.value?.modelUrl],
  () => {
    live2dLoadFailed.value = false
  }
)

function handleLive2DLoadFailed(): void {
  if (props.variant === 'pet') {
    live2dLoadFailed.value = true
  }
}

const shouldRenderLive2D = computed(() => {
  if (live2dLoadFailed.value) return false
  if (resolvedTarget.value.renderer !== 'live2d') return false
  if (!live2dModel.value) return false
  return LIVE2D_UI_ENABLED || resolvedTarget.value.resolutionSource === 'live2d-model-id'
})

const isRenderingPixel = computed(
  () =>
    !shouldRenderLive2D.value &&
    (props.variant === 'pet' || !(LIVE2D_UI_ENABLED && resolvedTarget.value.renderer === 'live2d'))
)

const emptyTitle = computed(() => {
  if (resolvedTarget.value.live2dModelId) {
    return `未安装 Live2D 模型：${resolvedTarget.value.live2dModelId}`
  }
  return '未安装可渲染的 Live2D 模型。'
})

const status = computed<PetRendererStatus>(() => {
  if (isRenderingPixel.value) {
    return (
      pixelStageRef.value?.getStatus() ?? {
        ready: true,
        activity: props.activity,
        statusMessage: ''
      }
    )
  }
  return {
    ready: !!live2dModel.value,
    activity: props.activity,
    statusMessage: live2dModel.value ? '' : emptyTitle.value
  }
})

function hitTest(clientX: number, clientY: number): boolean {
  if (isRenderingPixel.value) {
    return pixelStageRef.value?.hitTest(clientX, clientY) ?? false
  }
  return hitTestLive2DEllipse(
    clientX,
    clientY,
    window.innerWidth,
    window.innerHeight,
    live2dModel.value?.petYOffset ?? 0.52
  )
}

function getInteractiveBounds(): PetInteractiveBounds | null {
  if (isRenderingPixel.value) {
    return pixelStageRef.value?.getInteractiveBounds() ?? null
  }
  return {
    kind: 'ellipse',
    centerXRatio: 0.5,
    centerYRatio: live2dModel.value?.petYOffset ?? 0.52,
    radiusXRatio: 0.43,
    radiusYRatio: 0.48
  }
}

function getBubbleAnchor(): PetBubbleAnchor {
  if (isRenderingPixel.value) {
    return (
      pixelStageRef.value?.getBubbleAnchor() ?? {
        centerXRatio: 0.5,
        headTopPx: 140,
        maxBubbleBottomPx: 132
      }
    )
  }
  const maxBubbleBottomPx = Math.max(124, Math.round(window.innerHeight * 0.28))
  return {
    centerXRatio: 0.5,
    headTopPx: Math.max(16, maxBubbleBottomPx - 8),
    maxBubbleBottomPx
  }
}

function handleInteraction(event: PetInteractionEvent): void {
  if (isRenderingPixel.value) {
    pixelStageRef.value?.handleInteraction(event)
  }
}

defineExpose<PetViewportExposed>({
  hitTest,
  getInteractiveBounds,
  getBubbleAnchor,
  handleInteraction,
  resolvedTarget,
  status
})
</script>

<style scoped>
.viewport-stage {
  width: 100%;
  height: 100%;
}

.viewport-empty {
  display: grid;
  place-content: center;
  gap: 8px;
  padding: 32px;
  text-align: center;
  color: var(--em-muted);
  background: var(--em-panel);
  box-sizing: border-box;
}

.viewport-empty p {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
}
</style>
