import {
  PIXEL_PET_GRID_SIZE,
  PIXEL_VFX_CELL_SIZE,
  PIXEL_VFX_SHEET_URL,
  getPixelPetManifest,
  type PixelPetBodyFrameKey,
  type PixelPetStyleManifest,
  type PixelRect
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type {
  CompanionBehaviorSignal,
  CompanionBondHydration,
  PetBodyHitZone,
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractionOutcome,
  PetInteractiveBounds,
  PetRenderState
} from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import {
  PIXEL_PET_LIP_SYNC_WINDOW_MS,
  advanceLipSyncWindow,
  computeVisualSignature,
  resolveSpeciesAnatomyState,
  type PixelPetFramePlan
} from './pixelPetAnimation'
import {
  clampPixelPetTransform,
  ensureImageLoaded,
  getLoadedPixelImage,
  renderPixelPetToContext,
  resolveAdaptiveVfxPosition,
  resolveFaceXShift,
  resolveFaceYShift,
  resolveQuantizedRenderTransform,
  resolveUnitOffsetBounds,
  type ClampedPixelPetTransform
} from './pixelPetDraw'
import { drawBaseSpeciesAttachmentsForMask } from './pixelPetExpressionPrimitives'
import { isDocumentHidden, resolvePixelPetFrameIntervalMs } from './pixelPetFramePacing'
import {
  PIXEL_HIT_MASK_DILATION_RADIUS,
  buildMaskFromRgbaAlpha,
  buildMaskFromSilhouetteRect,
  computePixelInteractiveBounds,
  computePixelPetBubbleAnchor,
  computePixelPetLayout,
  computeTransformedTopRow,
  dilatePixelMask,
  hitTestPixelPet,
  mapClientPointToSpriteGrid,
  type PixelPetLayout
} from './pixelPetHitMask'
import { resolveSpeciesHitZone } from './speciesGestureProfile'
import {
  isBaseIdleState,
  isDirectInteractionState,
  isPhysicalIdleState,
  isSleepState,
  type SpeciesBehaviorOverlay,
  type SpeciesIdleStateId
} from './species/speciesProfile'
import { SpeciesStateMachine, type SpeciesStateMachineOptions } from './speciesStateMachine'

const MAX_FRAME_DT_MS = 100
const IDENTITY_TRANSFORM: Readonly<ClampedPixelPetTransform> = Object.freeze({
  offsetX: 0,
  offsetY: 0,
  scaleX: 1,
  scaleY: 1
})

interface CachedMaskEntry {
  dilatedMask: Uint8Array
  topNonEmptyRow: number
}

const extractedMaskCache = new Map<string, CachedMaskEntry>()
let reusableMaskCtx: CanvasRenderingContext2D | null = null

function getMaskExtractionContext(): CanvasRenderingContext2D | null {
  if (reusableMaskCtx) return reusableMaskCtx
  if (typeof document === 'undefined') return null
  const offscreen = document.createElement('canvas')
  offscreen.width = PIXEL_PET_GRID_SIZE
  offscreen.height = PIXEL_PET_GRID_SIZE
  reusableMaskCtx = offscreen.getContext('2d', { willReadFrequently: true })
  return reusableMaskCtx
}

function resolveHitMaskForFrame(
  manifest: PixelPetStyleManifest,
  frameKey: PixelPetBodyFrameKey,
  spriteSheet: HTMLImageElement | null
): CachedMaskEntry {
  const cacheKey = `${manifest.style}:${frameKey}`
  const cached = extractedMaskCache.get(cacheKey)
  if (cached) return cached

  if (spriteSheet && typeof document !== 'undefined') {
    try {
      const offCtx = getMaskExtractionContext()
      if (offCtx) {
        offCtx.clearRect(0, 0, PIXEL_PET_GRID_SIZE, PIXEL_PET_GRID_SIZE)
        offCtx.imageSmoothingEnabled = false
        const cellIndex = manifest.frameIndexByKey[frameKey]
        offCtx.drawImage(
          spriteSheet,
          cellIndex * PIXEL_PET_GRID_SIZE,
          0,
          PIXEL_PET_GRID_SIZE,
          PIXEL_PET_GRID_SIZE,
          0,
          0,
          PIXEL_PET_GRID_SIZE,
          PIXEL_PET_GRID_SIZE
        )
        drawBaseSpeciesAttachmentsForMask(offCtx, manifest, frameKey)
        const imageData = offCtx.getImageData(0, 0, PIXEL_PET_GRID_SIZE, PIXEL_PET_GRID_SIZE)
        const { mask, topNonEmptyRow } = buildMaskFromRgbaAlpha(imageData.data)
        const entry: CachedMaskEntry = {
          dilatedMask: dilatePixelMask(mask, PIXEL_HIT_MASK_DILATION_RADIUS),
          topNonEmptyRow
        }
        extractedMaskCache.set(cacheKey, entry)
        return entry
      }
    } catch {
      // Fallback to static silhouette bounds in headless/jsdom environments
    }
  }

  const silhouette = manifest.silhouetteByFrame[frameKey]
  return {
    dilatedMask: dilatePixelMask(
      buildMaskFromSilhouetteRect(silhouette),
      PIXEL_HIT_MASK_DILATION_RADIUS
    ),
    topNonEmptyRow: silhouette.top
  }
}

export type PixelPetRendererAdapterOptions = SpeciesStateMachineOptions

export class PixelPetRendererAdapter {
  private readonly stateMachineOptions: SpeciesStateMachineOptions
  private host: HTMLElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private dangerTintScratchCanvas: HTMLCanvasElement | null = null
  private resizeObserver: ResizeObserver | null = null
  private rafId: number | null = null
  private idleWakeTimer: ReturnType<typeof setTimeout> | null = null
  private state: PetRenderState | null = null
  private layout: PixelPetLayout = computePixelPetLayout(360, 520, 'pet')
  private dpr = 1
  private elapsedMs = 0
  private lastTimestamp: number | null = null
  private lastTalkingSequence = 0
  private lipSyncRemainingMs = 0
  private currentPlan: PixelPetFramePlan | null = null
  private currentMaskEntry: CachedMaskEntry | null = null
  private currentTransform: ClampedPixelPetTransform = { ...IDENTITY_TRANSFORM }
  private lastNotifiedTopRow: number | null = null
  private lastNotifiedMaxBottomPx: number | null = null
  private bubbleAnchorListener: ((anchor: PetBubbleAnchor) => void) | null = null
  private companionSignalListener: ((signal: CompanionBehaviorSignal) => void) | null = null
  private stateMachine: SpeciesStateMachine
  private mounted = false

  constructor(options: PixelPetRendererAdapterOptions = {}) {
    this.stateMachineOptions = options
    this.stateMachine = new SpeciesStateMachine('cat', options)
  }

  /** Exposes current species state ID for diagnostics & verification */
  getCurrentIdleState(): SpeciesIdleStateId {
    return this.stateMachine.getState()
  }

  /** Exposes underlying species FSM instance for white-box diagnostics & testing */
  getStateMachine(): SpeciesStateMachine {
    return this.stateMachine
  }

  setBubbleAnchorListener(listener: ((anchor: PetBubbleAnchor) => void) | null): void {
    this.bubbleAnchorListener = listener
    if (listener && this.mounted) {
      this.lastNotifiedTopRow = null
      this.lastNotifiedMaxBottomPx = null
      this.maybeNotifyBubbleAnchor(true)
    }
  }

  setCompanionSignalListener(listener: ((signal: CompanionBehaviorSignal) => void) | null): void {
    this.companionSignalListener = listener
    this.stateMachine.setCompanionSignalListener(listener)
  }

  isSulkingLocked(): boolean {
    return this.stateMachine.isSulkingLocked()
  }

  hydrateCompanionBond(bond: CompanionBondHydration): void {
    this.stateMachine.hydrateCompanionBond(bond)
    if (this.mounted) {
      this.renderCurrentFrame(0)
      this.wakeRenderLoop()
    }
  }

  setPowerPaused(paused: boolean): void {
    const wasPaused = this.stateMachine.isPowerPaused()
    this.stateMachine.setPowerPaused(paused)
    if (this.state) {
      this.state = { ...this.state, powerPaused: paused }
    }
    if (!this.mounted) return
    if (paused) {
      this.stopRenderLoop()
    } else if (wasPaused) {
      this.lastTimestamp = null
      this.renderCurrentFrame(0)
      this.scheduleNextFrame()
    }
  }

  resetSession(reason: 'character-changed' | 'style-changed' | 'manual' = 'manual'): void {
    this.stateMachine.resetSession(reason)
    if (this.mounted) {
      this.renderCurrentFrame(0)
      this.wakeRenderLoop()
    }
  }

  mount(host: HTMLElement, initialState: PetRenderState): void {
    this.unmount()

    this.host = host
    this.state = { ...initialState }
    this.lastTalkingSequence = initialState.talkingSequence
    this.lipSyncRemainingMs = initialState.activity === 'talking' ? PIXEL_PET_LIP_SYNC_WINDOW_MS : 0
    this.elapsedMs = 0
    this.lastTimestamp = null
    this.currentTransform = { ...IDENTITY_TRANSFORM }
    this.lastNotifiedTopRow = null
    this.lastNotifiedMaxBottomPx = null
    this.stateMachine = new SpeciesStateMachine(initialState.pixelStyle, this.stateMachineOptions)
    if (this.companionSignalListener) {
      this.stateMachine.setCompanionSignalListener(this.companionSignalListener)
    }
    if (initialState.powerPaused) {
      this.stateMachine.setPowerPaused(true)
    }
    if (initialState.desktopPerchSurface !== undefined) {
      this.stateMachine.setDesktopPerchSurface(initialState.desktopPerchSurface)
    }
    if (initialState.desktopWorkRhythm !== undefined) {
      this.stateMachine.setDesktopWorkRhythm(initialState.desktopWorkRhythm, { suppressCue: true })
    }

    const canvas = document.createElement('canvas')
    canvas.className = 'pixel-pet-canvas'
    canvas.style.display = 'block'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.imageRendering = 'pixelated'
    host.replaceChildren(canvas)

    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    if (this.ctx) {
      const scratch = document.createElement('canvas')
      scratch.width = PIXEL_PET_GRID_SIZE
      scratch.height = PIXEL_PET_GRID_SIZE
      this.dangerTintScratchCanvas = scratch
    } else {
      this.dangerTintScratchCanvas = null
    }
    this.mounted = true

    this.preloadAssets(initialState.pixelStyle)
    this.measureAndResize()

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.measureAndResize()
      })
      this.resizeObserver.observe(host)
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange)
    }

    this.renderCurrentFrame(0)
    if (!initialState.powerPaused) {
      this.scheduleNextFrame()
    }
  }

  updateState(nextState: PetRenderState): void {
    const prev = this.state
    this.state = { ...nextState }

    if (!prev || prev.pixelStyle !== nextState.pixelStyle) {
      this.currentPlan = null
      this.currentMaskEntry = null
      this.currentTransform = { ...IDENTITY_TRANSFORM }
      this.lastNotifiedTopRow = null
      this.lastNotifiedMaxBottomPx = null
      this.preloadAssets(nextState.pixelStyle)
      // Instantiate a completely fresh species FSM when pixelStyle changes
      this.stateMachine = new SpeciesStateMachine(nextState.pixelStyle, this.stateMachineOptions)
      if (this.companionSignalListener) {
        this.stateMachine.setCompanionSignalListener(this.companionSignalListener)
      }
      if (nextState.powerPaused) {
        this.stateMachine.setPowerPaused(true)
      }
      if (nextState.desktopPerchSurface !== undefined) {
        this.stateMachine.setDesktopPerchSurface(nextState.desktopPerchSurface)
      }
      if (nextState.desktopWorkRhythm !== undefined) {
        this.stateMachine.setDesktopWorkRhythm(nextState.desktopWorkRhythm, { suppressCue: true })
      }
    } else {
      // Same-style character change resets session affinity/annoyance without destroying layout
      const characterChanged =
        nextState.characterKey !== undefined &&
        prev.characterKey !== undefined &&
        prev.characterKey !== nextState.characterKey
      if (characterChanged) {
        this.stateMachine.resetSession('character-changed')
        if (nextState.powerPaused) {
          this.stateMachine.setPowerPaused(true)
          this.stopRenderLoop()
        }
        if (nextState.desktopPerchSurface !== undefined) {
          this.stateMachine.setDesktopPerchSurface(nextState.desktopPerchSurface)
        }
        if (nextState.desktopWorkRhythm !== undefined) {
          this.stateMachine.setDesktopWorkRhythm(nextState.desktopWorkRhythm, { suppressCue: true })
        }
      } else {
        if (
          nextState.desktopPerchSurface !== undefined &&
          nextState.desktopPerchSurface !== prev.desktopPerchSurface
        ) {
          this.stateMachine.setDesktopPerchSurface(nextState.desktopPerchSurface)
        }
        if (
          nextState.desktopWorkRhythm !== undefined &&
          nextState.desktopWorkRhythm !== prev.desktopWorkRhythm
        ) {
          this.stateMachine.setDesktopWorkRhythm(nextState.desktopWorkRhythm)
        }

        if (
          nextState.powerPaused !== undefined &&
          Boolean(prev.powerPaused) !== Boolean(nextState.powerPaused)
        ) {
          this.stateMachine.setPowerPaused(Boolean(nextState.powerPaused))
          if (nextState.powerPaused) {
            this.stopRenderLoop()
          }
        }
      }

      if (!characterChanged && !this.stateMachine.isPowerPaused()) {
        const reactionChanged = (nextState.reactionSequence ?? 0) !== (prev.reactionSequence ?? 0)
        const emotionSyncChanged =
          (nextState.emotionSyncSequence ?? 0) !== (prev.emotionSyncSequence ?? 0)
        const reactionEnded =
          Boolean(prev.microAction && prev.microAction !== 'none') &&
          (!nextState.microAction || nextState.microAction === 'none')

        if (reactionChanged) {
          // Explicit pet_reaction arbitration: companion emotion updates must NEVER trigger startled_wake
          this.stateMachine.handlePetReaction(
            nextState.microAction ?? 'none',
            nextState.emotion,
            nextState.reactionSequence ?? 0
          )
          if (prev.activity !== nextState.activity && nextState.activity !== 'idle') {
            this.stateMachine.notifyInteraction()
          }
          if (
            nextState.activity === 'idle' &&
            nextState.emotion === 'happy' &&
            emotionSyncChanged
          ) {
            this.stateMachine.notifyEmotionSync(nextState.emotion)
          }
        } else if (reactionEnded) {
          this.stateMachine.clearPetReaction()
          if (
            (prev.activity !== nextState.activity && nextState.activity !== 'idle') ||
            prev.emotion !== nextState.emotion
          ) {
            this.stateMachine.notifyInteraction()
          }
        } else if (
          prev.activity !== nextState.activity ||
          prev.emotion !== nextState.emotion ||
          emotionSyncChanged
        ) {
          if (prev.activity !== nextState.activity || prev.emotion !== nextState.emotion) {
            this.stateMachine.notifyInteraction()
          }
          if (
            nextState.activity === 'idle' &&
            nextState.emotion === 'happy' &&
            (emotionSyncChanged || prev.emotion !== 'happy' || prev.activity === 'talking')
          ) {
            this.stateMachine.notifyEmotionSync(nextState.emotion)
          }
        }
      }
    }

    const lipSync = advanceLipSyncWindow(
      this.lastTalkingSequence,
      nextState.talkingSequence,
      this.lipSyncRemainingMs,
      0,
      nextState.activity
    )
    this.lastTalkingSequence = lipSync.sequence
    this.lipSyncRemainingMs = lipSync.remainingMs

    if (prev && prev.variant !== nextState.variant) {
      this.measureAndResize()
    }

    if (this.mounted) {
      this.renderCurrentFrame(0)
      if (!this.stateMachine.isPowerPaused()) {
        this.wakeRenderLoop()
        this.scheduleNextFrame()
      }
    }
  }

  resize(width: number, height: number, dpr: number): void {
    const safeW = Math.max(1, Math.round(width))
    const safeH = Math.max(1, Math.round(height))
    const safeDpr = Math.max(1, Number.isFinite(dpr) ? dpr : 1)
    this.dpr = safeDpr
    this.layout = computePixelPetLayout(safeW, safeH, this.state?.variant ?? 'pet')
    this.lastNotifiedTopRow = null

    if (this.canvas) {
      const targetW = Math.max(1, Math.round(safeW * safeDpr))
      const targetH = Math.max(1, Math.round(safeH * safeDpr))
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW
        this.canvas.height = targetH
      }
    }

    if (this.mounted) {
      this.renderCurrentFrame(0)
      if (!this.stateMachine.isPowerPaused()) {
        this.wakeRenderLoop()
      }
    }
  }

  hitTest(clientX: number, clientY: number): boolean {
    if (!this.state || !this.currentPlan) return false
    const manifest = getPixelPetManifest(this.state.pixelStyle)
    const maskEntry =
      this.currentMaskEntry ??
      resolveHitMaskForFrame(
        manifest,
        this.currentPlan.bodyFrame,
        getLoadedPixelImage(manifest.spriteSheetUrl)
      )

    const vfxRects: PixelRect[] = []
    if (this.currentPlan.primaryVfx) {
      const pos = resolveAdaptiveVfxPosition(manifest, this.currentPlan, 'primary', {
        offsetX: this.currentTransform.offsetX,
        offsetY: this.currentTransform.offsetY,
        scaleX: this.currentTransform.scaleX,
        scaleY: this.currentTransform.scaleY
      })
      vfxRects.push({
        left: pos.x,
        top: pos.y,
        right: pos.x + PIXEL_VFX_CELL_SIZE - 1,
        bottom: pos.y + PIXEL_VFX_CELL_SIZE - 1
      })
    }
    if (this.currentPlan.secondaryVfx) {
      const pos = resolveAdaptiveVfxPosition(manifest, this.currentPlan, 'secondary', {
        offsetX: this.currentTransform.offsetX,
        offsetY: this.currentTransform.offsetY,
        scaleX: this.currentTransform.scaleX,
        scaleY: this.currentTransform.scaleY
      })
      vfxRects.push({
        left: pos.x,
        top: pos.y,
        right: pos.x + PIXEL_VFX_CELL_SIZE - 1,
        bottom: pos.y + PIXEL_VFX_CELL_SIZE - 1
      })
    }

    return hitTestPixelPet(
      clientX,
      clientY,
      this.layout,
      maskEntry.dilatedMask,
      vfxRects,
      this.currentTransform
    )
  }

  /**
   * Resolves which anatomical sub-zone (crown_ear, head_cheek, belly, tail_rear) was hit at
   * viewport coordinates (clientX, clientY) using exact inverse-transformed sprite coordinates.
   * Returns null when the click only hit a floating VFX badge outside the dilated body mask.
   */
  resolveHitZone(clientX: number, clientY: number): PetBodyHitZone | null {
    if (!this.state || !this.currentPlan) return null
    const style = this.state.pixelStyle
    const manifest = getPixelPetManifest(style)
    const frame = this.currentPlan.bodyFrame
    const maskEntry =
      this.currentMaskEntry ??
      resolveHitMaskForFrame(manifest, frame, getLoadedPixelImage(manifest.spriteSheetUrl))
    const { gridX, gridY } = mapClientPointToSpriteGrid(
      clientX,
      clientY,
      this.layout,
      this.currentTransform
    )
    if (
      gridX < 0 ||
      gridX >= PIXEL_PET_GRID_SIZE ||
      gridY < 0 ||
      gridY >= PIXEL_PET_GRID_SIZE ||
      maskEntry.dilatedMask[gridY * PIXEL_PET_GRID_SIZE + gridX] !== 1
    ) {
      return null
    }
    return resolveSpeciesHitZone(style, gridX, gridY, {
      bodyFrame: frame,
      xShift: resolveFaceXShift(style, frame),
      yShift: resolveFaceYShift(style, frame)
    })
  }

  getInteractiveBounds(): PetInteractiveBounds {
    const style = this.state?.pixelStyle ?? 'cat'
    const manifest = getPixelPetManifest(style)
    const frame = this.currentPlan?.bodyFrame ?? 'normal_0'
    return computePixelInteractiveBounds(
      this.layout,
      manifest.silhouetteByFrame[frame],
      resolveFaceYShift(style, frame),
      this.currentTransform,
      resolveFaceXShift(style, frame)
    )
  }

  getBubbleAnchor(): PetBubbleAnchor {
    const { transformedTopRow, extraClearancePx } = this.resolveDynamicBubbleClearance()
    return computePixelPetBubbleAnchor(this.layout, transformedTopRow, extraClearancePx)
  }

  handleInteraction(event: PetInteractionEvent): PetInteractionOutcome | null {
    if (!this.state) return null
    const outcome = this.stateMachine.handleInteraction(event)
    if (this.mounted) {
      if (event.type !== 'pointer-look' && event.type !== 'drag-move') {
        this.renderCurrentFrame(0)
      }
      if (!this.stateMachine.isPowerPaused()) {
        this.wakeRenderLoop()
      }
    }
    return outcome
  }

  unmount(): void {
    this.mounted = false
    this.stopRenderLoop()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange)
    }
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.canvas?.remove()
    this.canvas = null
    this.ctx = null
    this.dangerTintScratchCanvas = null
    this.host = null
    this.lastTimestamp = null
    this.lastNotifiedTopRow = null
  }

  /** Synchronous single-step hook for deterministic integration tests */
  stepForTesting(dtMs: number, hour?: number): PixelPetFramePlan | null {
    if (!this.state) return null
    const clampedDt = Math.max(0, dtMs)
    this.elapsedMs += clampedDt
    const lipSync = advanceLipSyncWindow(
      this.lastTalkingSequence,
      this.state.talkingSequence,
      this.lipSyncRemainingMs,
      clampedDt,
      this.state.activity
    )
    this.lastTalkingSequence = lipSync.sequence
    this.lipSyncRemainingMs = lipSync.remainingMs
    this.renderCurrentFrame(clampedDt, hour)
    return this.currentPlan
  }

  private resolveDynamicBubbleClearance(): {
    transformedTopRow: number
    extraClearancePx: number
  } {
    const style = this.state?.pixelStyle ?? 'cat'
    const manifest = getPixelPetManifest(style)
    const frame = this.currentPlan?.bodyFrame ?? 'normal_0'
    let baseTopRow = this.currentMaskEntry?.topNonEmptyRow ?? manifest.silhouetteByFrame[frame].top
    let extraClearancePx = 0

    // OPT-SLIME-E2: reserve dynamic upward clearance during slime crown pop / slip-recover
    if (style === 'slime') {
      const anatomy = this.currentPlan?.anatomyState ?? ''
      const idleState = this.stateMachine.getState()
      if (anatomy.includes('crown-pop') || idleState === 'slime_crown_slip_recover') {
        baseTopRow = Math.max(0, baseTopRow - 2)
        extraClearancePx = 6
      } else if (anatomy.includes('crown-bob')) {
        baseTopRow = Math.max(0, baseTopRow - 1)
      }
    }

    return {
      transformedTopRow: computeTransformedTopRow(baseTopRow, this.currentTransform),
      extraClearancePx
    }
  }

  private maybeNotifyBubbleAnchor(force = false): void {
    if (!this.bubbleAnchorListener) return
    const { transformedTopRow, extraClearancePx } = this.resolveDynamicBubbleClearance()
    const anchor = computePixelPetBubbleAnchor(this.layout, transformedTopRow, extraClearancePx)
    if (
      force ||
      this.lastNotifiedTopRow === null ||
      this.lastNotifiedMaxBottomPx === null ||
      Math.abs(transformedTopRow - this.lastNotifiedTopRow) > 1 ||
      Math.abs(anchor.maxBubbleBottomPx - this.lastNotifiedMaxBottomPx) >= 2
    ) {
      this.lastNotifiedTopRow = transformedTopRow
      this.lastNotifiedMaxBottomPx = anchor.maxBubbleBottomPx
      this.bubbleAnchorListener(anchor)
    }
  }

  private preloadAssets(style: PixelPetStyle): void {
    const manifest = getPixelPetManifest(style)
    ensureImageLoaded(manifest.spriteSheetUrl, () => {
      if (this.mounted) this.renderCurrentFrame(0)
    })
    ensureImageLoaded(PIXEL_VFX_SHEET_URL, () => {
      if (this.mounted) this.renderCurrentFrame(0)
    })
  }

  private measureAndResize(): void {
    if (!this.host) return
    const width = this.host.clientWidth || (this.state?.variant === 'preview' ? 420 : 360)
    const height = this.host.clientHeight || (this.state?.variant === 'preview' ? 420 : 520)
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    this.resize(width, height, dpr)
  }

  private readonly handleVisibilityChange = (): void => {
    if (!this.mounted) return
    if (isDocumentHidden()) {
      this.stateMachine.onVisibilityHidden()
      this.stopRenderLoop()
      return
    }
    this.stateMachine.onVisibilityRestored()
    this.lastTimestamp = null
    this.renderCurrentFrame(0)
    if (!this.stateMachine.isPowerPaused()) {
      this.scheduleNextFrame()
    }
  }

  private stopRenderLoop(): void {
    if (this.idleWakeTimer !== null) {
      clearTimeout(this.idleWakeTimer)
      this.idleWakeTimer = null
    }
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId)
    }
    this.rafId = null
    this.lastTimestamp = null
  }

  private wakeRenderLoop(): void {
    if (this.idleWakeTimer !== null) {
      clearTimeout(this.idleWakeTimer)
      this.idleWakeTimer = null
      this.scheduleNextFrame()
    }
  }

  private scheduleNextFrame(): void {
    if (
      !this.mounted ||
      this.rafId !== null ||
      this.idleWakeTimer !== null ||
      this.stateMachine.isPowerPaused() ||
      isDocumentHidden() ||
      typeof requestAnimationFrame === 'undefined'
    ) {
      return
    }
    this.rafId = requestAnimationFrame((timestamp) => {
      this.rafId = null
      if (!this.mounted || !this.state || this.stateMachine.isPowerPaused() || isDocumentHidden()) {
        this.lastTimestamp = null
        return
      }
      const rawDt = this.lastTimestamp === null ? 16 : timestamp - this.lastTimestamp
      const targetIntervalMs = resolvePixelPetFrameIntervalMs({
        activity: this.state.activity,
        idleState: this.stateMachine.getState(),
        particleCount: this.stateMachine.getParticles().length,
        hasActiveReaction: this.stateMachine.hasActiveReaction()
      })
      if (this.lastTimestamp !== null && rawDt < targetIntervalMs) {
        const remainingMs = targetIntervalMs - rawDt
        if (targetIntervalMs >= 40 && remainingMs > 8) {
          this.idleWakeTimer = setTimeout(
            () => {
              this.idleWakeTimer = null
              this.scheduleNextFrame()
            },
            Math.max(4, Math.floor(remainingMs - 4))
          )
        } else {
          this.scheduleNextFrame()
        }
        return
      }
      this.lastTimestamp = timestamp
      const dt = Math.min(MAX_FRAME_DT_MS, Math.max(0, rawDt))
      this.elapsedMs += dt

      const lipSync = advanceLipSyncWindow(
        this.lastTalkingSequence,
        this.state.talkingSequence,
        this.lipSyncRemainingMs,
        dt,
        this.state.activity
      )
      this.lastTalkingSequence = lipSync.sequence
      this.lipSyncRemainingMs = lipSync.remainingMs

      this.renderCurrentFrame(dt)
      const nextTargetMs = resolvePixelPetFrameIntervalMs({
        activity: this.state.activity,
        idleState: this.stateMachine.getState(),
        particleCount: this.stateMachine.getParticles().length,
        hasActiveReaction: this.stateMachine.hasActiveReaction()
      })
      if (nextTargetMs >= 40) {
        this.idleWakeTimer = setTimeout(
          () => {
            this.idleWakeTimer = null
            this.scheduleNextFrame()
          },
          Math.max(4, nextTargetMs - 4)
        )
      } else {
        this.scheduleNextFrame()
      }
    })
  }

  private renderCurrentFrame(dtMs = 0, hour?: number): void {
    if (!this.state) return

    const profile = this.stateMachine.getProfile()
    const manifest = profile.manifest

    const idleOverlay = this.stateMachine.tick({
      dtMs,
      emotion: this.state.emotion,
      activity: this.state.activity,
      hour,
      microAction: this.state.microAction,
      reactionSequence: this.state.reactionSequence,
      preserveCatSulking: this.state.preserveCatSulking
    })

    const effectiveMicroAction = this.stateMachine.isMicroActionActive()
      ? this.state.microAction
      : null
    const basePlan = profile.expressions.resolveFacePlan(
      {
        style: this.state.pixelStyle,
        emotion: this.state.emotion,
        activity: this.state.activity,
        elapsedMs: this.elapsedMs,
        lipSyncRemainingMs: this.lipSyncRemainingMs,
        microAction: effectiveMicroAction,
        continuousLipSync: this.state.variant === 'preview'
      },
      { overlay: idleOverlay }
    )

    const plan = applyIdleOverlayToPlan(basePlan, idleOverlay)
    this.currentPlan = plan

    const rawSx = idleOverlay.scaleX * (plan.bodyScaleX ?? 1)
    const rawSy = idleOverlay.scaleY * (plan.bodyScaleY ?? 1)
    const clampedTransform = clampPixelPetTransform(manifest, plan, rawSx, rawSy)
    this.currentTransform = resolveQuantizedRenderTransform(
      clampedTransform,
      this.layout.zoom,
      resolveUnitOffsetBounds(manifest, plan)
    )

    const spriteSheet = getLoadedPixelImage(manifest.spriteSheetUrl)
    const vfxSheet = getLoadedPixelImage(PIXEL_VFX_SHEET_URL)
    this.currentMaskEntry = resolveHitMaskForFrame(manifest, plan.bodyFrame, spriteSheet)
    this.maybeNotifyBubbleAnchor(false)

    if (!this.canvas || !this.ctx) return

    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)

    renderPixelPetToContext(this.ctx, {
      manifest,
      plan,
      destX: this.layout.spriteLeftCss,
      destY: this.layout.spriteTopCss,
      scale: this.layout.zoom,
      spriteSheet,
      vfxSheet,
      scaleX: idleOverlay.scaleX,
      scaleY: idleOverlay.scaleY,
      pupilOffsetX: idleOverlay.pupilOffsetX,
      pupilOffsetY: idleOverlay.pupilOffsetY,
      particles: this.stateMachine.getParticles(),
      scratchCanvas: this.dangerTintScratchCanvas
    })
  }
}

export function applyIdleOverlayToPlan(
  basePlan: PixelPetFramePlan,
  overlay: SpeciesBehaviorOverlay
): PixelPetFramePlan {
  const isPhysicalOverlay = isPhysicalIdleState(overlay.state)
  const isCatSulkingOverlay =
    basePlan.style === 'cat' &&
    (overlay.state === 'cat_ignore_turnaway' || overlay.state === 'poke_hiss')
  if (basePlan.activity !== 'idle' && !isPhysicalOverlay && !isCatSulkingOverlay) {
    return basePlan
  }

  const isBaseState = isBaseIdleState(overlay.state)
  const anatomyOverride = overlay.anatomyStateOverride ?? null
  const overrideBaseOffset =
    overlay.overrideBaseOffset === true ||
    isPhysicalOverlay ||
    isDirectInteractionState(overlay.state) ||
    isSleepState(overlay.state)
  const suppressReactionVfx = overlay.suppressReactionVfx === true

  const hasDynamicIdle =
    !isBaseState ||
    overlay.bodyFrameOverride !== null ||
    overlay.eyeStyleOverride !== null ||
    overlay.browStyleOverride !== null ||
    overlay.mouthStyleOverride !== null ||
    overlay.showCheeksOverride !== null ||
    overlay.extraOffsetX !== 0 ||
    overlay.extraOffsetY !== 0 ||
    overlay.suppressAmbientVfx ||
    anatomyOverride !== null ||
    overrideBaseOffset
  if (!hasDynamicIdle) {
    return basePlan
  }

  const nextBodyOffsetX = overrideBaseOffset
    ? overlay.extraOffsetX
    : basePlan.bodyOffsetX + overlay.extraOffsetX
  const nextBodyOffsetY = overrideBaseOffset
    ? overlay.extraOffsetY
    : isBaseState && basePlan.emotion === 'calm' && !basePlan.primaryVfxIsReaction
      ? overlay.extraOffsetY
      : basePlan.bodyOffsetY + overlay.extraOffsetY
  const heightShrink = nextBodyOffsetY < 0 ? Math.max(0.45, 1 + nextBodyOffsetY * 0.025) : 1

  const nextBodyFrame = overlay.bodyFrameOverride ?? basePlan.bodyFrame
  const nextEyeStyle = overlay.eyeStyleOverride ?? basePlan.eyeStyle
  const nextMouthStyle = overlay.mouthStyleOverride ?? basePlan.mouthStyle
  const nextAnatomyState =
    anatomyOverride ??
    resolveSpeciesAnatomyState({
      style: basePlan.style,
      emotion: basePlan.emotion,
      activity: basePlan.activity,
      bodyFrame: nextBodyFrame,
      eyeStyle: nextEyeStyle,
      mouthStyle: nextMouthStyle,
      overlayState: overlay.state
    })

  // Isolate regular ambient emotion VFX suppression from active pet_reaction microAction VFX
  const nextPrimaryVfx = overlay.suppressAmbientVfx
    ? basePlan.primaryVfxIsReaction && !suppressReactionVfx
      ? basePlan.primaryVfx
      : null
    : basePlan.primaryVfx

  const merged: Omit<PixelPetFramePlan, 'visualSignature'> = {
    style: basePlan.style,
    emotion: basePlan.emotion,
    activity: basePlan.activity,
    bodyFrame: nextBodyFrame,
    bodyOffsetX: nextBodyOffsetX,
    bodyOffsetY: nextBodyOffsetY,
    ...(basePlan.bodyScaleX !== undefined ? { bodyScaleX: basePlan.bodyScaleX } : {}),
    ...(basePlan.bodyScaleY !== undefined ? { bodyScaleY: basePlan.bodyScaleY } : {}),
    shadowScaleX: basePlan.shadowScaleX * heightShrink,
    eyeStyle: nextEyeStyle,
    browStyle: overlay.browStyleOverride ?? basePlan.browStyle,
    mouthStyle: nextMouthStyle,
    showCheeks: overlay.showCheeksOverride ?? basePlan.showCheeks,
    dangerTint: basePlan.dangerTint,
    primaryVfx: nextPrimaryVfx,
    ...(nextPrimaryVfx !== null && basePlan.primaryVfxIsReaction
      ? { primaryVfxIsReaction: true }
      : {}),
    secondaryVfx: basePlan.secondaryVfx,
    vfxBobY: basePlan.vfxBobY,
    anatomyState: nextAnatomyState
  }

  return {
    ...merged,
    visualSignature: computeVisualSignature(merged)
  }
}
