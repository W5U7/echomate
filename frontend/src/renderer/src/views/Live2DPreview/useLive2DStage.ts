import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef
} from 'vue'
import * as PIXI from 'pixi.js'
import { ShaderSystem } from '@pixi/core'
import { install as installUnsafeEval } from '@pixi/unsafe-eval'

import type {
  Live2DExpressionId,
  Live2DModelId,
  Live2DMotionRequest
} from '@renderer/services/live2dModelRegistry'
import {
  driveLive2DExpression,
  resolveLive2DExpressionId
} from '@renderer/services/live2dExpressionDriver'
import { resolveRendererPublicAssetUrl } from '@renderer/services/rendererPublicAssetUrl'
import type { Live2DActivity, Live2DEmotion } from '@shared/live2dModelContract'
import {
  assertCubism4CoreVersion,
  calculateLive2DModelPlacement,
  live2DErrorMessage,
  live2DStageStatusLabel,
  LIVE2D_LOADING_MESSAGE,
  live2DStepError,
  resolveLive2DStageActivity
} from './live2dStageRules'

type Cubism4Module = typeof import('pixi-live2d-display/cubism4')
type PixiLive2DModel = InstanceType<Cubism4Module['Live2DModel']>
type Live2DCoreNamespace = {
  Version?: {
    csmGetVersion?: () => number
  }
}
type Live2DWindow = Window & {
  PIXI?: typeof PIXI
  Live2DCubismCore?: Live2DCoreNamespace
}

export type PetStageBackdropMode = 'studio' | 'dark' | 'checker'

export interface Live2DStageProps {
  modelId: Live2DModelId
  modelUrl: string
  emotion: Live2DEmotion
  expression: Live2DExpressionId | null
  motionRequest: Live2DMotionRequest | null
  activity: Live2DActivity
  variant: 'preview' | 'pet'
  backdropMode?: PetStageBackdropMode
  showOverlay: boolean
  showStatusMessage: boolean
  modelScale: number
  modelYOffset: number
}

const CUBISM_CORE_URL = resolveRendererPublicAssetUrl('Core/cubism4/live2dcubismcore.min.js')
let cubismCorePromise: Promise<void> | null = null
let cubism4ModulePromise: Promise<Cubism4Module> | null = null

installUnsafeEval({ ShaderSystem })

interface Live2DStage {
  activity: ComputedRef<Live2DActivity>
  loadFailed: Ref<boolean>
  modelReady: Ref<boolean>
  statusLabel: ComputedRef<string>
  statusMessage: Ref<string>
}

export function useLive2DStage(
  props: Readonly<Live2DStageProps>,
  stageRef: Readonly<ShallowRef<HTMLElement | null>>
): Live2DStage {
  const modelReady = ref(false)
  const loadFailed = ref(false)
  const statusMessage = ref('')

  let pixiApp: PIXI.Application | null = null
  let live2dModel: PixiLive2DModel | null = null
  let resizeObserver: ResizeObserver | null = null
  let modelTicker: ((delta: number) => void) | null = null
  let canvasElement: HTMLCanvasElement | null = null
  let handleContextLost: ((event: Event) => void) | null = null
  let handleContextRestored: (() => void) | null = null
  let loadRunId = 0
  let expressionRunId = 0
  let motionRunId = 0
  let lastAppliedExpression: Live2DExpressionId | null = null
  let lastAppliedMotionSequence = 0

  const activity = computed<Live2DActivity>(() =>
    resolveLive2DStageActivity(statusMessage.value, props.activity)
  )
  const statusLabel = computed(() =>
    live2DStageStatusLabel(statusMessage.value, modelReady.value, props.activity)
  )

  async function loadModel(): Promise<void> {
    const currentRunId = ++loadRunId
    let candidateApp: PIXI.Application | null = null
    let candidateModel: PixiLive2DModel | null = null
    modelReady.value = false
    loadFailed.value = false
    statusMessage.value = LIVE2D_LOADING_MESSAGE
    cleanupModel()

    await nextTick()
    const host = stageRef.value
    if (!host) return

    if (!props.modelUrl) {
      loadFailed.value = true
      statusMessage.value = live2DErrorMessage(new Error('LIVE2D_MODEL_URL_MISSING'))
      return
    }

    try {
      await waitForStageSize(host, currentRunId)
      if (currentRunId !== loadRunId) return
      ;(window as Live2DWindow).PIXI = PIXI
      const cubism4 = await runAsyncStep('加载 Cubism4 插件', () => loadCubism4Module())
      cubism4.Live2DModel.registerTicker(PIXI.Ticker)
      if (currentRunId !== loadRunId) return

      candidateApp = runSyncStep(
        '创建 PIXI 舞台',
        () =>
          new PIXI.Application({
            backgroundAlpha: 0,
            antialias: true,
            autoDensity: true,
            resolution: window.devicePixelRatio || 1,
            resizeTo: host
          })
      )

      const viewCanvas = candidateApp.view as HTMLCanvasElement
      host.replaceChildren(viewCanvas)

      candidateModel = await runAsyncStep('加载 Live2D 模型', () =>
        cubism4.Live2DModel.from(props.modelUrl, {
          autoInteract: false,
          autoUpdate: false,
          motionPreload: cubism4.MotionPreloadStrategy.NONE
        })
      )
      if (currentRunId !== loadRunId) {
        destroyCandidateModel(candidateApp, candidateModel)
        return
      }

      candidateModel.anchor.set(0.5, 0.5)
      candidateApp.stage.addChild(candidateModel)
      const committedApp = candidateApp
      const committedModel = candidateModel
      const committedTicker = (): void => {
        committedModel.update(committedApp.ticker.deltaMS)
      }
      committedApp.ticker.add(committedTicker)

      pixiApp = committedApp
      live2dModel = committedModel
      modelTicker = committedTicker
      canvasElement = viewCanvas
      handleContextLost = (event: Event): void => {
        event.preventDefault()
        modelReady.value = false
        statusMessage.value = '渲染上下文已中断，正在等待恢复…'
      }
      handleContextRestored = (): void => {
        void loadModel()
      }
      viewCanvas.addEventListener('webglcontextlost', handleContextLost)
      viewCanvas.addEventListener('webglcontextrestored', handleContextRestored)

      candidateApp = null
      candidateModel = null
      resizeObserver = new ResizeObserver(() => {
        requestAnimationFrame(() => fitModelToStage())
      })
      resizeObserver.observe(host)

      await nextAnimationFrame()
      if (currentRunId !== loadRunId) return
      fitModelToStage()
      if (document.hidden) {
        committedApp.stop()
      } else {
        committedApp.start()
      }
      modelReady.value = true
      loadFailed.value = false
      statusMessage.value = ''
      await applyExpression()
      await applyMotion()
    } catch (error) {
      destroyCandidateModel(candidateApp, candidateModel)
      if (currentRunId !== loadRunId) return
      console.error('[Live2DStage] load failed', error)
      cleanupModel()
      modelReady.value = false
      loadFailed.value = true
      statusMessage.value = live2DErrorMessage(error)
    }
  }

  function releaseWebGLContext(app: PIXI.Application | null): void {
    if (!app) return
    try {
      const renderer = app.renderer as { gl?: WebGLRenderingContext | WebGL2RenderingContext }
      renderer.gl?.getExtension('WEBGL_lose_context')?.loseContext()
    } catch {
      // Ignore context teardown errors
    }
  }

  function destroyCandidateModel(
    app: PIXI.Application | null,
    model: PixiLive2DModel | null
  ): void {
    if (app && model && model.parent === app.stage) app.stage.removeChild(model)
    model?.destroy({ children: true })
    releaseWebGLContext(app)
    app?.destroy(true, { children: true, texture: true, baseTexture: true })
  }

  function cleanupModel(): void {
    resizeObserver?.disconnect()
    resizeObserver = null
    if (canvasElement) {
      if (handleContextLost) {
        canvasElement.removeEventListener('webglcontextlost', handleContextLost)
      }
      if (handleContextRestored) {
        canvasElement.removeEventListener('webglcontextrestored', handleContextRestored)
      }
    }
    canvasElement = null
    handleContextLost = null
    handleContextRestored = null
    if (pixiApp && modelTicker) pixiApp.ticker.remove(modelTicker)
    modelTicker = null
    live2dModel?.destroy({ children: true })
    live2dModel = null
    expressionRunId += 1
    motionRunId += 1
    lastAppliedExpression = null
    lastAppliedMotionSequence = 0
    releaseWebGLContext(pixiApp)
    pixiApp?.destroy(true, { children: true, texture: true, baseTexture: true })
    pixiApp = null
  }

  function fitModelToStage(): void {
    const host = stageRef.value
    if (!host || !pixiApp || !live2dModel) return

    try {
      live2dModel.scale.set(1)
      const placement = calculateLive2DModelPlacement(
        host.clientWidth,
        host.clientHeight,
        live2dModel.internalModel?.width ?? live2dModel.width,
        live2dModel.internalModel?.height ?? live2dModel.height,
        props.modelScale,
        props.modelYOffset
      )
      pixiApp.renderer.resize(host.clientWidth, host.clientHeight)
      live2dModel.scale.set(placement.scale)
      live2dModel.x = placement.x
      live2dModel.y = placement.y
    } catch (error) {
      statusMessage.value = live2DErrorMessage(error)
    }
  }

  async function applyExpression(): Promise<void> {
    if (!modelReady.value || !live2dModel) return

    const modelId = props.modelId
    const emotion = props.emotion
    const expressionId = resolveLive2DExpressionId(modelId, emotion, props.expression)
    if (!expressionId) {
      lastAppliedExpression = null
      statusMessage.value = ''
      return
    }
    if (lastAppliedExpression === expressionId) return

    const currentRunId = ++expressionRunId
    try {
      await driveLive2DExpression(live2dModel, expressionId)
      if (currentRunId === expressionRunId) {
        lastAppliedExpression = expressionId
        statusMessage.value = ''
      }
    } catch (error) {
      console.error('[Live2DStage] expression failed', { modelId, emotion, expressionId }, error)
      if (currentRunId === expressionRunId) {
        lastAppliedExpression = null
        statusMessage.value = live2DErrorMessage(error)
      }
    }
  }

  async function applyMotion(): Promise<void> {
    if (!modelReady.value || !live2dModel || !props.motionRequest) return
    if (lastAppliedMotionSequence === props.motionRequest.sequence) return

    const currentRunId = ++motionRunId
    const motion = props.motionRequest
    try {
      const applied = await live2dModel.motion(motion.group, motion.index)
      if (!applied) throw new Error(`LIVE2D_MOTION_NOT_FOUND:${motion.group}:${motion.index}`)
      if (currentRunId === motionRunId) {
        lastAppliedMotionSequence = motion.sequence
        statusMessage.value = ''
      }
    } catch (error) {
      if (currentRunId === motionRunId) statusMessage.value = live2DErrorMessage(error)
    }
  }

  async function waitForStageSize(host: HTMLElement, runId: number): Promise<void> {
    for (let index = 0; index < 20; index += 1) {
      if (runId !== loadRunId) return
      if (host.clientWidth >= 40 && host.clientHeight >= 120) return
      await nextAnimationFrame()
    }
    throw new Error(`LIVE2D_STAGE_SIZE_INVALID:${host.clientWidth}x${host.clientHeight}`)
  }

  watch(
    () => props.modelUrl,
    () => void loadModel()
  )
  watch(
    () => [props.emotion, props.expression],
    () => void applyExpression()
  )
  watch(
    () => props.motionRequest?.sequence,
    () => void applyMotion()
  )
  watch(
    () => [props.modelScale, props.modelYOffset],
    () => fitModelToStage()
  )

  function handleVisibilityChange(): void {
    if (!pixiApp) return
    if (document.hidden) {
      pixiApp.stop()
    } else {
      pixiApp.start()
    }
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', handleVisibilityChange)
    void loadModel()
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    loadRunId += 1
    cleanupModel()
  })

  return { activity, loadFailed, modelReady, statusLabel, statusMessage }
}

function ensureCubismCore(): Promise<void> {
  const liveWindow = window as Live2DWindow
  if (liveWindow.Live2DCubismCore) {
    try {
      assertCubism4CoreVersion(liveWindow.Live2DCubismCore.Version?.csmGetVersion?.())
      return Promise.resolve()
    } catch (error) {
      return Promise.reject(error)
    }
  }
  if (cubismCorePromise) return cubismCorePromise

  cubismCorePromise = new Promise<void>((resolve, reject) => {
    const finish = (): void => {
      const core = (window as Live2DWindow).Live2DCubismCore
      if (!core) {
        reject(new Error('CUBISM_CORE_MISSING'))
        return
      }
      try {
        assertCubism4CoreVersion(core.Version?.csmGetVersion?.())
        resolve()
      } catch (error) {
        reject(error)
      }
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${CUBISM_CORE_URL}"]`)
    if (existing) {
      if (existing.dataset.cubismLoaded === 'true') {
        finish()
        return
      }
      if (existing.dataset.cubismFailed === 'true') {
        existing.remove()
      } else {
        existing.addEventListener('load', finish, { once: true })
        existing.addEventListener('error', () => reject(new Error('CUBISM_CORE_MISSING')), {
          once: true
        })
        return
      }
    }

    const script = document.createElement('script')
    script.src = CUBISM_CORE_URL
    script.async = true
    script.onload = () => {
      script.dataset.cubismLoaded = 'true'
      finish()
    }
    script.onerror = () => {
      script.dataset.cubismFailed = 'true'
      reject(new Error('CUBISM_CORE_MISSING'))
    }
    document.head.appendChild(script)
  }).catch((error) => {
    cubismCorePromise = null
    throw error
  })
  return cubismCorePromise
}

async function loadCubism4Module(): Promise<Cubism4Module> {
  await ensureCubismCore()
  if (!cubism4ModulePromise) {
    cubism4ModulePromise = import('pixi-live2d-display/cubism4').catch((error) => {
      cubism4ModulePromise = null
      throw error
    })
  }
  return cubism4ModulePromise
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

function runSyncStep<T>(step: string, runner: () => T): T {
  try {
    return runner()
  } catch (error) {
    throw live2DStepError(step, error)
  }
}

async function runAsyncStep<T>(step: string, runner: () => Promise<T>): Promise<T> {
  try {
    return await runner()
  } catch (error) {
    throw live2DStepError(step, error)
  }
}
