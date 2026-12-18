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
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractiveBounds,
  PetRenderState,
  PetRendererAdapter
} from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import { IdleBehaviorDirector, type IdleBehaviorOverlay } from './idleBehaviorDirector'
import {
  PIXEL_PET_LIP_SYNC_WINDOW_MS,
  advanceLipSyncWindow,
  computeVisualSignature,
  resolvePixelPetFramePlan,
  resolveSpeciesAnatomyState,
  type PixelPetFramePlan
} from './pixelPetAnimation'
import {
  ensureImageLoaded,
  getLoadedPixelImage,
  renderPixelPetToContext,
  resolveFaceYShift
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
  dilatePixelMask,
  hitTestPixelPet,
  type PixelPetLayout
} from './pixelPetHitMask'

const MAX_FRAME_DT_MS = 100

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

export class PixelPetRendererAdapter implements PetRendererAdapter {
  private host: HTMLElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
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
  private readonly idleDirector = new IdleBehaviorDirector()
  private mounted = false

  mount(host: HTMLElement, initialState: PetRenderState): void {
    this.unmount()

    this.host = host
    this.state = { ...initialState }
    this.lastTalkingSequence = initialState.talkingSequence
    this.lipSyncRemainingMs = initialState.activity === 'talking' ? PIXEL_PET_LIP_SYNC_WINDOW_MS : 0
    this.elapsedMs = 0
    this.lastTimestamp = null
    this.idleDirector.reset()

    const canvas = document.createElement('canvas')
    canvas.className = 'pixel-pet-canvas'
    canvas.style.display = 'block'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.imageRendering = 'pixelated'
    host.replaceChildren(canvas)

    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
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

    this.renderCurrentFrame()
    this.scheduleNextFrame()
  }

  updateState(nextState: PetRenderState): void {
    const prev = this.state
    this.state = { ...nextState }

    if (!prev || prev.pixelStyle !== nextState.pixelStyle) {
      this.currentPlan = null
      this.currentMaskEntry = null
      this.preloadAssets(nextState.pixelStyle)
      this.idleDirector.reset()
    } else if (
      prev.activity !== nextState.activity ||
      prev.emotion !== nextState.emotion ||
      (nextState.reactionSequence ?? 0) !== (prev.reactionSequence ?? 0)
    ) {
      this.idleDirector.notifyInteraction()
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
      this.renderCurrentFrame()
      this.wakeRenderLoop()
    }
  }

  resize(width: number, height: number, dpr: number): void {
    const safeW = Math.max(1, Math.round(width))
    const safeH = Math.max(1, Math.round(height))
    const safeDpr = Math.max(1, Number.isFinite(dpr) ? dpr : 1)
    this.dpr = safeDpr
    this.layout = computePixelPetLayout(safeW, safeH, this.state?.variant ?? 'pet')

    if (this.canvas) {
      const targetW = Math.max(1, Math.round(safeW * safeDpr))
      const targetH = Math.max(1, Math.round(safeH * safeDpr))
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW
        this.canvas.height = targetH
      }
    }

    if (this.mounted) {
      this.renderCurrentFrame()
      this.wakeRenderLoop()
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
      vfxRects.push({
        left: manifest.faceAnchor.vfxPrimaryX,
        top: manifest.faceAnchor.vfxPrimaryY + this.currentPlan.vfxBobY,
        right: manifest.faceAnchor.vfxPrimaryX + PIXEL_VFX_CELL_SIZE - 1,
        bottom: manifest.faceAnchor.vfxPrimaryY + this.currentPlan.vfxBobY + PIXEL_VFX_CELL_SIZE - 1
      })
    }
    if (this.currentPlan.secondaryVfx) {
      vfxRects.push({
        left: manifest.faceAnchor.vfxSecondaryX,
        top: manifest.faceAnchor.vfxSecondaryY - this.currentPlan.vfxBobY,
        right: manifest.faceAnchor.vfxSecondaryX + PIXEL_VFX_CELL_SIZE - 1,
        bottom:
          manifest.faceAnchor.vfxSecondaryY - this.currentPlan.vfxBobY + PIXEL_VFX_CELL_SIZE - 1
      })
    }

    return hitTestPixelPet(clientX, clientY, this.layout, maskEntry.dilatedMask, vfxRects)
  }

  getInteractiveBounds(): PetInteractiveBounds {
    const style = this.state?.pixelStyle ?? 'cat'
    const manifest = getPixelPetManifest(style)
    const frame = this.currentPlan?.bodyFrame ?? 'normal_0'
    return computePixelInteractiveBounds(
      this.layout,
      manifest.silhouetteByFrame[frame],
      resolveFaceYShift(style, frame)
    )
  }

  getBubbleAnchor(): PetBubbleAnchor {
    const style = this.state?.pixelStyle ?? 'cat'
    const manifest = getPixelPetManifest(style)
    const frame = this.currentPlan?.bodyFrame ?? 'normal_0'
    const topRow = this.currentMaskEntry?.topNonEmptyRow ?? manifest.silhouetteByFrame[frame].top
    return computePixelPetBubbleAnchor(this.layout, topRow)
  }

  handleInteraction(event: PetInteractionEvent): void {
    if (!this.state) return
    this.idleDirector.handleInteraction(event, this.state.pixelStyle)
    if (this.mounted) {
      if (event.type !== 'pointer-look' && event.type !== 'drag-move') {
        this.renderCurrentFrame(0)
      }
      this.wakeRenderLoop()
    }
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
    this.host = null
    this.lastTimestamp = null
  }

  private preloadAssets(style: PixelPetStyle): void {
    const manifest = getPixelPetManifest(style)
    ensureImageLoaded(manifest.spriteSheetUrl, () => {
      if (this.mounted) this.renderCurrentFrame()
    })
    ensureImageLoaded(PIXEL_VFX_SHEET_URL, () => {
      if (this.mounted) this.renderCurrentFrame()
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
      this.stopRenderLoop()
      return
    }
    this.lastTimestamp = null
    this.renderCurrentFrame(0)
    this.scheduleNextFrame()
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
      isDocumentHidden() ||
      typeof requestAnimationFrame === 'undefined'
    ) {
      return
    }
    this.rafId = requestAnimationFrame((timestamp) => {
      this.rafId = null
      if (!this.mounted || !this.state || isDocumentHidden()) {
        this.lastTimestamp = null
        return
      }
      const rawDt = this.lastTimestamp === null ? 16 : timestamp - this.lastTimestamp
      const targetIntervalMs = resolvePixelPetFrameIntervalMs({
        activity: this.state.activity,
        idleState: this.idleDirector.getState(),
        particleCount: this.idleDirector.getParticles().length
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
        idleState: this.idleDirector.getState(),
        particleCount: this.idleDirector.getParticles().length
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

  private renderCurrentFrame(dtMs = 0): void {
    if (!this.state) return

    const manifest = getPixelPetManifest(this.state.pixelStyle)
    const basePlan = resolvePixelPetFramePlan({
      style: this.state.pixelStyle,
      emotion: this.state.emotion,
      activity: this.state.activity,
      elapsedMs: this.elapsedMs,
      lipSyncRemainingMs: this.lipSyncRemainingMs,
      microAction: this.state.microAction
    })

    const idleOverlay = this.idleDirector.tick({
      dtMs,
      style: this.state.pixelStyle,
      emotion: this.state.emotion,
      activity: this.state.activity
    })

    const plan = applyIdleOverlayToPlan(basePlan, idleOverlay)
    this.currentPlan = plan

    const spriteSheet = getLoadedPixelImage(manifest.spriteSheetUrl)
    const vfxSheet = getLoadedPixelImage(PIXEL_VFX_SHEET_URL)
    this.currentMaskEntry = resolveHitMaskForFrame(manifest, plan.bodyFrame, spriteSheet)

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
      particles: this.idleDirector.getParticles()
    })
  }
}

export function applyIdleOverlayToPlan(
  basePlan: PixelPetFramePlan,
  overlay: IdleBehaviorOverlay
): PixelPetFramePlan {
  const isPhysicalOverlay =
    overlay.state === 'drag_dangle' ||
    overlay.state === 'physics_fall' ||
    overlay.state === 'physics_bounce' ||
    overlay.state === 'physics_land'
  if (basePlan.activity !== 'idle' && !isPhysicalOverlay) {
    return basePlan
  }
  const hasDynamicIdle =
    overlay.state !== 'base' ||
    overlay.bodyFrameOverride !== null ||
    overlay.eyeStyleOverride !== null ||
    overlay.browStyleOverride !== null ||
    overlay.mouthStyleOverride !== null ||
    overlay.showCheeksOverride !== null ||
    overlay.extraOffsetX !== 0 ||
    overlay.extraOffsetY !== 0 ||
    overlay.suppressAmbientVfx
  if (!hasDynamicIdle) {
    return basePlan
  }

  const nextBodyOffsetY =
    overlay.state === 'base' && basePlan.emotion === 'calm'
      ? overlay.extraOffsetY
      : basePlan.bodyOffsetY + overlay.extraOffsetY
  const heightShrink = nextBodyOffsetY < 0 ? Math.max(0.45, 1 + nextBodyOffsetY * 0.025) : 1

  const nextBodyFrame = overlay.bodyFrameOverride ?? basePlan.bodyFrame
  const nextEyeStyle = overlay.eyeStyleOverride ?? basePlan.eyeStyle
  const nextMouthStyle = overlay.mouthStyleOverride ?? basePlan.mouthStyle
  const nextAnatomyState = resolveSpeciesAnatomyState({
    style: basePlan.style,
    emotion: basePlan.emotion,
    activity: basePlan.activity,
    bodyFrame: nextBodyFrame,
    eyeStyle: nextEyeStyle,
    mouthStyle: nextMouthStyle,
    overlayState: overlay.state
  })

  const merged: Omit<PixelPetFramePlan, 'visualSignature'> = {
    style: basePlan.style,
    emotion: basePlan.emotion,
    activity: basePlan.activity,
    bodyFrame: nextBodyFrame,
    bodyOffsetX: basePlan.bodyOffsetX + overlay.extraOffsetX,
    bodyOffsetY: nextBodyOffsetY,
    ...(basePlan.bodyScaleX !== undefined ? { bodyScaleX: basePlan.bodyScaleX } : {}),
    ...(basePlan.bodyScaleY !== undefined ? { bodyScaleY: basePlan.bodyScaleY } : {}),
    shadowScaleX: basePlan.shadowScaleX * heightShrink,
    eyeStyle: nextEyeStyle,
    browStyle: overlay.browStyleOverride ?? basePlan.browStyle,
    mouthStyle: nextMouthStyle,
    showCheeks: overlay.showCheeksOverride ?? basePlan.showCheeks,
    dangerTint: basePlan.dangerTint,
    primaryVfx: overlay.suppressAmbientVfx ? null : basePlan.primaryVfx,
    secondaryVfx: basePlan.secondaryVfx,
    vfxBobY: basePlan.vfxBobY,
    anatomyState: nextAnatomyState
  }

  return {
    ...merged,
    visualSignature: computeVisualSignature(merged)
  }
}
