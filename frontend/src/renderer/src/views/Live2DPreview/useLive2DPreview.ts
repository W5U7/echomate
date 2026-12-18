import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  type ComputedRef,
  type Ref
} from 'vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import {
  PIXEL_PET_STYLE_OPTIONS,
  getPixelPetManifest,
  type PixelPetStyleManifest
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { Live2DPetSyncSnapshot } from '@shared/electronIpcContract'
import {
  DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER,
  LIVE2D_PET_SCALE_OPTIONS,
  type Live2DActivity,
  type Live2DEmotion,
  type Live2DModelId,
  type Live2DPetScaleMultiplier
} from '@shared/live2dModelContract'
import {
  DEFAULT_PIXEL_PET_STYLE,
  pixelStyleToModelId,
  type PetRendererPreferences,
  type PixelPetStyle
} from '@shared/petRendererContract'

import {
  LIVE2D_ACTIVITY_OPTIONS,
  LIVE2D_EMOTION_OPTIONS,
  formatPixelPreviewStatus
} from './presentation'

interface Live2DPreviewState {
  pixelStyle: PixelPetStyle
  activity: Live2DActivity
  emotion: Live2DEmotion
  talkingSequence: number
}

interface Live2DPreview {
  activityOptions: typeof LIVE2D_ACTIVITY_OPTIONS
  alwaysOnTop: Ref<boolean>
  defaultPixelStyle: Ref<PixelPetStyle>
  emotionOptions: typeof LIVE2D_EMOTION_OPTIONS
  gravityEnabled: Ref<boolean>
  petVisible: Ref<boolean>
  pixelStyleOptions: readonly PixelPetStyleManifest[]
  pixelStyleOverride: Ref<PixelPetStyle | null>
  previewModelId: ComputedRef<Live2DModelId>
  previewRendererPreferences: ComputedRef<Partial<PetRendererPreferences>>
  previewState: Live2DPreviewState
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
  statusText: ComputedRef<string>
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
  const previewState = reactive<Live2DPreviewState>({
    pixelStyle: DEFAULT_PIXEL_PET_STYLE,
    activity: 'idle',
    emotion: 'calm',
    talkingSequence: 0
  })

  const pixelStyleOptions = PIXEL_PET_STYLE_OPTIONS
  const activityOptions = LIVE2D_ACTIVITY_OPTIONS
  const emotionOptions = LIVE2D_EMOTION_OPTIONS
  const scaleOptions = LIVE2D_PET_SCALE_OPTIONS

  let cleanupStateSync: (() => void) | null = null

  const previewModelId = computed<Live2DModelId>(() => pixelStyleToModelId(previewState.pixelStyle))

  const previewRendererPreferences = computed<Partial<PetRendererPreferences>>(() => ({
    rendererMode: 'pixel',
    defaultPixelStyle: defaultPixelStyle.value,
    pixelStyleOverride: previewState.pixelStyle
  }))

  const statusText = computed(() =>
    formatPixelPreviewStatus({
      activity: previewState.activity,
      emotion: previewState.emotion,
      styleName: getPixelPetManifest(previewState.pixelStyle).name
    })
  )

  function applySyncSnapshot(snapshot: Live2DPetSyncSnapshot, hydratePreviewStyle = false): void {
    petVisible.value = snapshot.visible
    alwaysOnTop.value = snapshot.alwaysOnTop
    gravityEnabled.value = snapshot.gravityEnabled
    scaleMultiplier.value = snapshot.scaleMultiplier
    defaultPixelStyle.value = snapshot.rendererPreferences.defaultPixelStyle
    pixelStyleOverride.value = snapshot.rendererPreferences.pixelStyleOverride
    if (hydratePreviewStyle) {
      previewState.pixelStyle =
        snapshot.rendererPreferences.pixelStyleOverride ??
        snapshot.rendererPreferences.defaultPixelStyle
    }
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

      await window.api.live2dPet.setRendererPreferences({
        rendererMode: 'auto',
        defaultPixelStyle: previewState.pixelStyle,
        pixelStyleOverride: null
      })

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
    defaultPixelStyle,
    emotionOptions,
    gravityEnabled,
    petVisible,
    pixelStyleOptions,
    pixelStyleOverride,
    previewModelId,
    previewRendererPreferences,
    previewState,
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
    statusText,
    toggleAlwaysOnTop,
    toggleDesktopPet,
    toggleGravityEnabled
  }
}
