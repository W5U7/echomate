import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import { PIXEL_HIT_MASK_DILATION_RADIUS } from '@renderer/pet/pixel/pixelPetHitMask'
import {
  SPECIES_GESTURE_PROFILES,
  getSpeciesGestureProfile,
  resolveSpeciesHitZone,
  type SpeciesGestureProfile
} from '@renderer/pet/pixel/speciesGestureProfile'
import type { PetBodyHitZone, PetInteractiveBounds } from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

export {
  SPECIES_GESTURE_PROFILES,
  getSpeciesGestureProfile,
  resolveSpeciesHitZone,
  type SpeciesGestureProfile
}

export const PET_DRAG_THRESHOLD_PX = 4
export const PET_POKE_COMBO_WINDOW_MS = 3000
export const PET_HEADPAT_STROKE_THRESHOLD_PX = 28
export const PET_HEADPAT_STROKE_WINDOW_MS = 900
export const PET_HEADPAT_COOLDOWN_MS = 360
export const PET_HEAD_ZONE_RATIO = 0.42

export interface RectBounds {
  left: number
  top: number
  right: number
  bottom: number
  gridLeft?: number
  gridRight?: number
  gridTop?: number
  gridBottom?: number
  faceXShift?: number
  faceYShift?: number
}

export function resolveBoundsRect(
  bounds: PetInteractiveBounds | null | undefined
): RectBounds | null {
  if (!bounds) return null
  return {
    left: bounds.left,
    top: bounds.top,
    right: bounds.right,
    bottom: bounds.bottom,
    gridLeft: bounds.gridLeft,
    gridRight: bounds.gridRight,
    gridTop: bounds.gridTop,
    gridBottom: bounds.gridBottom,
    faceXShift: bounds.faceXShift,
    faceYShift: bounds.faceYShift
  }
}

function resolveSpeciesVerticalRatios(
  rect: RectBounds,
  style?: PixelPetStyle
): { headTopRatio: number; headBottomRatio: number; lookCenterRatio: number } {
  if (!style) {
    return {
      headTopRatio: 0,
      headBottomRatio: PET_HEAD_ZONE_RATIO,
      lookCenterRatio: PET_HEAD_ZONE_RATIO
    }
  }

  const profile = getSpeciesGestureProfile(style)
  let gridTop = rect.gridTop
  let gridBottom = rect.gridBottom
  if (
    gridTop === undefined ||
    gridBottom === undefined ||
    !Number.isFinite(gridTop) ||
    !Number.isFinite(gridBottom) ||
    gridBottom <= gridTop
  ) {
    const silhouette = getPixelPetManifest(style).silhouetteByFrame.normal_0
    gridTop = silhouette.top - PIXEL_HIT_MASK_DILATION_RADIUS
    gridBottom = silhouette.bottom + 1 + PIXEL_HIT_MASK_DILATION_RADIUS
  }

  const span = gridBottom - gridTop
  const yShift =
    rect.faceYShift !== undefined && Number.isFinite(rect.faceYShift) ? rect.faceYShift : 0

  return {
    headTopRatio: clamp((profile.headZoneGridTop + yShift - gridTop) / span, 0, 1),
    headBottomRatio: clamp((profile.headZoneGridBottom + yShift - gridTop) / span, 0, 1),
    lookCenterRatio: clamp((profile.lookCenterGridY + yShift - gridTop) / span, 0, 1)
  }
}

export function isPointInHeadZone(
  clientX: number,
  clientY: number,
  rect: RectBounds,
  style?: PixelPetStyle
): boolean {
  const height = rect.bottom - rect.top
  if (height <= 0 || rect.right <= rect.left) return false
  const { headTopRatio, headBottomRatio } = resolveSpeciesVerticalRatios(rect, style)
  if (headBottomRatio <= headTopRatio) return false
  const headTop = rect.top + height * headTopRatio
  const headBottom = rect.top + height * headBottomRatio
  return (
    clientX >= rect.left && clientX <= rect.right && clientY >= headTop && clientY <= headBottom
  )
}

/**
 * Projects a client pointer coordinate inside InteractiveBounds into normalized 64x64 sprite grid
 * coordinates and resolves which of the 4 species anatomical hit zones was touched.
 */
export function resolvePointHitZone(
  clientX: number,
  clientY: number,
  rect: RectBounds | null,
  style?: PixelPetStyle
): PetBodyHitZone | null {
  if (!rect || !style) return null
  const width = rect.right - rect.left
  const height = rect.bottom - rect.top
  if (width <= 0 || height <= 0) return null
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
    return null
  }

  const silhouette = getPixelPetManifest(style).silhouetteByFrame.normal_0
  const gridLeft =
    rect.gridLeft !== undefined && Number.isFinite(rect.gridLeft)
      ? rect.gridLeft
      : silhouette.left - PIXEL_HIT_MASK_DILATION_RADIUS
  const gridRight =
    rect.gridRight !== undefined && Number.isFinite(rect.gridRight)
      ? rect.gridRight
      : silhouette.right + 1 + PIXEL_HIT_MASK_DILATION_RADIUS
  const gridTop =
    rect.gridTop !== undefined && Number.isFinite(rect.gridTop)
      ? rect.gridTop
      : silhouette.top - PIXEL_HIT_MASK_DILATION_RADIUS
  const gridBottom =
    rect.gridBottom !== undefined && Number.isFinite(rect.gridBottom)
      ? rect.gridBottom
      : silhouette.bottom + 1 + PIXEL_HIT_MASK_DILATION_RADIUS

  const gridX = gridLeft + ((clientX - rect.left) / width) * (gridRight - gridLeft)
  const gridY = gridTop + ((clientY - rect.top) / height) * (gridBottom - gridTop)
  return resolveSpeciesHitZone(style, Math.floor(gridX), Math.floor(gridY), {
    xShift: rect.faceXShift !== undefined && Number.isFinite(rect.faceXShift) ? rect.faceXShift : 0,
    yShift: rect.faceYShift !== undefined && Number.isFinite(rect.faceYShift) ? rect.faceYShift : 0
  })
}

export function computeNormalizedLookVector(
  clientX: number,
  clientY: number,
  rect: RectBounds,
  style?: PixelPetStyle
): { dx: number; dy: number } {
  const { lookCenterRatio } = resolveSpeciesVerticalRatios(rect, style)
  const cx = (rect.left + rect.right) / 2
  const cy = rect.top + (rect.bottom - rect.top) * lookCenterRatio
  const radiusX = Math.max(48, (rect.right - rect.left) * 0.75)
  const radiusY = Math.max(48, (rect.bottom - rect.top) * 0.75)
  return {
    dx: clamp((clientX - cx) / radiusX, -1, 1),
    dy: clamp((clientY - cy) / radiusY, -1, 1)
  }
}

export function hasExceededDragThreshold(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number
): boolean {
  const dx = currentX - startX
  const dy = currentY - startY
  return dx * dx + dy * dy > PET_DRAG_THRESHOLD_PX * PET_DRAG_THRESHOLD_PX
}

export class PetGestureTracker {
  private pixelStyle: PixelPetStyle | undefined
  private lastPokeAtMs = -Infinity
  private pokeCombo = 0

  private lastHeadpatAtMs = -Infinity
  private strokeWindowStartMs = -Infinity
  private strokeAccumPx = 0
  private lastHeadX: number | null = null

  constructor(pixelStyle?: PixelPetStyle) {
    this.pixelStyle = pixelStyle
  }

  getPixelStyle(): PixelPetStyle | undefined {
    return this.pixelStyle
  }

  setPixelStyle(style?: PixelPetStyle): void {
    if (this.pixelStyle === style) return
    this.pixelStyle = style
    this.resetAll()
  }

  recordPoke(nowMs: number): number {
    if (nowMs - this.lastPokeAtMs <= PET_POKE_COMBO_WINDOW_MS) {
      this.pokeCombo += 1
    } else {
      this.pokeCombo = 1
    }
    this.lastPokeAtMs = nowMs
    return this.pokeCombo
  }

  recordHoverMove(
    clientX: number,
    clientY: number,
    rect: RectBounds | null,
    nowMs: number,
    style?: PixelPetStyle
  ): { headpatTriggered: boolean; look: { dx: number; dy: number } | null } {
    if (style !== undefined) {
      if (this.pixelStyle === undefined) {
        this.pixelStyle = style
        this.resetHeadStroke()
      } else if (this.pixelStyle !== style) {
        this.setPixelStyle(style)
      }
    }

    if (!rect) {
      this.resetHeadStroke()
      return { headpatTriggered: false, look: null }
    }

    const effectiveStyle = this.pixelStyle
    const look = computeNormalizedLookVector(clientX, clientY, rect, effectiveStyle)
    if (!isPointInHeadZone(clientX, clientY, rect, effectiveStyle)) {
      this.resetHeadStroke()
      return { headpatTriggered: false, look }
    }

    if (nowMs - this.lastHeadpatAtMs < PET_HEADPAT_COOLDOWN_MS) {
      this.lastHeadX = clientX
      this.strokeAccumPx = 0
      this.strokeWindowStartMs = nowMs
      return { headpatTriggered: false, look }
    }

    if (
      this.lastHeadX === null ||
      nowMs - this.strokeWindowStartMs > PET_HEADPAT_STROKE_WINDOW_MS
    ) {
      this.strokeWindowStartMs = nowMs
      this.strokeAccumPx = 0
      this.lastHeadX = clientX
      return { headpatTriggered: false, look }
    }

    const deltaX = Math.abs(clientX - this.lastHeadX)
    this.lastHeadX = clientX
    // Ignore tiny jitter spikes and huge jumps
    if (deltaX >= 1 && deltaX <= 80) {
      this.strokeAccumPx += deltaX
    }

    const strokeThresholdPx = effectiveStyle
      ? getSpeciesGestureProfile(effectiveStyle).headpatStrokeThresholdPx
      : PET_HEADPAT_STROKE_THRESHOLD_PX

    if (this.strokeAccumPx >= strokeThresholdPx) {
      this.lastHeadpatAtMs = nowMs
      this.strokeAccumPx = 0
      this.strokeWindowStartMs = nowMs
      return { headpatTriggered: true, look }
    }

    return { headpatTriggered: false, look }
  }

  resetHeadStroke(): void {
    this.strokeAccumPx = 0
    this.lastHeadX = null
    this.strokeWindowStartMs = -Infinity
  }

  resetAll(): void {
    this.lastPokeAtMs = -Infinity
    this.pokeCombo = 0
    this.lastHeadpatAtMs = -Infinity
    this.resetHeadStroke()
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
