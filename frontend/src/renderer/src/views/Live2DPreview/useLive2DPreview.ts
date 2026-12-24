import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  type ComputedRef,
  type Ref
} from 'vue'
import { notify } from '@renderer/utils/uiFeedback'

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
  type Live2DPetScaleMultiplier
} from '@shared/live2dModelContract'
import {
  DEFAULT_PIXEL_PET_STYLE,
  pixelStyleToModelId,
  type PixelPetStyle
} from '@shared/petRendererContract'

import {
  LIVE2D_ACTIVITY_OPTIONS,
  LIVE2D_EMOTION_OPTIONS,
  formatPixelPreviewStatus
} from './presentation'

export type Live2DPreviewMicroAction = 'nod' | 'peek' | 'cheer' | 'sigh'

const PREVIEW_MICRO_ACTION_DURATION_MS = 2400

interface Live2DPreviewState {
  pixelStyle: PixelPetStyle
  activity: Live2DActivity
  emotion: Live2DEmotion
  talkingSequence: number
  microAction: Live2DPreviewMicroAction | null
  reactionSequence: number
}

interface Live2DPreview {
  activityOptions: typeof LIVE2D_ACTIVITY_OPTIONS
  alwaysOnTop: Ref<boolean>
  defaultPixelStyle: Ref<PixelPetStyle>
  emotionOptions: typeof LIVE2D_EMOTION_OPTIONS
  gravityEnabled: Ref<boolean>
  windowPerchEnabled: Ref<boolean>
  workRhythmEnabled: Ref<boolean>
  petVisible: Ref<boolean>
  pixelStyleOptions: readonly PixelPetStyleManifest[]
  pixelStyleOverride: Ref<PixelPetStyle | null>
  previewState: Live2DPreviewState
  resetPetPosition: () => Promise<void>
  savingAlwaysOnTop: Ref<boolean>
  savingDefaultStyle: Ref<boolean>
  savingGravityEnabled: Ref<boolean>
  savingWindowPerchEnabled: Ref<boolean>
  savingWorkRhythmEnabled: Ref<boolean>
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
  toggleWindowPerchEnabled: () => Promise<void>
  toggleWorkRhythmEnabled: () => Promise<void>
  triggerMicroAction: (action: Live2DPreviewMicroAction) => void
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
  const windowPerchEnabled = ref(true)
  const savingWindowPerchEnabled = ref(false)
  const workRhythmEnabled = ref(true)
  const savingWorkRhythmEnabled = ref(false)
  const scaleMultiplier = ref<Live2DPetScaleMultiplier>(DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER)
  const savingScale = ref(false)
  const previewState = reactive<Live2DPreviewState>({
    pixelStyle: DEFAULT_PIXEL_PET_STYLE,
    activity: 'idle',
    emotion: 'calm',
    talkingSequence: 0,
    microAction: null,
    reactionSequence: 0
  })

  const pixelStyleOptions = PIXEL_PET_STYLE_OPTIONS
  const activityOptions = LIVE2D_ACTIVITY_OPTIONS
  const emotionOptions = LIVE2D_EMOTION_OPTIONS
  const scaleOptions = LIVE2D_PET_SCALE_OPTIONS

  let cleanupStateSync: (() => void) | null = null
  let microActionClearTimer: ReturnType<typeof setTimeout> | null = null
  let userSelectedPreviewStyle = false
  let unmounted = false

  function clearMicroActionTimer(): void {
    if (microActionClearTimer !== null) {
      clearTimeout(microActionClearTimer)
      microActionClearTimer = null
    }
  }

  function clearMicroAction(): void {
    clearMicroActionTimer()
    previewState.microAction = null
  }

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
    windowPerchEnabled.value = snapshot.windowPerchEnabled ?? true
    workRhythmEnabled.value = snapshot.workRhythmEnabled ?? true
    scaleMultiplier.value = snapshot.scaleMultiplier
    defaultPixelStyle.value = snapshot.rendererPreferences.defaultPixelStyle
    pixelStyleOverride.value = snapshot.rendererPreferences.pixelStyleOverride
    if (hydratePreviewStyle && !userSelectedPreviewStyle) {
      previewState.pixelStyle =
        snapshot.rendererPreferences.pixelStyleOverride ??
        snapshot.rendererPreferences.defaultPixelStyle
    }
  }

  function setPixelStyle(nextStyle: PixelPetStyle): void {
    userSelectedPreviewStyle = true
    clearMicroAction()
    previewState.pixelStyle = nextStyle
  }

  function setActivity(nextActivity: Live2DActivity): void {
    if (nextActivity !== 'idle') {
      clearMicroAction()
    }
    previewState.activity = nextActivity
    if (nextActivity === 'talking') {
      previewState.talkingSequence += 1
    }
  }

  function setEmotion(nextEmotion: Live2DEmotion): void {
    previewState.emotion = nextEmotion
  }

  function triggerMicroAction(action: Live2DPreviewMicroAction): void {
    clearMicroActionTimer()
    if (previewState.activity !== 'idle') {
      previewState.activity = 'idle'
    }
    previewState.microAction = action
    previewState.reactionSequence += 1
    microActionClearTimer = setTimeout(() => {
      microActionClearTimer = null
      previewState.microAction = null
    }, PREVIEW_MICRO_ACTION_DURATION_MS)
  }

  async function setDefaultPixelStyle(): Promise<void> {
    if (savingDefaultStyle.value) return
    savingDefaultStyle.value = true
    try {
      const updated = await window.api.live2dPet.setRendererPreferences({
        defaultPixelStyle: previewState.pixelStyle,
        pixelStyleOverride: null
      })
      defaultPixelStyle.value = updated.defaultPixelStyle
      pixelStyleOverride.value = updated.pixelStyleOverride
      const styleName = getPixelPetManifest(updated.defaultPixelStyle).name
      notify.success(`已将「${styleName}」设为默认桌宠风格并同步到桌面`)
    } catch (error) {
      console.error('[PetWorkbench] failed to persist default pixel style', error)
      notify.error('保存默认风格失败，请稍后重试')
    } finally {
      savingDefaultStyle.value = false
    }
  }

  async function toggleDesktopPet(): Promise<void> {
    try {
      const snapshot = await window.api.live2dPet.getSyncSnapshot()
      if (snapshot.visible || snapshot.context.characterId !== null) {
        const next = await window.api.live2dPet.toggle()
        petVisible.value = next.visible
        return
      }

      const opened = await window.api.live2dPet.open({
        characterId: null,
        modelId: pixelStyleToModelId(previewState.pixelStyle),
        emotion: previewState.emotion
      })
      petVisible.value = opened.visible
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle desktop pet', error)
      try {
        const fallback = await window.api.live2dPet.toggle()
        petVisible.value = fallback.visible
      } catch (fallbackError) {
        console.error('[PetWorkbench] fallback toggle desktop pet failed', fallbackError)
        notify.error('切换桌面伙伴失败，请稍后重试')
      }
    }
  }

  async function toggleGravityEnabled(): Promise<void> {
    if (savingGravityEnabled.value) return
    savingGravityEnabled.value = true
    const nextEnabled = !gravityEnabled.value
    try {
      const updated = await window.api.live2dPet.setGravityEnabled(nextEnabled)
      gravityEnabled.value = updated.gravityEnabled
      notify.success(
        updated.gravityEnabled
          ? '已开启重力模式：拖拽抛掷桌面桌宠将自由下落并弹性反弹'
          : '已关闭重力模式：桌宠可自由悬浮在任意位置'
      )
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle gravity mode', error)
      notify.error('切换重力模式失败，请稍后重试')
    } finally {
      savingGravityEnabled.value = false
    }
  }

  async function toggleWindowPerchEnabled(): Promise<void> {
    if (savingWindowPerchEnabled.value) return
    savingWindowPerchEnabled.value = true
    const nextEnabled = !windowPerchEnabled.value
    try {
      const updated = await window.api.live2dPet.setWindowPerchEnabled(nextEnabled)
      windowPerchEnabled.value = updated.windowPerchEnabled
      notify.success(
        updated.windowPerchEnabled
          ? '已开启窗口顶栏栖息：桌宠可停靠在前台应用窗口边缘'
          : '已关闭窗口顶栏栖息'
      )
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle window perch', error)
      notify.error('切换窗口顶栏栖息失败，请稍后重试')
    } finally {
      savingWindowPerchEnabled.value = false
    }
  }

  async function toggleWorkRhythmEnabled(): Promise<void> {
    if (savingWorkRhythmEnabled.value) return
    savingWorkRhythmEnabled.value = true
    const nextEnabled = !workRhythmEnabled.value
    try {
      const updated = await window.api.live2dPet.setWorkRhythmEnabled(nextEnabled)
      workRhythmEnabled.value = updated.workRhythmEnabled
      notify.success(
        updated.workRhythmEnabled
          ? '已开启系统节拍感知（仅基于系统空闲时长，零按键监听）'
          : '已关闭系统节拍感知'
      )
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle work rhythm', error)
      notify.error('切换系统节拍感知失败，请稍后重试')
    } finally {
      savingWorkRhythmEnabled.value = false
    }
  }

  async function toggleAlwaysOnTop(): Promise<void> {
    if (savingAlwaysOnTop.value) return
    savingAlwaysOnTop.value = true
    const nextValue = !alwaysOnTop.value
    try {
      const updated = await window.api.live2dPet.setAlwaysOnTop(nextValue)
      alwaysOnTop.value = updated.alwaysOnTop
      notify.success(updated.alwaysOnTop ? '桌宠已保持置顶' : '已取消桌宠置顶')
    } catch (error) {
      console.error('[PetWorkbench] failed to toggle always on top', error)
      notify.error('切换置顶状态失败，请稍后重试')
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
      notify.error('调整桌宠缩放失败，请稍后重试')
    } finally {
      savingScale.value = false
    }
  }

  async function resetPetPosition(): Promise<void> {
    try {
      await window.api.live2dPet.resetPosition()
      notify.success('已重置桌宠位置到主屏幕右下角')
    } catch (error) {
      console.error('[PetWorkbench] failed to reset pet position', error)
      notify.error('重置桌宠位置失败，请稍后重试')
    }
  }

  function syncSnapshot(hydratePreviewStyle = false): void {
    void window.api.live2dPet
      .getSyncSnapshot()
      .then((snapshot) => {
        if (unmounted) return
        applySyncSnapshot(snapshot, hydratePreviewStyle)
      })
      .catch(() => undefined)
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
    unmounted = true
    clearMicroActionTimer()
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
    windowPerchEnabled,
    workRhythmEnabled,
    petVisible,
    pixelStyleOptions,
    pixelStyleOverride,
    previewState,
    resetPetPosition,
    savingAlwaysOnTop,
    savingDefaultStyle,
    savingGravityEnabled,
    savingWindowPerchEnabled,
    savingWorkRhythmEnabled,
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
    toggleGravityEnabled,
    toggleWindowPerchEnabled,
    toggleWorkRhythmEnabled,
    triggerMicroAction
  }
}
