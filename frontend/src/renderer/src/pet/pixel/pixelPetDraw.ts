import {
  PIXEL_PET_GRID_SIZE,
  PIXEL_VFX_CELL_SIZE,
  PIXEL_VFX_INDEX_BY_KEY,
  PIXEL_VFX_SHEET_URL,
  getPixelPetManifest,
  type PixelPetBodyFrameKey,
  type PixelPetStyleManifest,
  type PixelVfxCellKey
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PetRenderState } from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import {
  resolvePixelPetFramePlan,
  type PixelBrowStyle,
  type PixelEyeStyle,
  type PixelMouthStyle,
  type PixelPetFramePlan
} from './pixelPetAnimation'
import { renderPixelParticles, type PixelParticle } from './pixelPetParticles'

const loadedImageCache = new Map<string, HTMLImageElement>()
const pendingImageLoads = new Map<string, Set<() => void>>()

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

  // Phase 1 PNG-safe species accents (whiskers, translucent gel core, outer tail motion blur)
  drawSpeciesPhase1Details(px, manifest.style, plan, lx, rx, ey, mx, pupilOffsetX, pupilOffsetY)

  // Eyes (supports discrete pixel pupil look-at offset for look-around and cursor tracking)
  drawEyePair(
    px,
    manifest.style,
    plan.eyeStyle,
    lx,
    rx,
    ey,
    palette.eye,
    pupilOffsetX,
    pupilOffsetY
  )

  // Brows (species-aware and non-occluding against baked Phase 1 PNG features)
  drawBrowPair(px, manifest.style, plan.bodyFrame, plan.browStyle, lx, rx, ey, palette.outline)

  // Mouth
  const pantExtended =
    plan.bodyFrame === 'happy_1' || plan.bodyFrame === 'special_1' || plan.bodyFrame === 'normal_1'
  drawMouth(px, plan.mouthStyle, mx, my, palette.mouth, palette.mouthOpen, pantExtended)
}

export function resolveFaceYShift(style: PixelPetStyle, bodyFrame: PixelPetBodyFrameKey): number {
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

function drawSpeciesPhase1Details(
  px: PixelPlotter,
  species: PixelPetStyle,
  plan: PixelPetFramePlan,
  lx: number,
  rx: number,
  ey: number,
  mx: number,
  pupilOffsetX: number,
  pupilOffsetY: number
): void {
  const isHappyExpression =
    plan.activity !== 'error' && (plan.eyeStyle === 'happy' || plan.eyeStyle === 'glance-happy')

  if (species === 'cat') {
    // Delicate 3x1 cheek whiskers placed strictly below blush (ey+5..6) in verified white cheeks
    const whiskerColor = '#C99A8E'
    px(lx - 5, ey + 7, 3, 1, whiskerColor)
    px(rx + 6, ey + 7, 3, 1, whiskerColor)
    if (isHappyExpression) {
      // Subtle upturned outer whisker tips strictly outside blush bounds (x=17 and x=46)
      px(lx - 5, ey + 6, 1, 1, whiskerColor)
      px(rx + 8, ey + 6, 1, 1, whiskerColor)
    }
    return
  }

  if (species === 'dog') {
    // Subtle wag motion accents strictly in outer transparent area beyond the curled tail,
    // guarded against horizontal body offsets clipping the right 64x64 grid edge.
    const isWagging =
      (plan.bodyFrame === 'happy_0' || plan.bodyFrame === 'happy_1') &&
      isHappyExpression &&
      plan.bodyOffsetX + 62 <= PIXEL_PET_GRID_SIZE
    if (isWagging) {
      const wagY = plan.bodyFrame === 'happy_1' ? 29 : 33
      px(60, wagY, 2, 1, '#FFE3A8')
      px(61, wagY + 2, 1, 1, '#F4A950')
    }
    return
  }

  // Slime: translucent internal floating gel core drifting gently with gaze
  const gx = Math.max(-1, Math.min(1, Math.round(pupilOffsetX)))
  const gy = Math.max(-1, Math.min(1, Math.round(pupilOffsetY)))
  const coreX = mx + gx
  const coreY = ey - 3 + Math.min(0, gy)
  const coreHalo =
    plan.bodyFrame === 'angry' ? 'rgba(255, 214, 224, 0.5)' : 'rgba(216, 247, 255, 0.55)'
  px(coreX, coreY, 2, 2, coreHalo)
  px(coreX, coreY, 1, 1, '#FFFFFF')
}

function drawEyePair(
  px: PixelPlotter,
  species: PixelPetStyle,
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

  // Normal species-differentiated eyes with subtle gaze shift (Look-Around / Cursor Look-At)
  const gx = Math.max(-1, Math.min(1, Math.round(pupilOffsetX)))
  const gy = Math.max(-1, Math.min(1, Math.round(pupilOffsetY)))
  const hiX = gx > 0 ? 2 : 0
  const hiY = gy > 0 ? 2 : 0
  if (species === 'cat') {
    // Feline eye: warm dark iris rim + centered 2x4 vertical slit pupil + crisp 1x2 glint
    const slitHighlightX = gx > 0 ? 3 : 0
    for (const ex of [lx, rx]) {
      px(ex + gx, ey + gy, 4, 4, '#4A3342')
      px(ex + gx + 1, ey + gy, 2, 4, color)
      px(ex + gx + slitHighlightX, ey + gy + (gy > 0 ? 2 : 0), 1, 2, '#FFFFFF')
    }
    return
  }
  if (species === 'slime') {
    // Gel droplet eye: rounded translucent bead with white specular + cyan lower refraction
    for (const ex of [lx, rx]) {
      px(ex + gx, ey + gy, 4, 3, color)
      px(ex + gx + 1, ey + gy + 3, 2, 1, color)
      px(ex + gx + (gx > 0 ? 2 : 1), ey + gy, 1, 2, '#FFFFFF')
      px(ex + gx + (gx > 0 ? 0 : 3), ey + gy + 2, 1, 1, '#8CE8FF')
    }
    return
  }
  // Dog: round bright puppy eye with 2x2 catchlight and opposite lower twinkle
  const twinkleX = hiX === 0 ? 3 : 0
  const twinkleY = hiY === 0 ? 3 : 0
  for (const ex of [lx, rx]) {
    px(ex + gx, ey + gy, 4, 4, color)
    px(ex + gx + hiX, ey + gy + hiY, 2, 2, '#FFFFFF')
    px(ex + gx + twinkleX, ey + gy + twinkleY, 1, 1, '#FFF3DF')
  }
}

function drawBrowPair(
  px: PixelPlotter,
  species: PixelPetStyle,
  bodyFrame: PixelPetBodyFrameKey,
  style: PixelBrowStyle,
  lx: number,
  rx: number,
  ey: number,
  color: string
): void {
  if (style === 'none') return

  if (species === 'slime') {
    // Slime has no eyebrows: draw subtle 1px gel surface refraction arcs inside the dome
    if (style === 'angry') {
      px(lx + 1, ey - 2, 3, 1, color)
      px(lx + 3, ey - 1, 2, 1, color)
      px(rx, ey - 2, 3, 1, color)
      px(rx - 1, ey - 1, 2, 1, color)
      return
    }
    if (style === 'sad') {
      px(lx, ey - 1, 2, 1, color)
      px(lx + 2, ey - 2, 2, 1, color)
      px(rx + 2, ey - 1, 2, 1, color)
      px(rx, ey - 2, 2, 1, color)
      return
    }
    if (style === 'disappointed') {
      px(lx, ey - 2, 4, 1, color)
      px(rx, ey - 2, 4, 1, color)
    }
    return
  }

  if (species === 'dog') {
    // Phase 1 PNG safety: keep brows below baked 4x2 cream bean brows (y=24..25 on non-angry frames)
    if (style === 'angry') {
      const topY = bodyFrame === 'angry' ? ey - 3 : ey - 2
      const innerY = topY + 1
      px(lx - 1, topY, 3, 2, color)
      px(lx + 2, innerY, 3, 2, color)
      px(rx + 2, topY, 3, 2, color)
      px(rx - 1, innerY, 3, 2, color)
      return
    }
    if (style === 'sad') {
      px(lx - 1, ey - 1, 3, 1, color)
      px(lx + 2, ey - 2, 2, 1, color)
      px(rx + 2, ey - 1, 3, 1, color)
      px(rx, ey - 2, 2, 1, color)
      return
    }
    if (style === 'disappointed') {
      px(lx - 1, ey - 2, 5, 1, color)
      px(rx, ey - 2, 5, 1, color)
    }
    return
  }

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
  openColor: string,
  pantExtended = false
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
  if (style === 'dog-smile') {
    // Cheerful Shiba upturned muzzle smile arc (distinct from cat 'w')
    px(mx - 3, my, 1, 2, outlineColor)
    px(mx + 4, my, 1, 2, outlineColor)
    px(mx - 2, my + 1, 1, 1, outlineColor)
    px(mx + 3, my + 1, 1, 1, outlineColor)
    px(mx - 2, my + 2, 6, 1, outlineColor)
    return
  }
  if (style === 'dog-pant') {
    // Happy Shiba panting smile with alternating 3px/4px protruding tongue
    px(mx - 3, my, 1, 1, outlineColor)
    px(mx + 4, my, 1, 1, outlineColor)
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 1, my + 1, 4, 2, openColor)
    px(mx, my + 3, 2, pantExtended ? 2 : 1, openColor)
    px(mx, my + 2, 1, 1, '#FFB5C2')
    return
  }
  if (style === 'dog-muzzle-o') {
    // Short philtrum under Shiba nose + puffy rounded small 'o'
    px(mx, my - 1, 2, 1, outlineColor)
    px(mx - 1, my, 4, 3, outlineColor)
    px(mx, my + 1, 2, 1, openColor)
    return
  }
  if (style === 'slime-o-jelly') {
    // Rounded translucent pink gel 'o' with white specular glint
    px(mx - 1, my, 4, 1, outlineColor)
    px(mx - 2, my + 1, 1, 2, outlineColor)
    px(mx + 3, my + 1, 1, 2, outlineColor)
    px(mx - 1, my + 3, 4, 1, outlineColor)
    px(mx - 1, my + 1, 4, 2, openColor)
    px(mx - 1, my + 1, 1, 1, '#FFFFFF')
    return
  }
  if (style === 'slime-wavy') {
    // Undulating gel squiggle '~' for wobble/disappointed/poke reactions
    px(mx - 3, my + 1, 1, 1, outlineColor)
    px(mx - 2, my, 2, 1, outlineColor)
    px(mx, my + 1, 2, 1, outlineColor)
    px(mx + 2, my + 2, 2, 1, outlineColor)
    px(mx + 4, my + 1, 1, 1, outlineColor)
    return
  }
  if (style === 'slime-grin') {
    // Wide curved translucent crescent grin with glossy white highlight
    px(mx - 3, my, 8, 1, outlineColor)
    px(mx - 3, my + 1, 1, 1, outlineColor)
    px(mx + 4, my + 1, 1, 1, outlineColor)
    px(mx - 2, my + 2, 1, 1, outlineColor)
    px(mx + 3, my + 2, 1, 1, outlineColor)
    px(mx - 1, my + 3, 4, 1, outlineColor)
    px(mx - 2, my + 1, 6, 1, openColor)
    px(mx - 1, my + 2, 4, 1, openColor)
    px(mx - 1, my + 1, 1, 1, '#FFFFFF')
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
