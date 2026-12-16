import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  type ComputedRef,
  type Ref,
  type WritableComputedRef
} from 'vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import {
  PIXEL_PET_STYLE_OPTIONS,
  getPixelPetManifest,
  type PixelPetStyleManifest
} from '@renderer/assets/pixel-pets/pixelPetManifest'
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
  DEFAULT_PIXEL_PET_STYLE,
  LIVE2D_UI_ENABLED,
  pixelStyleToModelId,
  type PetRendererPreferences,
  type PetRendererType,
  type PixelPetStyle
} from '@shared/petRendererContract'

import {
  LIVE2D_ACTIVITY_OPTIONS,
  LIVE2D_EMOTION_OPTIONS,
  PET_RENDERER_OPTIONS,
  formatLive2DPreviewStatus,
  formatPixelPreviewStatus
} from './presentation'

interface Live2DPreviewState {
  renderer: PetRendererType
  pixelStyle: PixelPetStyle
  live2dModelId: Live2DModelId | null
  activity: Live2DActivity
  emotion: Live2DEmotion
  talkingSequence: number
}

interface Live2DPreview {
  activityOptions: typeof LIVE2D_ACTIVITY_OPTIONS
  currentLive2DModel: ComputedRef<Live2DModelConfig | null>
  defaultPixelStyle: Ref<PixelPetStyle>
  emotionOptions: typeof LIVE2D_EMOTION_OPTIONS
  gravityEnabled: Ref<boolean>
  live2DModelIdModel: WritableComputedRef<string>
  live2DModelOptions: typeof LIVE2D_MODEL_OPTIONS
  live2dUiEnabled: boolean
  pixelStyleOptions: readonly PixelPetStyleManifest[]
  previewModelId: ComputedRef<Live2DModelId>
  previewRendererPreferences: ComputedRef<Partial<PetRendererPreferences>>
  previewState: Live2DPreviewState
  rendererOptions: typeof PET_RENDERER_OPTIONS
  savingDefaultStyle: Ref<boolean>
  savingGravityEnabled: Ref<boolean>
  setActivity: (activity: Live2DActivity) => void
  setDefaultPixelStyle: () => Promise<void>
  setEmotion: (emotion: Live2DEmotion) => void
  setPixelStyle: (style: PixelPetStyle) => void
  setRenderer: (renderer: PetRendererType) => void
  statusText: ComputedRef<string>
  talkingSignal: ComputedRef<{ sequence: number; energy: number }>
  toggleDesktopPet: () => Promise<void>
  toggleGravityEnabled: () => Promise<void>
}

export function useLive2DPreview(): Live2DPreview {
  const defaultPixelStyle = ref<PixelPetStyle>(DEFAULT_PIXEL_PET_STYLE)
  const savingDefaultStyle = ref(false)
  const gravityEnabled = ref(false)
  const savingGravityEnabled = ref(false)
  const previewState = reactive<Live2DPreviewState>({
    renderer: 'pixel',
    pixelStyle: DEFAULT_PIXEL_PET_STYLE,
    live2dModelId: DEFAULT_INSTALLED_LIVE2D_MODEL_ID,
    activity: 'idle',
    emotion: 'calm',
    talkingSequence: 0
  })

  const live2DModelOptions = LIVE2D_MODEL_OPTIONS
  const pixelStyleOptions = PIXEL_PET_STYLE_OPTIONS
  const rendererOptions = PET_RENDERER_OPTIONS
  const activityOptions = LIVE2D_ACTIVITY_OPTIONS
  const emotionOptions = LIVE2D_EMOTION_OPTIONS

  const currentLive2DModel = computed(() =>
    previewState.live2dModelId ? tryResolveLive2DModelConfig(previewState.live2dModelId) : null
  )

  const live2DModelIdModel = computed({
    get: () => previewState.live2dModelId ?? '',
    set: (value: string) => {
      previewState.live2dModelId = value ? (value as Live2DModelId) : null
    }
  })

  const previewModelId = computed<Live2DModelId>(() => {
    if (previewState.renderer === 'pixel') {
      return pixelStyleToModelId(previewState.pixelStyle)
    }
    return previewState.live2dModelId ?? DEFAULT_LIVE2D_MODEL_ID
  })

  const previewRendererPreferences = computed<Partial<PetRendererPreferences>>(() => {
    if (previewState.renderer === 'pixel') {
      return {
        rendererMode: 'pixel',
        defaultPixelStyle: defaultPixelStyle.value,
        pixelStyleOverride: previewState.pixelStyle,
        preferredLive2DModelId: previewState.live2dModelId
      }
    }
    return {
      rendererMode: 'live2d',
      defaultPixelStyle: defaultPixelStyle.value,
      pixelStyleOverride: null,
      preferredLive2DModelId: previewState.live2dModelId
    }
  })

  const talkingSignal = computed(() => ({
    sequence: previewState.talkingSequence,
    energy: previewState.activity === 'talking' ? 1 : 0
  }))

  const statusText = computed(() => {
    if (previewState.renderer === 'pixel') {
      return formatPixelPreviewStatus({
        activity: previewState.activity,
        emotion: previewState.emotion,
        styleName: getPixelPetManifest(previewState.pixelStyle).name
      })
    }

    if (!currentLive2DModel.value) {
      return live2DModelOptions.length
        ? `未找到模型 ${previewState.live2dModelId ?? ''} · 请按 docs/live2d-setup.md 安装`
        : '未安装 Live2D 模型 · 请按 docs/live2d-setup.md 安装 Core 与模型'
    }
    const expressionId = currentLive2DModel.value.expressionByEmotion[previewState.emotion]
    return formatLive2DPreviewStatus({
      activity: previewState.activity,
      expressionId: expressionId ?? null,
      expressionLabel: expressionId
        ? currentLive2DModel.value.expressionLabels[expressionId]
        : null,
      modelName: currentLive2DModel.value.name
    })
  })

  function setRenderer(nextRenderer: PetRendererType): void {
    if (!LIVE2D_UI_ENABLED) {
      previewState.renderer = 'pixel'
      return
    }
    previewState.renderer = nextRenderer
  }

  function setPixelStyle(nextStyle: PixelPetStyle): void {
    previewState.pixelStyle = nextStyle
  }

  function setActivity(nextActivity: Live2DActivity): void {
    previewState.activity = nextActivity
    if (nextActivity === 'talking') {
      previewState.talkingSequence += 1
    }
  }

  function setEmotion(nextEmotion: Live2DEmotion): void {
    previewState.emotion = nextEmotion
  }

  async function setDefaultPixelStyle(): Promise<void> {
    if (savingDefaultStyle.value) return
    savingDefaultStyle.value = true
    try {
      const updated = await window.api.live2dPet.setRendererPreferences({
        defaultPixelStyle: previewState.pixelStyle
      })
      defaultPixelStyle.value = updated.defaultPixelStyle
      const styleName = getPixelPetManifest(updated.defaultPixelStyle).name
      ElMessage.success(`已将「${styleName}」设为默认桌宠风格`)
    } catch (error) {
      console.error('[PetWorkbench] failed to persist default pixel style', error)
      ElMessage.error('保存默认风格失败，请稍后重试')
    } finally {
      savingDefaultStyle.value = false
    }
  }

  async function toggleDesktopPet(): Promise<void> {
    try {
      const settings = await window.api.live2dPet.getSettings()
      if (settings.visible) {
        await window.api.live2dPet.toggle()
        return
      }

      const context = await window.api.live2dPet.getContext()
      if (context.characterId !== null) {
        await window.api.live2dPet.toggle()
        return
      }

      if (previewState.renderer === 'live2d') {
        await window.api.live2dPet.setRendererPreferences({
          rendererMode: 'live2d',
          preferredLive2DModelId: previewState.live2dModelId
        })
      } else {
        await window.api.live2dPet.setRendererPreferences({
          rendererMode: 'pixel',
          pixelStyleOverride: previewState.pixelStyle
        })
      }

      await window.api.live2dPet.open({
        characterId: null,
        modelId: previewModelId.value,
        emotion: previewState.emotion
      })
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle desktop pet', error)
      await window.api.live2dPet.toggle()
    }
  }

  async function toggleGravityEnabled(): Promise<void> {
    if (savingGravityEnabled.value) return
    savingGravityEnabled.value = true
    const nextEnabled = !gravityEnabled.value
    try {
      const updated = await window.api.live2dPet.setGravityEnabled(nextEnabled)
      gravityEnabled.value = updated.gravityEnabled
      ElMessage.success(
        updated.gravityEnabled
          ? '已开启重力模式：拖拽抛掷桌面桌宠将自由下落并弹性反弹'
          : '已关闭重力模式：桌宠可自由悬浮在任意位置'
      )
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle gravity mode', error)
      ElMessage.error('切换重力模式失败，请稍后重试')
    } finally {
      savingGravityEnabled.value = false
    }
  }

  function syncGravitySetting(): void {
    void window.api.live2dPet
      .getSettings()
      .then((settings) => {
        gravityEnabled.value = Boolean(settings.gravityEnabled)
      })
      .catch(() => undefined)
  }

  onMounted(() => {
    syncGravitySetting()
    window.addEventListener('focus', syncGravitySetting)
    void window.api.live2dPet
      .getRendererPreferences()
      .then((preferences) => {
        defaultPixelStyle.value = preferences.defaultPixelStyle
        previewState.pixelStyle = preferences.pixelStyleOverride ?? preferences.defaultPixelStyle
        if (preferences.preferredLive2DModelId && !previewState.live2dModelId) {
          previewState.live2dModelId = preferences.preferredLive2DModelId
        }
      })
      .catch(() => undefined)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('focus', syncGravitySetting)
  })

  return {
    activityOptions,
    currentLive2DModel,
    defaultPixelStyle,
    emotionOptions,
    gravityEnabled,
    live2DModelIdModel,
    live2DModelOptions,
    live2dUiEnabled: LIVE2D_UI_ENABLED,
    pixelStyleOptions,
    previewModelId,
    previewRendererPreferences,
    previewState,
    rendererOptions,
    savingDefaultStyle,
    savingGravityEnabled,
    setActivity,
    setDefaultPixelStyle,
    setEmotion,
    setPixelStyle,
    setRenderer,
    statusText,
    talkingSignal,
    toggleDesktopPet,
    toggleGravityEnabled
  }
}
