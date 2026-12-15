import { computed, reactive, type ComputedRef, type WritableComputedRef } from 'vue'

import {
  DEFAULT_INSTALLED_LIVE2D_MODEL_ID,
  DEFAULT_LIVE2D_MODEL_ID,
  LIVE2D_MODEL_OPTIONS,
  tryResolveLive2DModelConfig,
  type Live2DModelConfig,
  type Live2DModelId
} from '@renderer/services/live2dModelRegistry'
import type { Live2DActivity, Live2DEmotion } from '@shared/live2dModelContract'
import {
  formatLive2DPreviewStatus,
  LIVE2D_ACTIVITY_OPTIONS,
  LIVE2D_EMOTION_OPTIONS
} from './presentation'

interface Live2DPreviewState {
  modelId: Live2DModelId
  activity: Live2DActivity
  emotion: Live2DEmotion
}

interface Live2DPreview {
  activityOptions: typeof LIVE2D_ACTIVITY_OPTIONS
  currentModel: ComputedRef<Live2DModelConfig | null>
  emotionOptions: typeof LIVE2D_EMOTION_OPTIONS
  modelIdModel: WritableComputedRef<Live2DModelId>
  modelOptions: typeof LIVE2D_MODEL_OPTIONS
  previewState: Live2DPreviewState
  setActivity: (activity: Live2DActivity) => void
  setEmotion: (emotion: Live2DEmotion) => void
  statusText: ComputedRef<string>
  toggleDesktopPet: () => void
}

export function useLive2DPreview(): Live2DPreview {
  const previewState = reactive<Live2DPreviewState>({
    modelId: DEFAULT_INSTALLED_LIVE2D_MODEL_ID ?? DEFAULT_LIVE2D_MODEL_ID,
    activity: 'idle',
    emotion: 'calm'
  })
  const modelOptions = LIVE2D_MODEL_OPTIONS
  const activityOptions = LIVE2D_ACTIVITY_OPTIONS
  const emotionOptions = LIVE2D_EMOTION_OPTIONS

  const currentModel = computed(() => tryResolveLive2DModelConfig(previewState.modelId))
  const modelIdModel = computed({
    get: () => previewState.modelId,
    set: (value: Live2DModelId) => {
      previewState.modelId = value
    }
  })
  const statusText = computed(() => {
    if (!currentModel.value) {
      return LIVE2D_MODEL_OPTIONS.length
        ? `未找到模型 ${previewState.modelId} · 请按 docs/live2d-setup.md 安装`
        : '未安装 Live2D 模型 · 请按 docs/live2d-setup.md 安装 Core 与模型'
    }
    const expressionId = currentModel.value.expressionByEmotion[previewState.emotion]
    return formatLive2DPreviewStatus({
      activity: previewState.activity,
      expressionId: expressionId ?? null,
      expressionLabel: expressionId ? currentModel.value.expressionLabels[expressionId] : null,
      modelName: currentModel.value.name
    })
  })

  function setActivity(nextActivity: Live2DActivity): void {
    previewState.activity = nextActivity
  }

  function setEmotion(nextEmotion: Live2DEmotion): void {
    previewState.emotion = nextEmotion
  }

  function toggleDesktopPet(): void {
    void window.api.live2dPet.toggle()
  }

  return {
    activityOptions,
    currentModel,
    emotionOptions,
    modelIdModel,
    modelOptions,
    previewState,
    setActivity,
    setEmotion,
    statusText,
    toggleDesktopPet
  }
}
