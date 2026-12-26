import {
  PIXEL_PET_GRID_SIZE,
  PIXEL_VFX_CELL_SIZE,
  PIXEL_VFX_INDEX_BY_KEY,
  PIXEL_VFX_SHEET_URL,
  getPixelPetManifest,
  type PixelPetBodyFrameKey,
  type PixelPetStyleManifest,
  type PixelPetStylePalette,
  type PixelVfxCellKey
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PetRenderState } from '@renderer/pet/rendererContract'
import type { PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

import {
  computeVisualSignature,
  resolvePixelPetFramePlan,
  type PixelPetFramePlan
} from './pixelPetAnimation'
import {
  drawBrowPair,
  drawCatSideGlanceOverlay,
  drawEyePair,
  drawMouth,
  drawSpeciesAnatomyLayer,
  drawSpeciesCheeks,
  isBackFacingFrame,
  isSideGlanceFrame,
  resolveFaceAnchors,
  resolveFaceXShift,
  resolveFaceYShift,
  resolveSlimeCrownY,
  type PixelPlotter
} from './pixelPetExpressionPrimitives'
import { renderPixelParticles, type PixelParticle } from './pixelPetParticles'

export { resolveFaceXShift, resolveFaceYShift }

export const PIXEL_VFX_SAFE_OVERFLOW_PX = 8
const VFX_SOURCE_OUTLINE_RGB: readonly [number, number, number] = [0x25, 0x2b, 0x3b]

const loadedImageCache = new Map<string, HTMLImageElement>()
const pendingImageLoads = new Map<string, Set<() => void>>()
let sharedDangerTintScratchSurface: CachedScratchSurface | null = null
let sharedCompositeScratchSurface: CachedScratchSurface | null = null
let sharedThumbnailUpscaleSurface: CachedScratchSurface | null = null
let lastFailedCanvasProbe: { createElement: unknown; getContext: unknown } | null = null
const adaptedVfxSheetCache = new WeakMap<HTMLImageElement, Map<string, HTMLCanvasElement>>()

interface ScratchSurface {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
}

interface CachedScratchSurface extends ScratchSurface {
  createElement: unknown
  getContext: unknown
}

function isScratchSurfaceFresh(
  surface: CachedScratchSurface | null
): surface is CachedScratchSurface {
  if (!surface || typeof document === 'undefined') return false
  const currentGetContext =
    typeof HTMLCanvasElement !== 'undefined' ? HTMLCanvasElement.prototype.getContext : null
  return (
    surface.createElement === document.createElement && surface.getContext === currentGetContext
  )
}

function createCanvasSurface(width: number, height: number): CachedScratchSurface | null {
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
    return {
      canvas,
      ctx,
      createElement: currentCreateElement,
      getContext: currentGetContext
    }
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
  if (!isScratchSurfaceFresh(sharedDangerTintScratchSurface)) {
    const created = createCanvasSurface(PIXEL_PET_GRID_SIZE, PIXEL_PET_GRID_SIZE)
    if (!created) return null
    sharedDangerTintScratchSurface = created
  }
  return sharedDangerTintScratchSurface
}

function resolveCompositeScratchSurface(): ScratchSurface | null {
  if (!isScratchSurfaceFresh(sharedCompositeScratchSurface)) {
    const created = createCanvasSurface(PIXEL_PET_GRID_SIZE, PIXEL_PET_GRID_SIZE)
    if (!created) return null
    sharedCompositeScratchSurface = created
  }
  return sharedCompositeScratchSurface
}

function resolveThumbnailUpscaleSurface(size: number): ScratchSurface | null {
  if (!isScratchSurfaceFresh(sharedThumbnailUpscaleSurface)) {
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

function parseHexRgb(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return null
  const num = Number.parseInt(match[1], 16)
  return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff]
}

/**
 * Dynamically recolors vfx-sheet.png's neutral slate outline (#252B3B) to match the active
 * species' Hue-Shifted outline palette (OPT-SH-P1), caching 1 tiny 128x16 canvas per color.
 */
export function resolveSpeciesAdaptedVfxSheet(
  vfxSheet: HTMLImageElement,
  outlineHex: string
): HTMLImageElement | HTMLCanvasElement {
  const rgb = parseHexRgb(outlineHex)
  if (!rgb) return vfxSheet
  if (
    rgb[0] === VFX_SOURCE_OUTLINE_RGB[0] &&
    rgb[1] === VFX_SOURCE_OUTLINE_RGB[1] &&
    rgb[2] === VFX_SOURCE_OUTLINE_RGB[2]
  ) {
    return vfxSheet
  }

  let byColor = adaptedVfxSheetCache.get(vfxSheet)
  const cached = byColor?.get(outlineHex)
  if (cached) return cached

  const w = vfxSheet.naturalWidth
  const h = vfxSheet.naturalHeight
  if (w <= 0 || h <= 0) return vfxSheet

  const surface = createCanvasSurface(w, h)
  if (!surface || typeof surface.ctx.getImageData !== 'function') {
    return vfxSheet
  }

  try {
    surface.ctx.imageSmoothingEnabled = false
    surface.ctx.clearRect(0, 0, w, h)
    surface.ctx.drawImage(vfxSheet, 0, 0, w, h)
    const imageData = surface.ctx.getImageData(0, 0, w, h)
    const data = imageData.data
    let replaced = 0
    for (let i = 0; i < data.length; i += 4) {
      if (
        data[i + 3] > 0 &&
        data[i] === VFX_SOURCE_OUTLINE_RGB[0] &&
        data[i + 1] === VFX_SOURCE_OUTLINE_RGB[1] &&
        data[i + 2] === VFX_SOURCE_OUTLINE_RGB[2]
      ) {
        data[i] = rgb[0]
        data[i + 1] = rgb[1]
        data[i + 2] = rgb[2]
        replaced += 1
      }
    }
    if (replaced === 0) return vfxSheet
    surface.ctx.putImageData(imageData, 0, 0)
    if (!byColor) {
      byColor = new Map()
      adaptedVfxSheetCache.set(vfxSheet, byColor)
    }
    byColor.set(outlineHex, surface.canvas)
    return surface.canvas
  } catch {
    return vfxSheet
  }
}

/**
 * Merges emotion-specific palette overrides (e.g., coral-red angry slime dark berry cheeks & deep
 * wine mouth cavity) so facial features always keep crisp contrast against color-shifted frames.
 */
export function resolveEffectivePalette(
  manifest: PixelPetStyleManifest,
  _emotion: PetEmotion,
  bodyFrame: PixelPetBodyFrameKey
): PixelPetStylePalette {
  const overrides = manifest.emotionPaletteOverrides
  if (!overrides) return manifest.palette
  // Bind color-shifted facial contrast overrides strictly to the rendered bodyFrame so aqua-blue
  // frames (e.g., yawn/mini_stretch/poke_* while emotion==='angry') never get red/wine facial colors.
  const moodKey: PetEmotion | null =
    bodyFrame === 'angry'
      ? 'angry'
      : bodyFrame === 'sad'
        ? 'sad'
        : bodyFrame === 'disappointed'
          ? 'disappointed'
          : null
  if (!moodKey) return manifest.palette
  const patch = overrides[moodKey]
  if (!patch) return manifest.palette
  return {
    ...manifest.palette,
    ...patch
  }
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
  /** Allow Layer 4 VFX badges to use the +/-8 logical px safe outer buffer (default true; false for tight thumbnails) */
  allowVfxOverflow?: boolean
}

export interface ClampedPixelPetTransform {
  offsetX: number
  offsetY: number
  scaleX: number
  scaleY: number
}

export interface QuantizedPixelPetTransform extends ClampedPixelPetTransform {
  /** True when micro-breathing scale was snapped to unit scale (1, 1) at low zoom <= 2 to prevent pixel crawling */
  antiCrawlSnapped: boolean
}

export interface UnitOffsetBounds {
  minOffsetX?: number
  maxOffsetX?: number
  minOffsetY?: number
  maxOffsetY?: number
}

const LOW_ZOOM_MICRO_BREATH_MAX_DELTA = 0.056
const LOW_ZOOM_BREATH_OFFSET_THRESHOLD = 0.012

/**
 * Eliminates nearest-neighbor "pixel crawling" under fractional ctx.scale (OPT-SH-P1) while
 * keeping low-zoom (scale <= 2) breathing alive (Route A Phase A2 Bug 1):
 * - At low zoom (scale <= 2), subtle breathing micro-scales (|s - 1| <= 0.056, covering all
 *   species idle/sleep breathing including dog_dream_run 0.042 and slime base_jiggle 0.055) snap
 *   cleanly to unit scale (1, 1). When the frame rests on the ground baseline (baseY === 0),
 *   noticeable vertical breathing amplitude (|scaleY - 1| >= 0.012) converts into a crisp +/-1
 *   logical px integer vertical pulse (clamped inside [0..64] when bounds are provided) without
 *   double-stacking onto explicit jump/hop offsets.
 * - At high zoom (scale >= 3), squash/stretch snaps conservatively toward 1.0 onto 1/(32*scale)
 *   device-pixel grid steps so transformed bounds never exceed clamped limits.
 */
export function resolveQuantizedRenderTransform(
  clamped: ClampedPixelPetTransform,
  scale: number,
  unitBounds?: UnitOffsetBounds
): QuantizedPixelPetTransform {
  const safeScale = Math.max(1, Math.floor(scale))
  const isLowZoom = scale <= 2
  const isSubtleMicroBreath =
    Math.abs(clamped.scaleX - 1) <= LOW_ZOOM_MICRO_BREATH_MAX_DELTA &&
    Math.abs(clamped.scaleY - 1) <= LOW_ZOOM_MICRO_BREATH_MAX_DELTA

  if (isLowZoom && isSubtleMicroBreath) {
    const baseX = Math.round(clamped.offsetX)
    const baseY = Math.round(clamped.offsetY)
    const scaleYDelta = clamped.scaleY - 1
    const breathPulseY =
      baseY !== 0
        ? 0
        : scaleYDelta >= LOW_ZOOM_BREATH_OFFSET_THRESHOLD
          ? -1
          : scaleYDelta <= -LOW_ZOOM_BREATH_OFFSET_THRESHOLD
            ? 1
            : 0
    const clampInt = (val: number, lo?: number, hi?: number): number => {
      let out = val
      if (lo !== undefined && out < lo) out = lo
      if (hi !== undefined && out > hi) out = hi
      return out
    }
    return {
      offsetX: clampInt(baseX, unitBounds?.minOffsetX, unitBounds?.maxOffsetX),
      offsetY: clampInt(baseY + breathPulseY, unitBounds?.minOffsetY, unitBounds?.maxOffsetY),
      scaleX: 1,
      scaleY: 1,
      antiCrawlSnapped: Math.abs(clamped.scaleX - 1) > 0.001 || Math.abs(clamped.scaleY - 1) > 0.001
    }
  }

  const quantStep = 1 / (32 * safeScale)
  const snapTowardUnit = (val: number): number => {
    if (Math.abs(val - 1) <= 0.001) return 1
    if (val > 1) {
      return Math.max(1, Math.floor(val / quantStep) * quantStep)
    }
    return Math.min(1, Math.ceil(val / quantStep) * quantStep)
  }

  return {
    offsetX: clamped.offsetX,
    offsetY: clamped.offsetY,
    scaleX: snapTowardUnit(clamped.scaleX),
    scaleY: snapTowardUnit(clamped.scaleY),
    antiCrawlSnapped: false
  }
}

interface UpperObstacleBounds {
  /** Rightmost solid pixel in upper VFX band (y <= 26) */
  upperRight: number
  /** Leftmost solid pixel in upper VFX band (y <= 26) */
  upperLeft: number
  /** Topmost pixel of the right-side ear/crown obstacle */
  rightObstacleTop: number
  /** Topmost pixel of the left-side ear/crown obstacle */
  leftObstacleTop: number
  /** Topmost pixel of any high-reaching tail on the right side (64 if none reaches upper band) */
  rightTailTop: number
  /** Topmost pixel of the slime dome (or head top) directly under VFX columns */
  domeTop: number
}

function estimateUpperObstacleBounds(
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  offsetX = plan.bodyOffsetX,
  offsetY = plan.bodyOffsetY,
  scaleX = plan.bodyScaleX ?? 1,
  scaleY = plan.bodyScaleY ?? 1
): UpperObstacleBounds {
  const sil = manifest.silhouetteByFrame[plan.bodyFrame]
  const tokens = plan.anatomyState ? plan.anatomyState.split(':') : []
  const xShift = resolveFaceXShift(manifest.style, plan.bodyFrame)
  const yShift = resolveFaceYShift(manifest.style, plan.bodyFrame)
  const headTop = 16 + yShift
  const projX = (x: number): number => 32 + (x + offsetX - 32) * scaleX
  const projY = (y: number): number => 60 + (y + offsetY - 60) * scaleY

  const applyTransform = (obs: UpperObstacleBounds): UpperObstacleBounds => ({
    upperRight: Math.ceil(projX(obs.upperRight)),
    upperLeft: Math.floor(projX(obs.upperLeft)),
    rightObstacleTop: Math.floor(projY(obs.rightObstacleTop)),
    leftObstacleTop: Math.floor(projY(obs.leftObstacleTop)),
    rightTailTop: Math.floor(projY(obs.rightTailTop)),
    domeTop: Math.floor(projY(obs.domeTop))
  })

  if (manifest.style === 'slime') {
    const baseCrownY = resolveSlimeCrownY(manifest.faceAnchor.crownY ?? 20, plan.bodyFrame)
    let crownLeft = 22
    let crownRight = 41
    let crownTop = baseCrownY
    if (plan.bodyFrame === 'action_1') {
      const isSlip = tokens.includes('crown-slip')
      const isTilt = tokens.includes('crown-tilt')
      crownLeft = isSlip ? 27 : isTilt ? 26 : 25
      crownRight = crownLeft + 13
      crownTop = tokens.includes('crown-pop')
        ? Math.max(4, baseCrownY)
        : tokens.includes('crown-bob')
          ? Math.max(4, baseCrownY + 1)
          : isTilt
            ? Math.max(0, baseCrownY + 1)
            : tokens.includes('crown-low')
              ? baseCrownY + 3
              : baseCrownY + 2
    } else if (tokens.includes('crown-slip')) {
      crownLeft = 26
      crownRight = 45
      crownTop = baseCrownY + 2
    } else if (tokens.includes('crown-tilt')) {
      crownLeft = 23
      crownRight = 42
      crownTop = Math.max(0, baseCrownY - 1)
    } else if (tokens.includes('crown-pop')) {
      crownTop = Math.max(4, baseCrownY - 2)
    } else if (tokens.includes('crown-bob')) {
      crownTop = plan.bodyFrame === 'happy_0' ? Math.max(4, baseCrownY - 1) : baseCrownY
    } else if (tokens.includes('crown-low')) {
      crownTop = baseCrownY + 2
    }

    const domeTopByFrame: Record<PixelPetBodyFrameKey, number> = {
      normal_0: 30,
      normal_1: 32,
      happy_0: 24,
      happy_1: 34,
      sad: 38,
      angry: 28,
      disappointed: 36,
      thinking: 28,
      special_0: 31,
      special_1: 29,
      sleep: 40,
      action_0: 36,
      action_1: 24
    }
    const domeTop = domeTopByFrame[plan.bodyFrame]
    return applyTransform({
      upperRight: crownRight,
      upperLeft: crownLeft,
      rightObstacleTop: crownTop,
      leftObstacleTop: crownTop,
      rightTailTop: domeTop,
      domeTop
    })
  }

  if (manifest.style === 'cat') {
    let upperLeft = 14 + xShift
    let upperRight = 49 + xShift
    let leftObstacleTop = Math.max(4, headTop - 6)
    let rightObstacleTop = Math.max(4, headTop - 6)

    if (tokens.includes('ears-airplane')) {
      upperLeft = Math.min(upperLeft, 8 + xShift)
      upperRight = Math.max(upperRight, 55 + xShift)
      leftObstacleTop = Math.max(0, headTop - 2)
      rightObstacleTop = Math.max(0, headTop - 2)
    } else if (tokens.includes('ears-droop')) {
      upperLeft = Math.min(upperLeft, 6 + xShift)
      upperRight = Math.max(upperRight, 57 + xShift)
      leftObstacleTop = headTop + 2
      rightObstacleTop = headTop + 2
    } else {
      const leftLift = tokens.includes('ears-perked') ? 2 : 0
      const rightLift = tokens.includes('ears-perked') || tokens.includes('ears-twitch') ? 2 : 0
      leftObstacleTop = Math.max(4, headTop - 6 - leftLift)
      rightObstacleTop = Math.max(4, headTop - 6 - rightLift)
      upperLeft = Math.min(upperLeft, 14 + xShift)
      upperRight = Math.max(upperRight, 49 + xShift)
    }

    if (plan.bodyFrame === 'angry') {
      upperLeft = Math.min(upperLeft, 8)
      upperRight = Math.max(upperRight, 55)
    }
    if (plan.bodyFrame === 'action_0') {
      upperLeft = Math.min(upperLeft, sil.left)
    }

    const rightTailTop =
      plan.bodyFrame === 'angry'
        ? 22
        : plan.bodyFrame === 'happy_0' || plan.bodyFrame === 'happy_1'
          ? 23
          : plan.bodyFrame === 'special_1'
            ? 26
            : 29

    return applyTransform({
      upperRight,
      upperLeft,
      rightObstacleTop,
      leftObstacleTop,
      rightTailTop,
      domeTop: headTop
    })
  }

  // Dog
  let upperLeft = 10 + xShift
  let upperRight = 53 + xShift
  let leftObstacleTop = Math.max(4, headTop - 4)
  let rightObstacleTop = Math.max(4, headTop - 4)

  if (tokens.includes('shiba-ears-pin')) {
    upperLeft = Math.min(upperLeft, 8 + xShift)
    upperRight = Math.max(upperRight, 55 + xShift)
    leftObstacleTop = headTop
    rightObstacleTop = headTop
  } else if (tokens.includes('shiba-ears-droop') || tokens.includes('shiba-ears-droop-twitch')) {
    upperLeft = Math.min(upperLeft, 6 + xShift)
    upperRight = Math.max(upperRight, 57 + xShift)
    leftObstacleTop = headTop + 2
    rightObstacleTop = tokens.includes('shiba-ears-droop-twitch') ? headTop + 1 : headTop + 2
  } else {
    const leftLift = tokens.includes('shiba-ears-perk')
      ? 2
      : tokens.includes('shiba-ears-tilt')
        ? -2
        : 0
    const rightLift =
      tokens.includes('shiba-ears-perk') ||
      tokens.includes('shiba-ears-tilt') ||
      tokens.includes('shiba-ears-twitch')
        ? 2
        : 0
    const leftOut = tokens.includes('shiba-ears-tilt') ? -2 : 0
    leftObstacleTop = Math.max(4, headTop - 4 - leftLift)
    rightObstacleTop = Math.max(4, headTop - 4 - rightLift)
    upperLeft = Math.min(upperLeft, 10 + xShift + leftOut)
    upperRight = Math.max(upperRight, 53 + xShift)
  }

  const rightTailTop =
    plan.bodyFrame === 'action_0'
      ? 21
      : plan.bodyFrame === 'special_1'
        ? 26
        : plan.bodyFrame === 'happy_1'
          ? 28
          : 31

  return applyTransform({
    upperRight,
    upperLeft,
    rightObstacleTop,
    leftObstacleTop,
    rightTailTop,
    domeTop: headTop
  })
}

/**
 * Dynamically computes zero-collision Layer 4 VFX badge coordinates for the active bodyFrame and
 * anatomyState (OPT-SH-P3, OPT-CAT-P3, OPT-DOG-P2, METRIC-P5). Uses the +/-8 logical px safe outer
 * buffer around the 64x64 pet body so badges never overlap ears, crowns, heads, or raised tails.
 */
export function resolveAdaptiveVfxPosition(
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  slot: 'primary' | 'secondary',
  options?: {
    allowOverflow?: boolean
    offsetX?: number
    offsetY?: number
    scaleX?: number
    scaleY?: number
  }
): { x: number; y: number } {
  const allowOverflow = options?.allowOverflow ?? true
  const minCoord = allowOverflow ? -PIXEL_VFX_SAFE_OVERFLOW_PX : 0
  const maxCoord = allowOverflow
    ? PIXEL_PET_GRID_SIZE + PIXEL_VFX_SAFE_OVERFLOW_PX - PIXEL_VFX_CELL_SIZE
    : PIXEL_PET_GRID_SIZE - PIXEL_VFX_CELL_SIZE

  const clampCoord = (val: number): number =>
    Math.max(minCoord, Math.min(maxCoord, Math.round(val)))
  const obs = estimateUpperObstacleBounds(
    manifest,
    plan,
    options?.offsetX ?? plan.bodyOffsetX,
    options?.offsetY ?? plan.bodyOffsetY,
    options?.scaleX ?? plan.bodyScaleX ?? 1,
    options?.scaleY ?? plan.bodyScaleY ?? 1
  )
  const bobY = slot === 'primary' ? plan.vfxBobY : -plan.vfxBobY

  if (manifest.style === 'slime') {
    const baseY =
      (slot === 'primary' ? manifest.faceAnchor.vfxPrimaryY : manifest.faceAnchor.vfxSecondaryY) +
      bobY
    // Keep strictly above the gel dome top and strictly clear of the crown sides
    const safeY = Math.min(baseY, obs.domeTop - PIXEL_VFX_CELL_SIZE)
    if (slot === 'primary') {
      const safeX = Math.max(manifest.faceAnchor.vfxPrimaryX, obs.upperRight + 2)
      return { x: clampCoord(safeX), y: clampCoord(safeY) }
    }
    const safeX = Math.min(
      manifest.faceAnchor.vfxSecondaryX,
      obs.upperLeft - PIXEL_VFX_CELL_SIZE - 1
    )
    return { x: clampCoord(safeX), y: clampCoord(safeY) }
  }

  // Cat & Dog: push cleanly outside ears & head horizontally OR strictly above both ear & head crown, always clear of tails
  if (slot === 'primary') {
    const baseY = manifest.faceAnchor.vfxPrimaryY + bobY
    const clearOfTailY = Math.min(baseY, obs.rightTailTop - PIXEL_VFX_CELL_SIZE)
    const overheadClearY = Math.min(obs.rightObstacleTop, obs.domeTop) - PIXEL_VFX_CELL_SIZE
    const sideX = Math.max(manifest.faceAnchor.vfxPrimaryX, obs.upperRight + 1)
    if ((obs.rightObstacleTop >= 16 || sideX > maxCoord) && overheadClearY >= minCoord) {
      const aboveEarY = Math.min(clearOfTailY, overheadClearY)
      const x = Math.max(manifest.faceAnchor.vfxPrimaryX, 48)
      return { x: clampCoord(x), y: clampCoord(aboveEarY) }
    }
    return { x: clampCoord(sideX), y: clampCoord(clearOfTailY) }
  }

  const baseY = manifest.faceAnchor.vfxSecondaryY + bobY
  const clearOfLeftBodyY =
    plan.bodyFrame === 'action_0' && manifest.style === 'cat'
      ? Math.min(baseY, 13)
      : Math.min(baseY, obs.domeTop - 2)
  const overheadLeftClearY = Math.min(obs.leftObstacleTop, obs.domeTop) - PIXEL_VFX_CELL_SIZE
  const sideX = Math.min(manifest.faceAnchor.vfxSecondaryX, obs.upperLeft - PIXEL_VFX_CELL_SIZE)
  if ((obs.leftObstacleTop >= 16 || sideX < minCoord) && overheadLeftClearY >= minCoord) {
    const aboveEarY = Math.min(clearOfLeftBodyY, overheadLeftClearY)
    return {
      x: clampCoord(Math.min(manifest.faceAnchor.vfxSecondaryX, 2)),
      y: clampCoord(aboveEarY)
    }
  }
  return { x: clampCoord(sideX), y: clampCoord(clearOfLeftBodyY) }
}

function resolveExpandedContentBounds(
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan
): { left: number; top: number; right: number; bottom: number } {
  const sil = manifest.silhouetteByFrame[plan.bodyFrame]
  const tokens = plan.anatomyState ? plan.anatomyState.split(':') : []
  const xShift = resolveFaceXShift(manifest.style, plan.bodyFrame)
  const yShift = resolveFaceYShift(manifest.style, plan.bodyFrame)
  const headTop = 16 + yShift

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
      top = Math.min(top, Math.max(0, headTop - 2))
    } else if (tokens.includes('ears-perked') || tokens.includes('ears-twitch')) {
      top = Math.min(top, Math.max(4, headTop - 8))
      left = Math.min(left, 14 + xShift)
      right = Math.max(right, 49 + xShift)
    } else {
      top = Math.min(top, Math.max(4, headTop - 6))
      left = Math.min(left, 14 + xShift)
      right = Math.max(right, 49 + xShift)
    }
    if (tokens.includes('side-glance')) {
      right = Math.max(right, 46 + xShift)
    }
    if (tokens.includes('air-righting')) {
      left = Math.min(left, 10)
      right = Math.max(right, 56)
    }
  } else if (manifest.style === 'dog') {
    if (tokens.includes('shiba-ears-droop') || tokens.includes('shiba-ears-droop-twitch')) {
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
      top = Math.min(top, Math.max(4, headTop - 6))
      const leftOut = tokens.includes('shiba-ears-tilt') ? -2 : 0
      left = Math.min(left, 10 + xShift + leftOut)
      right = Math.max(right, 53 + xShift)
    } else {
      top = Math.min(top, Math.max(4, headTop - 4))
      left = Math.min(left, 10 + xShift)
      right = Math.max(right, 53 + xShift)
    }
    if (tokens.includes('nose-wag') && plan.activity !== 'error' && plan.bodyFrame !== 'action_0') {
      right = Math.max(right, 61)
    }
  } else {
    const baseCrownY = resolveSlimeCrownY(manifest.faceAnchor.crownY ?? 20, plan.bodyFrame)
    if (plan.bodyFrame === 'action_1') {
      if (tokens.includes('crown-pop')) {
        top = Math.min(top, Math.max(4, baseCrownY))
      } else if (tokens.includes('crown-bob')) {
        top = Math.min(top, Math.max(4, baseCrownY + 1))
      } else if (tokens.includes('crown-tilt')) {
        top = Math.min(top, Math.max(0, baseCrownY + 1))
      } else if (tokens.includes('crown-low')) {
        top = Math.min(top, Math.max(0, baseCrownY + 3))
      } else {
        top = Math.min(top, Math.max(0, baseCrownY + 2))
      }
    } else if (tokens.includes('crown-pop')) {
      top = Math.min(top, Math.max(4, baseCrownY - 2))
    } else if (tokens.includes('crown-bob')) {
      top = Math.min(top, Math.max(4, baseCrownY - (plan.bodyFrame === 'happy_0' ? 1 : 0)))
    } else if (tokens.includes('crown-tilt')) {
      top = Math.min(top, Math.max(0, baseCrownY - 1))
    } else if (tokens.includes('crown-slip') || tokens.includes('crown-low')) {
      top = Math.min(top, Math.max(0, baseCrownY + 2))
    } else {
      top = Math.min(top, Math.max(0, baseCrownY))
    }
  }

  return { left, top, right, bottom }
}

/**
 * Returns the exact integer offset bounds that keep the body sprite and active procedural
 * attachments strictly inside [0..64] at unit scale (1, 1).
 */
export function resolveUnitOffsetBounds(
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan
): Required<UnitOffsetBounds> {
  const { left, top, right, bottom } = resolveExpandedContentBounds(manifest, plan)
  return {
    minOffsetX: -left,
    maxOffsetX: PIXEL_PET_GRID_SIZE - (right + 1),
    minOffsetY: -top,
    maxOffsetY: PIXEL_PET_GRID_SIZE - (bottom + 1)
  }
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
  const { left, top, right, bottom } = resolveExpandedContentBounds(manifest, plan)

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
  const quantized = resolveQuantizedRenderTransform(
    clamped,
    scale,
    resolveUnitOffsetBounds(manifest, plan)
  )
  const sx = quantized.scaleX
  const sy = quantized.scaleY
  const pupilOffsetX = options.pupilOffsetX ?? 0
  const pupilOffsetY = options.pupilOffsetY ?? 0
  const ox = destX + quantized.offsetX * scale
  const oy = destY + quantized.offsetY * scale
  const effectivePalette = resolveEffectivePalette(manifest, plan.emotion, plan.bodyFrame)

  ctx.imageSmoothingEnabled = false

  // Layer 1: 3-stepped pixel ellipse ground contact shadow (responds to jump lift, horizontal offset & squash)
  drawGroundContactShadow(
    ctx,
    destX,
    destY,
    scale,
    plan.shadowScaleX,
    sx,
    quantized.offsetY,
    quantized.offsetX
  )

  // Layers 2 & 3: Base body + Anatomy & Facial expression with bottom-center anchored squash & stretch
  const needsSquashTransform = Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001
  const useIntegerCompositeBlit =
    needsSquashTransform &&
    scale >= 3 &&
    Boolean(spriteSheet && spriteSheet.complete && spriteSheet.naturalWidth > 0)

  if (useIntegerCompositeBlit) {
    const composite = resolveCompositeScratchSurface()
    if (composite && composite.canvas !== options.scratchCanvas) {
      composite.ctx.imageSmoothingEnabled = false
      composite.ctx.clearRect(0, 0, PIXEL_PET_GRID_SIZE, PIXEL_PET_GRID_SIZE)
      drawBodySpriteLayer(
        composite.ctx,
        manifest,
        plan,
        0,
        0,
        1,
        spriteSheet,
        options.scratchCanvas
      )
      drawFacialExpressionLayer(
        composite.ctx,
        manifest,
        plan,
        effectivePalette,
        0,
        0,
        1,
        pupilOffsetX,
        pupilOffsetY
      )
      const pivotX = destX + 32 * scale
      const pivotY = destY + 60 * scale
      const baseDrawSize = PIXEL_PET_GRID_SIZE * scale
      const leftPx = Math.round(pivotX + (ox - pivotX) * sx)
      const rightPx = Math.round(pivotX + (ox + baseDrawSize - pivotX) * sx)
      const topPx = Math.round(pivotY + (oy - pivotY) * sy)
      const bottomPx = Math.round(pivotY + (oy + baseDrawSize - pivotY) * sy)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(
        composite.canvas,
        0,
        0,
        PIXEL_PET_GRID_SIZE,
        PIXEL_PET_GRID_SIZE,
        leftPx,
        topPx,
        Math.max(1, rightPx - leftPx),
        Math.max(1, bottomPx - topPx)
      )
    } else {
      renderBodyAndFaceDirect(
        ctx,
        manifest,
        plan,
        effectivePalette,
        destX,
        destY,
        ox,
        oy,
        scale,
        sx,
        sy,
        needsSquashTransform,
        spriteSheet,
        pupilOffsetX,
        pupilOffsetY,
        options.scratchCanvas
      )
    }
  } else {
    renderBodyAndFaceDirect(
      ctx,
      manifest,
      plan,
      effectivePalette,
      destX,
      destY,
      ox,
      oy,
      scale,
      sx,
      sy,
      needsSquashTransform,
      spriteSheet,
      pupilOffsetX,
      pupilOffsetY,
      options.scratchCanvas
    )
  }

  // Layer 4: Activity & emotion VFX overlay layer with adaptive zero-collision anchors & species-matched outlines
  const allowVfxOverflow = options.allowVfxOverflow ?? true
  const adaptedVfxSheet =
    vfxSheet && vfxSheet.complete && vfxSheet.naturalWidth > 0
      ? resolveSpeciesAdaptedVfxSheet(vfxSheet, effectivePalette.outline)
      : null

  if (plan.primaryVfx) {
    const pos = resolveAdaptiveVfxPosition(manifest, plan, 'primary', {
      allowOverflow: allowVfxOverflow,
      offsetX: quantized.offsetX,
      offsetY: quantized.offsetY,
      scaleX: sx,
      scaleY: sy
    })
    drawVfxBadge(
      ctx,
      plan.primaryVfx,
      adaptedVfxSheet,
      destX + pos.x * scale,
      destY + pos.y * scale,
      scale,
      destX,
      destY
    )
  }
  if (plan.secondaryVfx) {
    const pos = resolveAdaptiveVfxPosition(manifest, plan, 'secondary', {
      allowOverflow: allowVfxOverflow,
      offsetX: quantized.offsetX,
      offsetY: quantized.offsetY,
      scaleX: sx,
      scaleY: sy
    })
    drawVfxBadge(
      ctx,
      plan.secondaryVfx,
      adaptedVfxSheet,
      destX + pos.x * scale,
      destY + pos.y * scale,
      scale,
      destX,
      destY
    )
  }

  // Layer 5: Lightweight pixel particles (Zzz, tears, hearts, bubbles, sparkles, paw_note, gel_drop)
  if (options.particles && options.particles.length > 0) {
    renderPixelParticles(ctx, options.particles, destX, destY, scale)
  }
}

function renderBodyAndFaceDirect(
  ctx: CanvasRenderingContext2D,
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  effectivePalette: PixelPetStylePalette,
  destX: number,
  destY: number,
  ox: number,
  oy: number,
  scale: number,
  sx: number,
  sy: number,
  needsSquashTransform: boolean,
  spriteSheet: HTMLImageElement | null,
  pupilOffsetX: number,
  pupilOffsetY: number,
  scratchCanvas?: HTMLCanvasElement | null
): void {
  if (needsSquashTransform) {
    const pivotX = destX + 32 * scale
    const pivotY = destY + 60 * scale
    ctx.save()
    ctx.translate(pivotX, pivotY)
    ctx.scale(sx, sy)
    ctx.translate(-pivotX, -pivotY)
    ctx.imageSmoothingEnabled = false
  }

  drawBodySpriteLayer(ctx, manifest, plan, ox, oy, scale, spriteSheet, scratchCanvas)
  drawFacialExpressionLayer(
    ctx,
    manifest,
    plan,
    effectivePalette,
    ox,
    oy,
    scale,
    pupilOffsetX,
    pupilOffsetY
  )

  if (needsSquashTransform) {
    ctx.restore()
    ctx.imageSmoothingEnabled = false
  }
}

function drawBodySpriteLayer(
  ctx: CanvasRenderingContext2D,
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  ox: number,
  oy: number,
  scale: number,
  spriteSheet: HTMLImageElement | null,
  scratchCanvas?: HTMLCanvasElement | null
): void {
  if (spriteSheet && spriteSheet.complete && spriteSheet.naturalWidth > 0) {
    const cellIndex = manifest.frameIndexByKey[plan.bodyFrame]
    const scratch = plan.dangerTint ? resolveDangerTintScratchSurface(scratchCanvas) : null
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

  // OPT-SLIME-P4 & METRIC-P7: Clean crisp 1:1 crystal portrait (no hardcoded (47,22) noise dot or fractional scale!)
  const anatomyState = 'crown-bob:core-droplets'
  const merged = {
    ...basePlan,
    bodyFrame: 'happy_1' as const,
    eyeStyle: 'happy' as const,
    mouthStyle: 'slime-grin' as const,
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
        particles: pose.particles,
        allowVfxOverflow: false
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
    particles: pose.particles,
    allowVfxOverflow: false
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
    Math.max(0, sil.left - 1),
    sil.top,
    Math.min(PIXEL_PET_GRID_SIZE - Math.max(0, sil.left - 1), sil.right - sil.left + 2),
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
  palette: PixelPetStylePalette,
  ox: number,
  oy: number,
  scale: number,
  pupilOffsetX = 0,
  pupilOffsetY = 0
): void {
  const anchors = resolveFaceAnchors(manifest, plan.bodyFrame)

  const px: PixelPlotter = (x, y, w, h, color) => {
    ctx.fillStyle = color
    ctx.fillRect(ox + x * scale, oy + y * scale, w * scale, h * scale)
  }

  // Species anatomical attachments (dynamic ears, whiskers, dog bean brows & nose, slime crown & gel core)
  drawSpeciesAnatomyLayer(px, manifest, plan, anchors, pupilOffsetX, pupilOffsetY)

  // Back-turned poses (cat action_0): omit full front face; render subtle side-glance peek when transitioning (OPT-CAT-P2)
  if (isBackFacingFrame(manifest.style, plan.bodyFrame)) {
    if (isSideGlanceFrame(manifest.style, plan.bodyFrame, plan.anatomyState)) {
      drawCatSideGlanceOverlay(px, anchors, palette)
    }
    return
  }

  // Soft pixel blush cheeks
  drawSpeciesCheeks(px, manifest, plan, anchors, palette)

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
  vfxSheet: HTMLImageElement | HTMLCanvasElement | null,
  x: number,
  y: number,
  scale: number,
  destX: number,
  destY: number
): void {
  const drawSize = PIXEL_VFX_CELL_SIZE * scale
  if (vfxSheet) {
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

  // Minimal deterministic fallback VFX indicator clamped inside [0..64] when sprite sheet is absent
  const clampedX = Math.max(destX, Math.min(destX + (PIXEL_PET_GRID_SIZE - 12) * scale, x))
  const clampedY = Math.max(destY, Math.min(destY + (PIXEL_PET_GRID_SIZE - 12) * scale, y))
  const color =
    cellKey === 'error_bang' || cellKey === 'angry_vein'
      ? '#E04652'
      : cellKey === 'happy_sparkle'
        ? '#FF6FAE'
        : cellKey === 'sad_tear' || cellKey === 'disappointed_sweat'
          ? '#4BD2FF'
          : '#5277FF'
  ctx.fillStyle = color
  ctx.fillRect(clampedX + 2 * scale, clampedY + 2 * scale, 10 * scale, 10 * scale)
}
