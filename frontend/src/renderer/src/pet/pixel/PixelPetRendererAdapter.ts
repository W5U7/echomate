import {
  PIXEL_PET_GRID_SIZE,
  PIXEL_VFX_CELL_SIZE,
  PIXEL_VFX_INDEX_BY_KEY,
  PIXEL_VFX_SHEET_URL,
  getPixelPetManifest,
  type PixelPetBodyFrameKey,
  type PixelPetStyleManifest,
  type PixelRect,
  type PixelVfxCellKey
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type {
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractiveBounds,
  PetRenderState,
  PetRendererAdapter,
  PetRendererCapabilities,
  PetRendererStatus
} from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import { IdleBehaviorDirector, type IdleBehaviorOverlay } from './idleBehaviorDirector'
import {
  PIXEL_PET_LIP_SYNC_WINDOW_MS,
  advanceLipSyncWindow,
  resolvePixelPetFramePlan,
  type PixelBrowStyle,
  type PixelEyeStyle,
  type PixelMouthStyle,
  type PixelPetFramePlan
} from './pixelPetAnimation'
import { renderPixelParticles, type PixelParticle } from './pixelPetParticles'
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
const PIXEL_RENDERER_CAPABILITIES: Readonly<PetRendererCapabilities> = Object.freeze({
  supportsPixelHitMask: true,
  supportsLipSync: true,
  supportsCustomExpressions: false,
  supportsMotions: false
})

interface CachedMaskEntry {
  dilatedMask: Uint8Array
  topNonEmptyRow: number
}

const loadedImageCache = new Map<string, HTMLImageElement>()
const pendingImageLoads = new Map<string, Set<() => void>>()
const extractedMaskCache = new Map<string, CachedMaskEntry>()

function ensureImageLoaded(url: string, onLoaded?: () => void): HTMLImageElement | null {
  const existing = loadedImageCache.get(url)
  if (existing) return existing
  if (typeof Image === 'undefined') return null

  const existingListeners = pendingImageLoads.get(url)
  if (existingListeners) {
    if (onLoaded) existingListeners.add(onLoaded)
    return null
  }

  const listeners = new Set<() => void>()
  if (onLoaded) listeners.add(onLoaded)
  pendingImageLoads.set(url, listeners)

  const image = new Image()
  image.decoding = 'async'
  image.onload = () => {
    const callbacks = pendingImageLoads.get(url)
    pendingImageLoads.delete(url)
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      loadedImageCache.set(url, image)
      callbacks?.forEach((cb) => cb())
    }
  }
  image.onerror = () => {
    pendingImageLoads.delete(url)
  }
  image.src = url
  return null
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
      const offscreen = document.createElement('canvas')
      offscreen.width = PIXEL_PET_GRID_SIZE
      offscreen.height = PIXEL_PET_GRID_SIZE
      const offCtx = offscreen.getContext('2d')
      if (offCtx) {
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

export interface PixelPetRenderOptions {
  manifest: PixelPetStyleManifest
  plan: PixelPetFramePlan
  destX: number
  destY: number
  scale: number
  spriteSheet: HTMLImageElement | null
  vfxSheet: HTMLImageElement | null
  scaleX?: number
  scaleY?: number
  pupilOffsetX?: number
  pupilOffsetY?: number
  particles?: readonly PixelParticle[]
}

export function renderPixelPetToContext(
  ctx: CanvasRenderingContext2D,
  options: PixelPetRenderOptions
): void {
  const { manifest, plan, destX, destY, scale, spriteSheet, vfxSheet } = options
  const sx = options.scaleX ?? 1
  const sy = options.scaleY ?? 1
  const pupilOffsetX = options.pupilOffsetX ?? 0
  const pupilOffsetY = options.pupilOffsetY ?? 0
  const ox = destX + plan.bodyOffsetX * scale
  const oy = destY + plan.bodyOffsetY * scale

  ctx.imageSmoothingEnabled = false

  // Layer 1: Ground contact shadow (fixed at base Y, scales width with bounce/squash)
  const shadowWidth = Math.round(32 * plan.shadowScaleX * sx * scale)
  const shadowHeight = Math.max(1, Math.round(3 * scale))
  const shadowLeft = destX + Math.round((PIXEL_PET_GRID_SIZE * scale - shadowWidth) / 2)
  const shadowTop = destY + Math.round(60 * scale)
  ctx.fillStyle = 'rgba(24, 34, 64, 0.18)'
  ctx.fillRect(shadowLeft, shadowTop, shadowWidth, shadowHeight)

  // Layers 2 & 3: Base body + Facial expression with bottom-center anchored squash & stretch
  const needsSquashTransform = Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001
  if (needsSquashTransform) {
    const pivotX = destX + 32 * scale
    const pivotY = destY + 60 * scale
    ctx.save()
    ctx.translate(pivotX, pivotY)
    ctx.scale(sx, sy)
    ctx.translate(-pivotX, -pivotY)
    ctx.imageSmoothingEnabled = false
  }

  // Layer 2: Base body & posture sprite
  if (spriteSheet && spriteSheet.complete && spriteSheet.naturalWidth > 0) {
    const cellIndex = manifest.frameIndexByKey[plan.bodyFrame]
    ctx.drawImage(
      spriteSheet,
      cellIndex * manifest.cellSize,
      0,
      manifest.cellSize,
      manifest.cellSize,
      ox,
      oy,
      PIXEL_PET_GRID_SIZE * scale,
      PIXEL_PET_GRID_SIZE * scale
    )
  } else {
    drawProceduralBodyFallback(ctx, manifest, plan, ox, oy, scale)
  }

  // Danger tint accent overlay on error glitch burst frames
  if (plan.dangerTint) {
    const sil = manifest.silhouetteByFrame[plan.bodyFrame]
    ctx.fillStyle = 'rgba(198, 66, 66, 0.18)'
    ctx.fillRect(
      ox + sil.left * scale,
      oy + sil.top * scale,
      (sil.right - sil.left) * scale,
      (sil.bottom - sil.top) * scale
    )
  }

  // Layer 3: Facial expression & mouth layer
  drawFacialExpressionLayer(ctx, manifest, plan, ox, oy, scale, pupilOffsetX, pupilOffsetY)

  if (needsSquashTransform) {
    ctx.restore()
    ctx.imageSmoothingEnabled = false
  }

  // Layer 4: Activity & emotion VFX overlay layer
  if (plan.primaryVfx) {
    drawVfxBadge(
      ctx,
      plan.primaryVfx,
      vfxSheet,
      destX + manifest.faceAnchor.vfxPrimaryX * scale,
      destY + (manifest.faceAnchor.vfxPrimaryY + plan.vfxBobY) * scale,
      scale
    )
  }
  if (plan.secondaryVfx) {
    drawVfxBadge(
      ctx,
      plan.secondaryVfx,
      vfxSheet,
      destX + manifest.faceAnchor.vfxSecondaryX * scale,
      destY + (manifest.faceAnchor.vfxSecondaryY - plan.vfxBobY) * scale,
      scale
    )
  }

  // Layer 5: Lightweight pixel particles (Zzz, tears, hearts, bubbles, sparkles, etc.)
  if (options.particles && options.particles.length > 0) {
    renderPixelParticles(ctx, options.particles, destX, destY, scale)
  }
}

export function renderPixelPetThumbnail(
  canvas: HTMLCanvasElement,
  style: PixelPetStyle,
  options?: {
    emotion?: PetRenderState['emotion']
    activity?: PetRenderState['activity']
    onAssetLoaded?: () => void
  }
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const manifest = getPixelPetManifest(style)
  const spriteSheet = ensureImageLoaded(manifest.spriteSheetUrl, options?.onAssetLoaded)
  const vfxSheet = ensureImageLoaded(PIXEL_VFX_SHEET_URL, options?.onAssetLoaded)
  const plan = resolvePixelPetFramePlan({
    style,
    emotion: options?.emotion ?? 'calm',
    activity: options?.activity ?? 'idle',
    elapsedMs: 0,
    lipSyncRemainingMs: 0
  })

  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const scale = Math.max(0.5, Math.min(canvas.width, canvas.height) / PIXEL_PET_GRID_SIZE)
  const drawSize = PIXEL_PET_GRID_SIZE * scale
  const destX = Math.floor((canvas.width - drawSize) / 2)
  const destY = Math.floor((canvas.height - drawSize) / 2)

  renderPixelPetToContext(ctx, {
    manifest,
    plan,
    destX,
    destY,
    scale,
    spriteSheet,
    vfxSheet
  })
}

export class PixelPetRendererAdapter implements PetRendererAdapter {
  readonly type = 'pixel' as const
  readonly capabilities: PetRendererCapabilities = { ...PIXEL_RENDERER_CAPABILITIES }

  private host: HTMLElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private ctx: CanvasRenderingContext2D | null = null
  private resizeObserver: ResizeObserver | null = null
  private rafId: number | null = null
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
    this.lastTalkingSequence = initialState.talkingSignal.sequence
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
      this.preloadAssets(nextState.pixelStyle)
      this.idleDirector.reset()
    } else if (
      prev.activity !== nextState.activity ||
      prev.emotion !== nextState.emotion ||
      Boolean(prev.observing) !== Boolean(nextState.observing) ||
      (nextState.reactionSequence ?? 0) !== (prev.reactionSequence ?? 0)
    ) {
      this.idleDirector.notifyInteraction()
    }

    const lipSync = advanceLipSyncWindow(
      this.lastTalkingSequence,
      nextState.talkingSignal.sequence,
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
        loadedImageCache.get(manifest.spriteSheetUrl) ?? null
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
    return computePixelInteractiveBounds(this.layout, manifest.silhouetteByFrame[frame])
  }

  getBubbleAnchor(): PetBubbleAnchor {
    const style = this.state?.pixelStyle ?? 'cat'
    const manifest = getPixelPetManifest(style)
    const frame = this.currentPlan?.bodyFrame ?? 'normal_0'
    const topRow = this.currentMaskEntry?.topNonEmptyRow ?? manifest.silhouetteByFrame[frame].top
    return computePixelPetBubbleAnchor(this.layout, topRow)
  }

  getStatus(): PetRendererStatus {
    return {
      ready: this.mounted,
      activity: this.state?.activity ?? 'idle',
      statusMessage: ''
    }
  }

  handleInteraction(event: PetInteractionEvent): void {
    if (!this.state) return
    this.idleDirector.handleInteraction(event, this.state.pixelStyle)
    if (this.mounted && event.type !== 'pointer-look') {
      this.renderCurrentFrame(0)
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
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId)
    }
    this.rafId = null
    this.lastTimestamp = null
  }

  private scheduleNextFrame(): void {
    if (
      !this.mounted ||
      this.rafId !== null ||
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
        this.scheduleNextFrame()
        return
      }
      this.lastTimestamp = timestamp
      const dt = Math.min(MAX_FRAME_DT_MS, Math.max(0, rawDt))
      this.elapsedMs += dt

      const lipSync = advanceLipSyncWindow(
        this.lastTalkingSequence,
        this.state.talkingSignal.sequence,
        this.lipSyncRemainingMs,
        dt,
        this.state.activity
      )
      this.lastTalkingSequence = lipSync.sequence
      this.lipSyncRemainingMs = lipSync.remainingMs

      this.renderCurrentFrame(dt)
      this.scheduleNextFrame()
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
      observing: this.state.observing,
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

    const spriteSheet = loadedImageCache.get(manifest.spriteSheetUrl) ?? null
    const vfxSheet = loadedImageCache.get(PIXEL_VFX_SHEET_URL) ?? null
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

function applyIdleOverlayToPlan(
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
    overlay.extraOffsetY !== 0
  if (!hasDynamicIdle) {
    return basePlan
  }

  const nextBodyOffsetY =
    overlay.state === 'base' && basePlan.emotion === 'calm'
      ? overlay.extraOffsetY
      : basePlan.bodyOffsetY + overlay.extraOffsetY
  const heightShrink = nextBodyOffsetY < 0 ? Math.max(0.45, 1 + nextBodyOffsetY * 0.025) : 1

  return {
    ...basePlan,
    bodyFrame: overlay.bodyFrameOverride ?? basePlan.bodyFrame,
    eyeStyle: overlay.eyeStyleOverride ?? basePlan.eyeStyle,
    browStyle: overlay.browStyleOverride ?? basePlan.browStyle,
    mouthStyle: overlay.mouthStyleOverride ?? basePlan.mouthStyle,
    showCheeks: overlay.showCheeksOverride ?? basePlan.showCheeks,
    bodyOffsetX: basePlan.bodyOffsetX + overlay.extraOffsetX,
    bodyOffsetY: nextBodyOffsetY,
    shadowScaleX: basePlan.shadowScaleX * heightShrink,
    primaryVfx: overlay.suppressAmbientVfx ? null : basePlan.primaryVfx
  }
}

function drawProceduralBodyFallback(
  ctx: CanvasRenderingContext2D,
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  ox: number,
  oy: number,
  scale: number
): void {
  const sil = manifest.silhouetteByFrame[plan.bodyFrame]
  const px = (x: number, y: number, w: number, h: number, color: string): void => {
    ctx.fillStyle = color
    ctx.fillRect(ox + x * scale, oy + y * scale, w * scale, h * scale)
  }

  // Crisp silhouette fallback so jsdom and first-paint never show an empty frame
  px(
    sil.left - 2,
    sil.top,
    sil.right - sil.left + 4,
    sil.bottom - sil.top,
    manifest.palette.outline
  )
  px(sil.left, sil.top + 2, sil.right - sil.left, sil.bottom - sil.top - 4, manifest.palette.body)
  px(
    sil.left + 2,
    sil.bottom - 10,
    Math.max(4, sil.right - sil.left - 4),
    8,
    manifest.palette.shade
  )
}

function drawFacialExpressionLayer(
  ctx: CanvasRenderingContext2D,
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  ox: number,
  oy: number,
  scale: number,
  pupilOffsetX = 0,
  pupilOffsetY = 0
): void {
  const { faceAnchor, palette } = manifest
  const yShift = resolveFaceYShift(manifest.style, plan.bodyFrame)
  const xShift =
    (plan.bodyFrame === 'thinking' && manifest.style === 'cat') ||
    (plan.bodyFrame === 'special_0' && manifest.style === 'dog')
      ? 2
      : 0

  const lx = faceAnchor.leftEyeX + xShift
  const rx = faceAnchor.rightEyeX + xShift
  const ey = faceAnchor.eyeY + yShift
  const mx = faceAnchor.mouthX + xShift
  const my = faceAnchor.mouthY + yShift

  const px = (x: number, y: number, w: number, h: number, color: string): void => {
    ctx.fillStyle = color
    ctx.fillRect(ox + x * scale, oy + y * scale, w * scale, h * scale)
  }

  // Soft pixel blush cheeks
  if (plan.showCheeks) {
    px(lx - 4, ey + 5, 4, 2, palette.cheek)
    px(rx + 4, ey + 5, 4, 2, palette.cheek)
  }

  // Eyes (supports discrete pixel pupil look-at offset for look-around and cursor tracking)
  drawEyePair(px, plan.eyeStyle, lx, rx, ey, palette.eye, pupilOffsetX, pupilOffsetY)

  // Brows
  drawBrowPair(px, plan.browStyle, lx, rx, ey, palette.outline)

  // Mouth
  drawMouth(px, plan.mouthStyle, mx, my, palette.mouth, palette.mouthOpen)
}

function resolveFaceYShift(style: PixelPetStyle, bodyFrame: PixelPetBodyFrameKey): number {
  if (style === 'slime') {
    if (bodyFrame === 'happy_0') return -6
    if (bodyFrame === 'angry' || bodyFrame === 'thinking') return -2
    if (bodyFrame === 'normal_1' || bodyFrame === 'special_0') return 2
    if (bodyFrame === 'happy_1' || bodyFrame === 'disappointed') return 4
    if (bodyFrame === 'sad') return 5
    if (bodyFrame === 'sleep') return 6
    return 0
  }
  if (bodyFrame === 'happy_1' || bodyFrame === 'special_1') return -2
  if (bodyFrame === 'disappointed') return 2
  if (bodyFrame === 'sleep') return 4
  return 0
}

type PixelPlotter = (x: number, y: number, w: number, h: number, color: string) => void

function drawEyePair(
  px: PixelPlotter,
  style: PixelEyeStyle,
  lx: number,
  rx: number,
  ey: number,
  color: string,
  pupilOffsetX = 0,
  pupilOffsetY = 0
): void {
  if (style === 'blink') {
    px(lx, ey + 2, 4, 2, color)
    px(rx, ey + 2, 4, 2, color)
    return
  }

  if (style === 'happy' || style === 'glance-happy') {
    const lift = style === 'glance-happy' ? -1 : 0
    for (const ex of [lx, rx]) {
      px(ex - 1, ey + 2 + lift, 2, 2, color)
      px(ex + 1, ey + lift, 2, 2, color)
      px(ex + 3, ey + 2 + lift, 2, 2, color)
    }
    return
  }

  if (style === 'sad' || style === 'glance-down') {
    const shiftX = style === 'glance-down' ? 1 : 0
    for (const ex of [lx, rx]) {
      px(ex + shiftX, ey + 1, 4, 4, color)
      px(ex + shiftX, ey + 1, 2, 2, '#FFFFFF')
      px(ex + shiftX + 2, ey + 3, 2, 2, '#6CE0FF')
    }
    return
  }

  if (style === 'angry' || style === 'glance-glare') {
    const shiftX = style === 'glance-glare' ? 1 : 0
    for (const ex of [lx, rx]) {
      px(ex + shiftX, ey + 1, 4, 3, color)
      px(ex + shiftX + 1, ey + 1, 1, 1, '#FFFFFF')
    }
    return
  }

  if (style === 'disappointed' || style === 'glance-flat') {
    const shiftX = style === 'glance-flat' ? 1 : 0
    for (const ex of [lx, rx]) {
      px(ex - 1, ey + 1, 6, 2, color)
      px(ex + shiftX, ey + 3, 4, 1, color)
    }
    return
  }

  if (style === 'glance-up') {
    for (const ex of [lx, rx]) {
      px(ex + 1, ey - 1, 4, 4, color)
      px(ex + 3, ey - 1, 2, 2, '#FFFFFF')
    }
    return
  }

  if (style === 'error-x') {
    // >< eyes
    px(lx, ey, 2, 2, color)
    px(lx + 2, ey + 2, 2, 2, color)
    px(lx, ey + 4, 2, 2, color)

    px(rx + 2, ey, 2, 2, color)
    px(rx, ey + 2, 2, 2, color)
    px(rx + 2, ey + 4, 2, 2, color)
    return
  }

  if (style === 'error-wide') {
    for (const ex of [lx, rx]) {
      px(ex - 1, ey - 1, 6, 6, '#FFFFFF')
      px(ex - 1, ey - 1, 6, 1, color)
      px(ex - 1, ey + 4, 6, 1, color)
      px(ex - 1, ey - 1, 1, 6, color)
      px(ex + 4, ey - 1, 1, 6, color)
      px(ex + 1, ey + 1, 2, 2, color)
    }
    return
  }

  if (style === 'error-dizzy') {
    // x x eyes
    for (const ex of [lx, rx]) {
      px(ex, ey, 2, 2, color)
      px(ex + 4, ey, 2, 2, color)
      px(ex + 2, ey + 2, 2, 2, color)
      px(ex, ey + 4, 2, 2, color)
      px(ex + 4, ey + 4, 2, 2, color)
    }
    return
  }

  if (style === 'error-at') {
    // @ @ spiral dizzy eyes
    for (const ex of [lx, rx]) {
      px(ex - 1, ey, 6, 1, color)
      px(ex + 4, ey, 1, 5, color)
      px(ex - 1, ey + 4, 6, 1, color)
      px(ex - 1, ey + 1, 1, 3, color)
      px(ex + 1, ey + 2, 2, 1, color)
    }
    return
  }

  if (style === 'error-wave' || style === 'error-half-wave') {
    for (const [idx, ex] of [lx, rx].entries()) {
      if (style === 'error-half-wave' && idx === 0) {
        px(ex - 1, ey + 2, 6, 2, color)
      } else {
        px(ex - 1, ey + 2, 2, 2, color)
        px(ex + 1, ey + 1, 2, 2, color)
        px(ex + 3, ey + 2, 2, 2, color)
      }
    }
    return
  }

  // Normal friendly shiny eyes with subtle gaze shift (Look-Around / Cursor Look-At)
  const gx = Math.max(-1, Math.min(1, Math.round(pupilOffsetX)))
  const gy = Math.max(-1, Math.min(1, Math.round(pupilOffsetY)))
  const hiX = gx > 0 ? 2 : 0
  const hiY = gy > 0 ? 2 : 0
  for (const ex of [lx, rx]) {
    px(ex + gx, ey + gy, 4, 4, color)
    px(ex + gx + hiX, ey + gy + hiY, 2, 2, '#FFFFFF')
  }
}

function drawBrowPair(
  px: PixelPlotter,
  style: PixelBrowStyle,
  lx: number,
  rx: number,
  ey: number,
  color: string
): void {
  if (style === 'angry') {
    px(lx - 1, ey - 3, 3, 2, color)
    px(lx + 2, ey - 2, 3, 2, color)
    px(rx + 2, ey - 3, 3, 2, color)
    px(rx - 1, ey - 2, 3, 2, color)
    return
  }
  if (style === 'sad') {
    px(lx - 1, ey - 2, 3, 1, color)
    px(lx + 2, ey - 3, 2, 1, color)
    px(rx + 2, ey - 2, 3, 1, color)
    px(rx, ey - 3, 2, 1, color)
    return
  }
  if (style === 'disappointed') {
    px(lx - 1, ey - 2, 5, 1, color)
    px(rx, ey - 2, 5, 1, color)
  }
}

function drawMouth(
  px: PixelPlotter,
  style: PixelMouthStyle,
  mx: number,
  my: number,
  outlineColor: string,
  openColor: string
): void {
  if (style === 'cat-w') {
    // Symmetrical kawaii 'w' mouth centered around mx + 1 (= 32 on 64x64)
    px(mx - 3, my, 1, 2, outlineColor)
    px(mx - 2, my + 1, 2, 2, outlineColor)
    px(mx, my, 2, 2, outlineColor)
    px(mx + 2, my + 1, 2, 2, outlineColor)
    px(mx + 4, my, 1, 2, outlineColor)
    return
  }
  if (style === 'smile-d') {
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 1, my + 2, 4, 2, openColor)
    return
  }
  if (style === 'tongue') {
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 1, my + 2, 4, 2, openColor)
    px(mx, my + 4, 2, 1, openColor)
    return
  }
  if (style === 'fang') {
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 1, my + 2, 2, 2, '#FFFFFF')
    return
  }
  if (style === 'small-o' || style === 'talk-half') {
    px(mx - 1, my, 4, 3, outlineColor)
    px(mx, my + 1, 2, 1, openColor)
    return
  }
  if (style === 'talk-open') {
    px(mx - 2, my - 1, 6, 5, outlineColor)
    px(mx - 1, my, 4, 3, openColor)
    return
  }
  if (style === 'talk-angry-open') {
    px(mx - 2, my - 1, 6, 5, outlineColor)
    px(mx - 1, my, 4, 3, '#E04652')
    px(mx - 1, my, 1, 1, '#FFFFFF')
    px(mx + 2, my, 1, 1, '#FFFFFF')
    return
  }
  // flat or talk-closed
  px(mx - 2, my + 1, 6, 2, outlineColor)
}

function drawVfxBadge(
  ctx: CanvasRenderingContext2D,
  cellKey: PixelVfxCellKey,
  vfxSheet: HTMLImageElement | null,
  x: number,
  y: number,
  scale: number
): void {
  const drawSize = PIXEL_VFX_CELL_SIZE * scale
  if (vfxSheet && vfxSheet.complete && vfxSheet.naturalWidth > 0) {
    const index = PIXEL_VFX_INDEX_BY_KEY[cellKey]
    ctx.drawImage(
      vfxSheet,
      index * PIXEL_VFX_CELL_SIZE,
      0,
      PIXEL_VFX_CELL_SIZE,
      PIXEL_VFX_CELL_SIZE,
      x,
      y,
      drawSize,
      drawSize
    )
    return
  }

  // Minimal deterministic fallback VFX indicator
  const color =
    cellKey === 'error_bang' || cellKey === 'angry_vein'
      ? '#E04652'
      : cellKey === 'happy_sparkle'
        ? '#FF6FAE'
        : cellKey === 'sad_tear' || cellKey === 'disappointed_sweat'
          ? '#4BD2FF'
          : '#5277FF'
  ctx.fillStyle = color
  ctx.fillRect(x + 4 * scale, y + 4 * scale, 8 * scale, 8 * scale)
}
