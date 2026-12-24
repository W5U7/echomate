import {
  PIXEL_PET_GRID_SIZE,
  PIXEL_VFX_CELL_SIZE,
  PIXEL_VFX_INDEX_BY_KEY,
  PIXEL_VFX_SHEET_URL,
  getPixelPetManifest,
  type PixelPetStyleManifest,
  type PixelVfxCellKey
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PetRenderState } from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import {
  computeVisualSignature,
  resolvePixelPetFramePlan,
  type PixelPetFramePlan
} from './pixelPetAnimation'
import {
  drawBrowPair,
  drawEyePair,
  drawMouth,
  drawSpeciesAnatomyLayer,
  drawSpeciesCheeks,
  isBackFacingFrame,
  resolveFaceAnchors,
  resolveFaceXShift,
  resolveFaceYShift,
  resolveSlimeCrownY,
  type PixelPlotter
} from './pixelPetExpressionPrimitives'
import { renderPixelParticles, type PixelParticle } from './pixelPetParticles'

export { resolveFaceYShift }

const loadedImageCache = new Map<string, HTMLImageElement>()
const pendingImageLoads = new Map<string, Set<() => void>>()
let sharedDangerTintScratchSurface: ScratchSurface | null = null
let sharedThumbnailUpscaleSurface: ScratchSurface | null = null
let lastFailedCanvasProbe: { createElement: unknown; getContext: unknown } | null = null

interface ScratchSurface {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
}

function createCanvasSurface(width: number, height: number): ScratchSurface | null {
  if (typeof document === 'undefined') return null
  const currentCreateElement = document.createElement
  const currentGetContext =
    typeof HTMLCanvasElement !== 'undefined' ? HTMLCanvasElement.prototype.getContext : null
  if (
    lastFailedCanvasProbe &&
    lastFailedCanvasProbe.createElement === currentCreateElement &&
    lastFailedCanvasProbe.getContext === currentGetContext
  ) {
    return null
  }
  try {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      lastFailedCanvasProbe = {
        createElement: currentCreateElement,
        getContext: currentGetContext
      }
      return null
    }
    lastFailedCanvasProbe = null
    return { canvas, ctx }
  } catch {
    lastFailedCanvasProbe = {
      createElement: currentCreateElement,
      getContext: currentGetContext
    }
    return null
  }
}

function resolveDangerTintScratchSurface(
  providedCanvas?: HTMLCanvasElement | null
): ScratchSurface | null {
  if (providedCanvas) {
    if (providedCanvas.width !== PIXEL_PET_GRID_SIZE) providedCanvas.width = PIXEL_PET_GRID_SIZE
    if (providedCanvas.height !== PIXEL_PET_GRID_SIZE) providedCanvas.height = PIXEL_PET_GRID_SIZE
    try {
      const ctx = providedCanvas.getContext('2d')
      return ctx ? { canvas: providedCanvas, ctx } : null
    } catch {
      return null
    }
  }
  if (!sharedDangerTintScratchSurface) {
    const created = createCanvasSurface(PIXEL_PET_GRID_SIZE, PIXEL_PET_GRID_SIZE)
    if (!created) return null
    sharedDangerTintScratchSurface = created
  }
  return sharedDangerTintScratchSurface
}

function resolveThumbnailUpscaleSurface(size: number): ScratchSurface | null {
  if (!sharedThumbnailUpscaleSurface) {
    const created = createCanvasSurface(size, size)
    if (!created) return null
    sharedThumbnailUpscaleSurface = created
  }
  if (sharedThumbnailUpscaleSurface.canvas.width !== size) {
    sharedThumbnailUpscaleSurface.canvas.width = size
  }
  if (sharedThumbnailUpscaleSurface.canvas.height !== size) {
    sharedThumbnailUpscaleSurface.canvas.height = size
  }
  return sharedThumbnailUpscaleSurface
}

export function drawGroundContactShadow(
  ctx: CanvasRenderingContext2D,
  destX: number,
  destY: number,
  scale: number,
  shadowScaleX: number,
  sx: number,
  offsetY: number,
  offsetX = 0
): void {
  const airborneLift = Math.max(0, -offsetY)
  const liftWidthFactor = Math.max(0.55, 1 - airborneLift * 0.035)
  const liftAlphaFactor = Math.max(0.45, 1 - airborneLift * 0.05)

  const midGridW = Math.min(
    PIXEL_PET_GRID_SIZE - 4,
    Math.max(8, Math.round(32 * shadowScaleX * sx * liftWidthFactor))
  )
  const capGridW = Math.max(4, midGridW - 4)
  const coreGridW = Math.max(4, midGridW - 8)
  const horizontalShift = Math.round(offsetX)

  const drawBand = (gridW: number, gridY: number, alpha: number): void => {
    const clampedW = Math.min(PIXEL_PET_GRID_SIZE, Math.max(1, gridW))
    const gridLeft = Math.max(
      0,
      Math.min(
        PIXEL_PET_GRID_SIZE - clampedW,
        Math.round((PIXEL_PET_GRID_SIZE - clampedW) / 2) + horizontalShift
      )
    )
    const bandHeight = Math.max(1, Math.round(scale))
    ctx.fillStyle = `rgba(24, 34, 64, ${(alpha * liftAlphaFactor).toFixed(3)})`
    ctx.fillRect(destX + gridLeft * scale, destY + gridY * scale, clampedW * scale, bandHeight)
  }

  // 3-stepped pixel ellipse: soft rounded caps (y=60,62), mid rim (y=61), deeper center core (y=61)
  drawBand(capGridW, 60, 0.09)
  drawBand(midGridW, 61, 0.14)
  drawBand(capGridW, 62, 0.09)
  drawBand(coreGridW, 61, 0.1)
}

export function getLoadedPixelImage(url: string): HTMLImageElement | null {
  return loadedImageCache.get(url) ?? null
}

export function ensureImageLoaded(url: string, onLoaded?: () => void): HTMLImageElement | null {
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
  /** Optional reusable 64x64 offscreen canvas for contour-clipped dangerTint */
  scratchCanvas?: HTMLCanvasElement | null
}

export interface ClampedPixelPetTransform {
  offsetX: number
  offsetY: number
  scaleX: number
  scaleY: number
}

/**
 * Clamps compound (offset + squash/stretch) transforms so the frame's body sprite and procedural
 * species attachments never clip outside the 64x64 pixel grid. Acts as an exact identity when the
 * transformed silhouette already fits inside [0..64].
 */
export function clampPixelPetTransform(
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  rawScaleX: number,
  rawScaleY: number
): ClampedPixelPetTransform {
  const sil = manifest.silhouetteByFrame[plan.bodyFrame]
  const tokens = plan.anatomyState ? plan.anatomyState.split(':') : []
  const xShift = resolveFaceXShift(manifest.style, plan.bodyFrame)
  const yShift = resolveFaceYShift(manifest.style, plan.bodyFrame)

  let left = sil.left
  let right = sil.right
  let top = sil.top
  const bottom = sil.bottom

  if (manifest.style === 'cat') {
    if (tokens.includes('ears-droop')) {
      left = Math.min(left, 6 + xShift)
      right = Math.max(right, 57 + xShift)
    } else if (tokens.includes('ears-airplane')) {
      left = Math.min(left, 8 + xShift)
      right = Math.max(right, 55 + xShift)
      top = Math.min(top, Math.max(0, 14 + yShift))
    } else if (tokens.includes('ears-perked') || tokens.includes('ears-twitch')) {
      top = Math.min(top, Math.max(4, 8 + yShift))
    }
  } else if (manifest.style === 'dog') {
    if (tokens.includes('shiba-ears-droop')) {
      left = Math.min(left, 6 + xShift)
      right = Math.max(right, 57 + xShift)
    } else if (tokens.includes('shiba-ears-pin')) {
      left = Math.min(left, 8 + xShift)
      right = Math.max(right, 55 + xShift)
    } else if (
      tokens.includes('shiba-ears-perk') ||
      tokens.includes('shiba-ears-twitch') ||
      tokens.includes('shiba-ears-tilt')
    ) {
      top = Math.min(top, Math.max(4, 10 + yShift))
      if (tokens.includes('shiba-ears-tilt')) {
        left = Math.min(left, 8 + xShift)
      }
    }
    if (tokens.includes('nose-wag') && plan.activity !== 'error' && plan.bodyFrame !== 'action_0') {
      right = Math.max(right, 61)
    }
  } else {
    const baseCrownY = resolveSlimeCrownY(manifest.faceAnchor.crownY ?? 20, plan.bodyFrame)
    if (tokens.includes('crown-pop')) {
      top = Math.min(top, Math.max(4, baseCrownY - 2))
    } else if (tokens.includes('crown-bob')) {
      top = Math.min(top, Math.max(4, baseCrownY - (plan.bodyFrame === 'happy_0' ? 1 : 0)))
    } else if (tokens.includes('crown-tilt')) {
      top = Math.min(top, Math.max(0, baseCrownY - 1))
    }
  }

  const contentWidth = Math.max(1, right + 1 - left)
  const contentHeight = Math.max(1, bottom + 1 - top)
  const scaleX = Math.max(0.5, Math.min(rawScaleX, PIXEL_PET_GRID_SIZE / contentWidth))
  const scaleY = Math.max(0.5, Math.min(rawScaleY, PIXEL_PET_GRID_SIZE / contentHeight))

  const pivotX = 32
  const pivotY = 60
  const minOffsetX = pivotX - pivotX / scaleX - left
  const maxOffsetX = pivotX + (PIXEL_PET_GRID_SIZE - pivotX) / scaleX - (right + 1)
  const minOffsetY = pivotY - pivotY / scaleY - top
  const maxOffsetY = pivotY + (PIXEL_PET_GRID_SIZE - pivotY) / scaleY - (bottom + 1)

  const clampAxis = (val: number, minVal: number, maxVal: number, isUnitScale: boolean): number => {
    if (minVal > maxVal) return (minVal + maxVal) / 2
    const lo = isUnitScale ? Math.ceil(minVal - 1e-6) : minVal
    const hi = isUnitScale ? Math.floor(maxVal + 1e-6) : maxVal
    if (lo > hi) return Math.max(minVal, Math.min(maxVal, val))
    return Math.max(lo, Math.min(hi, val))
  }

  const unitX = Math.abs(scaleX - 1) <= 0.001
  const unitY = Math.abs(scaleY - 1) <= 0.001
  const offsetX = clampAxis(plan.bodyOffsetX, minOffsetX, maxOffsetX, unitX)
  const offsetY = clampAxis(plan.bodyOffsetY, minOffsetY, maxOffsetY, unitY)

  return { offsetX, offsetY, scaleX, scaleY }
}

export function renderPixelPetToContext(
  ctx: CanvasRenderingContext2D,
  options: PixelPetRenderOptions
): void {
  const { manifest, plan, destX, destY, scale, spriteSheet, vfxSheet } = options
  const rawSx = (options.scaleX ?? 1) * (plan.bodyScaleX ?? 1)
  const rawSy = (options.scaleY ?? 1) * (plan.bodyScaleY ?? 1)
  const clamped = clampPixelPetTransform(manifest, plan, rawSx, rawSy)
  const sx = clamped.scaleX
  const sy = clamped.scaleY
  const pupilOffsetX = options.pupilOffsetX ?? 0
  const pupilOffsetY = options.pupilOffsetY ?? 0
  const ox = destX + clamped.offsetX * scale
  const oy = destY + clamped.offsetY * scale

  ctx.imageSmoothingEnabled = false

  // Layer 1: 3-stepped pixel ellipse ground contact shadow (responds to jump lift, horizontal offset & squash)
  drawGroundContactShadow(
    ctx,
    destX,
    destY,
    scale,
    plan.shadowScaleX,
    sx,
    clamped.offsetY,
    clamped.offsetX
  )

  // Layers 2 & 3: Base body + Anatomy & Facial expression with bottom-center anchored squash & stretch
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

  // Layer 2: Modular base body & posture sprite (ears, bean brows, dog nose, slime crown stripped)
  if (spriteSheet && spriteSheet.complete && spriteSheet.naturalWidth > 0) {
    const cellIndex = manifest.frameIndexByKey[plan.bodyFrame]
    const scratch = plan.dangerTint ? resolveDangerTintScratchSurface(options.scratchCanvas) : null
    if (scratch) {
      // Contour-clipped dangerTint: composite red tint strictly onto opaque sprite pixels via source-atop
      scratch.ctx.globalCompositeOperation = 'source-over'
      scratch.ctx.imageSmoothingEnabled = false
      scratch.ctx.clearRect(0, 0, PIXEL_PET_GRID_SIZE, PIXEL_PET_GRID_SIZE)
      scratch.ctx.drawImage(
        spriteSheet,
        cellIndex * manifest.cellSize,
        0,
        manifest.cellSize,
        manifest.cellSize,
        0,
        0,
        PIXEL_PET_GRID_SIZE,
        PIXEL_PET_GRID_SIZE
      )
      scratch.ctx.globalCompositeOperation = 'source-atop'
      scratch.ctx.fillStyle = 'rgba(198, 66, 66, 0.22)'
      scratch.ctx.fillRect(0, 0, PIXEL_PET_GRID_SIZE, PIXEL_PET_GRID_SIZE)
      scratch.ctx.globalCompositeOperation = 'source-over'
      ctx.drawImage(
        scratch.canvas,
        0,
        0,
        PIXEL_PET_GRID_SIZE,
        PIXEL_PET_GRID_SIZE,
        ox,
        oy,
        PIXEL_PET_GRID_SIZE * scale,
        PIXEL_PET_GRID_SIZE * scale
      )
    } else {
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
    }
  } else {
    drawProceduralBodyFallback(ctx, manifest, plan, ox, oy, scale)
    if (plan.dangerTint) {
      const sil = manifest.silhouetteByFrame[plan.bodyFrame]
      ctx.fillStyle = 'rgba(198, 66, 66, 0.18)'
      ctx.fillRect(
        ox + sil.left * scale,
        oy + (sil.top + 2) * scale,
        (sil.right - sil.left) * scale,
        Math.max(1, sil.bottom - sil.top - 4) * scale
      )
    }
  }

  // Layer 3: Species anatomy attachments + Facial expression & mouth layer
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

  // Layer 5: Lightweight pixel particles (Zzz, tears, hearts, bubbles, sparkles, paw_note, gel_drop)
  if (options.particles && options.particles.length > 0) {
    renderPixelParticles(ctx, options.particles, destX, destY, scale)
  }
}

export type PixelPetThumbnailSignaturePose = 'portrait' | 'neutral'

export interface PixelPetThumbnailPose {
  plan: PixelPetFramePlan
  scaleX: number
  scaleY: number
  pupilOffsetX: number
  pupilOffsetY: number
  particles: readonly PixelParticle[]
}

export function resolvePixelPetThumbnailPose(
  style: PixelPetStyle,
  options?: {
    emotion?: PetRenderState['emotion']
    activity?: PetRenderState['activity']
    signaturePose?: PixelPetThumbnailSignaturePose
  }
): PixelPetThumbnailPose {
  const emotion = options?.emotion ?? 'calm'
  const activity = options?.activity ?? 'idle'
  const signaturePose = options?.signaturePose ?? 'portrait'

  const basePlan = resolvePixelPetFramePlan({
    style,
    emotion,
    activity,
    elapsedMs: 0,
    lipSyncRemainingMs: activity === 'talking' ? 240 : 0
  })

  if (signaturePose !== 'portrait' || emotion !== 'calm' || activity !== 'idle') {
    return {
      plan: basePlan,
      scaleX: 1,
      scaleY: 1,
      pupilOffsetX: 0,
      pupilOffsetY: 0,
      particles: []
    }
  }

  if (style === 'cat') {
    const anatomyState = 'ears-twitch:whiskers-up:pupil-slit'
    const merged = {
      ...basePlan,
      bodyFrame: 'normal_0' as const,
      eyeStyle: 'normal' as const,
      mouthStyle: 'cat-w' as const,
      showCheeks: true,
      anatomyState
    }
    return {
      plan: {
        ...merged,
        visualSignature: computeVisualSignature(merged)
      },
      scaleX: 1,
      scaleY: 1,
      pupilOffsetX: 1,
      pupilOffsetY: 0,
      particles: []
    }
  }

  if (style === 'dog') {
    const anatomyState = 'shiba-ears-tilt:beans-high:nose-gloss'
    const merged = {
      ...basePlan,
      bodyFrame: 'special_0' as const,
      eyeStyle: 'happy' as const,
      mouthStyle: 'dog-pant' as const,
      showCheeks: true,
      anatomyState
    }
    return {
      plan: {
        ...merged,
        visualSignature: computeVisualSignature(merged)
      },
      scaleX: 1,
      scaleY: 1,
      pupilOffsetX: 0,
      pupilOffsetY: 0,
      particles: []
    }
  }

  // Slime: Q-bouncy slightly squished crystal pose (happy_1) + crescent grin + single crystal bubble
  const anatomyState = 'crown-bob:core-droplets'
  const merged = {
    ...basePlan,
    bodyFrame: 'happy_1' as const,
    eyeStyle: 'happy' as const,
    mouthStyle: 'slime-grin' as const,
    showCheeks: true,
    anatomyState
  }
  const decorativeBubble: PixelParticle = {
    id: 0,
    kind: 'bubble',
    x: 47,
    y: 22,
    vx: 0,
    vy: 0,
    ageMs: 360,
    maxAgeMs: 1450,
    phase: 0
  }
  return {
    plan: {
      ...merged,
      visualSignature: computeVisualSignature(merged)
    },
    scaleX: 1.04,
    scaleY: 0.96,
    pupilOffsetX: 0,
    pupilOffsetY: 0,
    particles: [decorativeBubble]
  }
}

export function renderPixelPetThumbnail(
  canvas: HTMLCanvasElement,
  style: PixelPetStyle,
  options?: {
    emotion?: PetRenderState['emotion']
    activity?: PetRenderState['activity']
    signaturePose?: PixelPetThumbnailSignaturePose
    onAssetLoaded?: () => void
  }
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const manifest = getPixelPetManifest(style)
  const spriteSheet = ensureImageLoaded(manifest.spriteSheetUrl, options?.onAssetLoaded)
  const vfxSheet = ensureImageLoaded(PIXEL_VFX_SHEET_URL, options?.onAssetLoaded)
  const pose = resolvePixelPetThumbnailPose(style, {
    emotion: options?.emotion,
    activity: options?.activity,
    signaturePose: options?.signaturePose
  })

  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const minDim = Math.min(canvas.width, canvas.height)
  const isExactIntegerMultiple = minDim >= PIXEL_PET_GRID_SIZE && minDim % PIXEL_PET_GRID_SIZE === 0

  if (!isExactIntegerMultiple && minDim > 0) {
    // Render first onto a crisp integer-scaled offscreen buffer so 1px lines (whiskers/brows/highlights)
    // survive non-integer fractional thumbnail sizing without nearest-neighbor pixel dropping.
    const integerScale = Math.max(2, Math.ceil(minDim / PIXEL_PET_GRID_SIZE))
    const bufferSize = PIXEL_PET_GRID_SIZE * integerScale
    const upscaleSurface = resolveThumbnailUpscaleSurface(bufferSize)
    if (upscaleSurface) {
      upscaleSurface.ctx.clearRect(0, 0, bufferSize, bufferSize)
      renderPixelPetToContext(upscaleSurface.ctx, {
        manifest,
        plan: pose.plan,
        destX: 0,
        destY: 0,
        scale: integerScale,
        spriteSheet,
        vfxSheet,
        scaleX: pose.scaleX,
        scaleY: pose.scaleY,
        pupilOffsetX: pose.pupilOffsetX,
        pupilOffsetY: pose.pupilOffsetY,
        particles: pose.particles
      })
      const drawSize = minDim
      const destX = Math.floor((canvas.width - drawSize) / 2)
      const destY = Math.floor((canvas.height - drawSize) / 2)
      ctx.save()
      ctx.imageSmoothingEnabled = true
      if ('imageSmoothingQuality' in ctx) {
        ctx.imageSmoothingQuality = 'high'
      }
      ctx.drawImage(
        upscaleSurface.canvas,
        0,
        0,
        bufferSize,
        bufferSize,
        destX,
        destY,
        drawSize,
        drawSize
      )
      ctx.restore()
      return
    }
  }

  const scale = Math.max(0.5, minDim / PIXEL_PET_GRID_SIZE)
  const drawSize = PIXEL_PET_GRID_SIZE * scale
  const destX = Math.floor((canvas.width - drawSize) / 2)
  const destY = Math.floor((canvas.height - drawSize) / 2)

  renderPixelPetToContext(ctx, {
    manifest,
    plan: pose.plan,
    destX,
    destY,
    scale,
    spriteSheet,
    vfxSheet,
    scaleX: pose.scaleX,
    scaleY: pose.scaleY,
    pupilOffsetX: pose.pupilOffsetX,
    pupilOffsetY: pose.pupilOffsetY,
    particles: pose.particles
  })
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
  const { palette } = manifest
  const anchors = resolveFaceAnchors(manifest, plan.bodyFrame)

  const px: PixelPlotter = (x, y, w, h, color) => {
    ctx.fillStyle = color
    ctx.fillRect(ox + x * scale, oy + y * scale, w * scale, h * scale)
  }

  // Species anatomical attachments (dynamic ears, whiskers, dog bean brows & nose, slime crown & gel core)
  drawSpeciesAnatomyLayer(px, manifest, plan, anchors, pupilOffsetX, pupilOffsetY)

  // Back-turned poses (e.g. cat back-turned refusal action_0) render only back-view anatomy and omit front facial features
  if (isBackFacingFrame(manifest.style, plan.bodyFrame)) {
    return
  }

  // Soft pixel blush cheeks
  drawSpeciesCheeks(px, manifest, plan, anchors)

  // Eyes (supports discrete pixel pupil look-at offset and species pupil/slit/droplet geometry)
  drawEyePair(
    px,
    manifest.style,
    plan.eyeStyle,
    anchors.lx,
    anchors.rx,
    anchors.ey,
    palette.eye,
    pupilOffsetX,
    pupilOffsetY,
    plan.anatomyState
  )

  // Brows / gel surface refraction arcs
  drawBrowPair(
    px,
    manifest.style,
    plan.bodyFrame,
    plan.browStyle,
    anchors.lx,
    anchors.rx,
    anchors.ey,
    palette.outline
  )

  // Mouth
  const pantExtended =
    plan.bodyFrame === 'happy_1' || plan.bodyFrame === 'special_1' || plan.bodyFrame === 'normal_1'
  drawMouth(
    px,
    plan.mouthStyle,
    anchors.mx,
    anchors.my,
    palette.mouth,
    palette.mouthOpen,
    pantExtended,
    manifest.style
  )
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
