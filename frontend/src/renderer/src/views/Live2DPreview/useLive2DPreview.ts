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
import type { Live2DPetSyncSnapshot } from '@shared/electronIpcContract'
import {
  DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER,
  LIVE2D_PET_SCALE_OPTIONS,
  type Live2DActivity,
  type Live2DEmotion,
  type Live2DPetScaleMultiplier
} from '@shared/live2dModelContract'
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
  alwaysOnTop: Ref<boolean>
  boundCharacterId: Ref<number | null>
  currentLive2DModel: ComputedRef<Live2DModelConfig | null>
  defaultPixelStyle: Ref<PixelPetStyle>
  emotionOptions: typeof LIVE2D_EMOTION_OPTIONS
  gravityEnabled: Ref<boolean>
  live2DModelIdModel: WritableComputedRef<string>
  live2DModelOptions: typeof LIVE2D_MODEL_OPTIONS
  live2dUiEnabled: boolean
  petVisible: Ref<boolean>
  pixelStyleOptions: readonly PixelPetStyleManifest[]
  pixelStyleOverride: Ref<PixelPetStyle | null>
  previewModelId: ComputedRef<Live2DModelId>
  previewRendererPreferences: ComputedRef<Partial<PetRendererPreferences>>
  previewState: Live2DPreviewState
  rendererOptions: typeof PET_RENDERER_OPTIONS
  resetPetPosition: () => Promise<void>
  savingAlwaysOnTop: Ref<boolean>
  savingDefaultStyle: Ref<boolean>
  savingGravityEnabled: Ref<boolean>
  savingScale: Ref<boolean>
  scaleMultiplier: Ref<Live2DPetScaleMultiplier>
  scaleOptions: typeof LIVE2D_PET_SCALE_OPTIONS
  setActivity: (activity: Live2DActivity) => void
  setDefaultPixelStyle: () => Promise<void>
  setEmotion: (emotion: Live2DEmotion) => void
  setPetScale: (scale: Live2DPetScaleMultiplier) => Promise<void>
  setPixelStyle: (style: PixelPetStyle) => void
  setRenderer: (renderer: PetRendererType) => void
  statusText: ComputedRef<string>
  talkingSignal: ComputedRef<{ sequence: number; energy: number }>
  toggleAlwaysOnTop: () => Promise<void>
  toggleDesktopPet: () => Promise<void>
  toggleGravityEnabled: () => Promise<void>
}

export function useLive2DPreview(): Live2DPreview {
  const defaultPixelStyle = ref<PixelPetStyle>(DEFAULT_PIXEL_PET_STYLE)
  const pixelStyleOverride = ref<PixelPetStyle | null>(null)
  const savingDefaultStyle = ref(false)
  const petVisible = ref(false)
  const alwaysOnTop = ref(true)
  const savingAlwaysOnTop = ref(false)
  const gravityEnabled = ref(false)
  const savingGravityEnabled = ref(false)
  const scaleMultiplier = ref<Live2DPetScaleMultiplier>(DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER)
  const savingScale = ref(false)
  const boundCharacterId = ref<number | null>(null)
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
  const scaleOptions = LIVE2D_PET_SCALE_OPTIONS

  let cleanupStateSync: (() => void) | null = null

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

  function applySyncSnapshot(snapshot: Live2DPetSyncSnapshot, hydratePreviewStyle = false): void {
    petVisible.value = snapshot.visible
    alwaysOnTop.value = snapshot.alwaysOnTop
    gravityEnabled.value = snapshot.gravityEnabled
    scaleMultiplier.value = snapshot.scaleMultiplier
    boundCharacterId.value = snapshot.context.characterId
    defaultPixelStyle.value = snapshot.rendererPreferences.defaultPixelStyle
    pixelStyleOverride.value = snapshot.rendererPreferences.pixelStyleOverride
    if (hydratePreviewStyle) {
      previewState.pixelStyle =
        snapshot.rendererPreferences.pixelStyleOverride ??
        snapshot.rendererPreferences.defaultPixelStyle
      if (snapshot.rendererPreferences.preferredLive2DModelId && !previewState.live2dModelId) {
        previewState.live2dModelId = snapshot.rendererPreferences.preferredLive2DModelId
      }
    }
  }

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
        rendererMode: 'auto',
        defaultPixelStyle: previewState.pixelStyle,
        pixelStyleOverride: null
      })
      defaultPixelStyle.value = updated.defaultPixelStyle
      pixelStyleOverride.value = updated.pixelStyleOverride
      const styleName = getPixelPetManifest(updated.defaultPixelStyle).name
      ElMessage.success(`已将「${styleName}」设为默认桌宠风格并同步到桌面`)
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
        const next = await window.api.live2dPet.toggle()
        petVisible.value = next.visible
        return
      }

      const context = await window.api.live2dPet.getContext()
      if (context.characterId !== null) {
        const next = await window.api.live2dPet.toggle()
        petVisible.value = next.visible
        return
      }

      if (previewState.renderer === 'live2d') {
        await window.api.live2dPet.setRendererPreferences({
          rendererMode: 'live2d',
          preferredLive2DModelId: previewState.live2dModelId
        })
      } else {
        await window.api.live2dPet.setRendererPreferences({
          rendererMode: 'auto',
          defaultPixelStyle: previewState.pixelStyle,
          pixelStyleOverride: null
        })
      }

      const opened = await window.api.live2dPet.open({
        characterId: null,
        modelId: previewModelId.value,
        emotion: previewState.emotion
      })
      petVisible.value = opened.visible
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle desktop pet', error)
      const fallback = await window.api.live2dPet.toggle()
      petVisible.value = fallback.visible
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

  async function toggleAlwaysOnTop(): Promise<void> {
    if (savingAlwaysOnTop.value) return
    savingAlwaysOnTop.value = true
    const nextValue = !alwaysOnTop.value
    try {
      const updated = await window.api.live2dPet.setAlwaysOnTop(nextValue)
      alwaysOnTop.value = updated.alwaysOnTop
      ElMessage.success(updated.alwaysOnTop ? '桌宠已保持置顶' : '已取消桌宠置顶')
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle always on top', error)
      ElMessage.error('切换置顶状态失败，请稍后重试')
    } finally {
      savingAlwaysOnTop.value = false
    }
  }

  async function setPetScale(nextScale: Live2DPetScaleMultiplier): Promise<void> {
    if (savingScale.value || scaleMultiplier.value === nextScale) return
    savingScale.value = true
    try {
      const updated = await window.api.live2dPet.setScale(nextScale)
      scaleMultiplier.value = updated.scaleMultiplier
    } catch (error) {
      console.error('[PetWorkbench] failed to set pet scale', error)
      ElMessage.error('调整桌宠缩放失败，请稍后重试')
    } finally {
      savingScale.value = false
    }
  }

  async function resetPetPosition(): Promise<void> {
    try {
      await window.api.live2dPet.resetPosition()
      ElMessage.success('已重置桌宠位置到主屏幕右下角')
    } catch (error) {
      console.error('[PetWorkbench] failed to reset pet position', error)
      ElMessage.error('重置桌宠位置失败，请稍后重试')
    }
  }

  function syncSnapshot(hydratePreviewStyle = false): void {
    void window.api.live2dPet
      .getSyncSnapshot()
      .then((snapshot) => {
        applySyncSnapshot(snapshot, hydratePreviewStyle)
      })
      .catch(() => {
        void Promise.all([
          window.api.live2dPet.getSettings(),
          window.api.live2dPet.getRendererPreferences()
        ])
          .then(([settings, preferences]) => {
            petVisible.value = settings.visible
            alwaysOnTop.value = settings.alwaysOnTop
            gravityEnabled.value = settings.gravityEnabled
            scaleMultiplier.value = settings.scaleMultiplier
            defaultPixelStyle.value = preferences.defaultPixelStyle
            if (hydratePreviewStyle) {
              previewState.pixelStyle =
                preferences.pixelStyleOverride ?? preferences.defaultPixelStyle
            }
          })
          .catch(() => undefined)
      })
  }

  function handleWindowFocus(): void {
    syncSnapshot(false)
  }

  onMounted(() => {
    syncSnapshot(true)
    cleanupStateSync = window.api.live2dPet.onStateSync((snapshot) => {
      applySyncSnapshot(snapshot, false)
    })
    window.addEventListener('focus', handleWindowFocus)
  })

  onBeforeUnmount(() => {
    cleanupStateSync?.()
    cleanupStateSync = null
    window.removeEventListener('focus', handleWindowFocus)
  })

  return {
    activityOptions,
    alwaysOnTop,
    boundCharacterId,
    currentLive2DModel,
    defaultPixelStyle,
    emotionOptions,
    gravityEnabled,
    live2DModelIdModel,
    live2DModelOptions,
    live2dUiEnabled: LIVE2D_UI_ENABLED,
    petVisible,
    pixelStyleOptions,
    pixelStyleOverride,
    previewModelId,
    previewRendererPreferences,
    previewState,
    rendererOptions,
    resetPetPosition,
    savingAlwaysOnTop,
    savingDefaultStyle,
    savingGravityEnabled,
    savingScale,
    scaleMultiplier,
    scaleOptions,
    setActivity,
    setDefaultPixelStyle,
    setEmotion,
    setPetScale,
    setPixelStyle,
    setRenderer,
    statusText,
    talkingSignal,
    toggleAlwaysOnTop,
    toggleDesktopPet,
    toggleGravityEnabled
  }
}
