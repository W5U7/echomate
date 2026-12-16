import type { PetInteractiveBounds } from '@renderer/pet/rendererContract'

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
}

export function resolveBoundsRect(
  bounds: PetInteractiveBounds | null | undefined,
  viewportWidth: number,
  viewportHeight: number
): RectBounds | null {
  if (!bounds) return null
  if (bounds.kind === 'rect') {
    return {
      left: bounds.left,
      top: bounds.top,
      right: bounds.right,
      bottom: bounds.bottom
    }
  }
  const cx = viewportWidth * bounds.centerXRatio
  const cy = viewportHeight * bounds.centerYRatio
  const rx = viewportWidth * bounds.radiusXRatio
  const ry = viewportHeight * bounds.radiusYRatio
  return {
    left: cx - rx,
    top: cy - ry,
    right: cx + rx,
    bottom: cy + ry
  }
}

export function isPointInHeadZone(clientX: number, clientY: number, rect: RectBounds): boolean {
  const height = rect.bottom - rect.top
  if (height <= 0 || rect.right <= rect.left) return false
  const headBottom = rect.top + height * PET_HEAD_ZONE_RATIO
  return (
    clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= headBottom
  )
}

export function computeNormalizedLookVector(
  clientX: number,
  clientY: number,
  rect: RectBounds
): { dx: number; dy: number } {
  const cx = (rect.left + rect.right) / 2
  const cy = rect.top + (rect.bottom - rect.top) * 0.42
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
  private lastPokeAtMs = -Infinity
  private pokeCombo = 0

  private lastHeadpatAtMs = -Infinity
  private strokeWindowStartMs = -Infinity
  private strokeAccumPx = 0
  private lastHeadX: number | null = null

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
    nowMs: number
  ): { headpatTriggered: boolean; look: { dx: number; dy: number } | null } {
    if (!rect) {
      this.resetHeadStroke()
      return { headpatTriggered: false, look: null }
    }

    const look = computeNormalizedLookVector(clientX, clientY, rect)
    if (!isPointInHeadZone(clientX, clientY, rect)) {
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

    if (this.strokeAccumPx >= PET_HEADPAT_STROKE_THRESHOLD_PX) {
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
