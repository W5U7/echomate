import { PIXEL_PET_GRID_SIZE, type PixelRect } from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PetBubbleAnchor, PetInteractiveBounds } from '@renderer/pet/rendererContract'

export const PIXEL_HIT_MASK_DILATION_RADIUS = 2
export const PIXEL_HIT_MASK_ALPHA_THRESHOLD = 128
export const PIXEL_VFX_HIT_MARGIN_CSS = 4
export const PIXEL_PET_SCALE_PIVOT_X = 32
export const PIXEL_PET_SCALE_PIVOT_Y = 60

export interface PixelPetHitTransform {
  offsetX: number
  offsetY: number
  scaleX: number
  scaleY: number
}

export interface PixelPetLayout {
  hostWidth: number
  hostHeight: number
  bubbleReservePx: number
  zoom: number
  spriteSizeCss: number
  spriteLeftCss: number
  spriteTopCss: number
}

export function computePixelPetLayout(
  hostWidth: number,
  hostHeight: number,
  variant: 'pet' | 'preview'
): PixelPetLayout {
  const safeW = Math.max(1, hostWidth)
  const safeH = Math.max(1, hostHeight)

  if (variant === 'preview') {
    const zoom = Math.max(2, Math.floor((Math.min(safeW, safeH) * 0.72) / PIXEL_PET_GRID_SIZE))
    const spriteSizeCss = PIXEL_PET_GRID_SIZE * zoom
    return {
      hostWidth: safeW,
      hostHeight: safeH,
      bubbleReservePx: 0,
      zoom,
      spriteSizeCss,
      spriteLeftCss: Math.round((safeW - spriteSizeCss) / 2),
      spriteTopCss: Math.round((safeH - spriteSizeCss) / 2)
    }
  }

  const bubbleReservePx = Math.round(safeH * 0.29)
  const availableHeight = Math.max(1, safeH - bubbleReservePx)
  const zoom = Math.max(
    1,
    Math.floor((Math.min(safeW, availableHeight) * 0.82) / PIXEL_PET_GRID_SIZE)
  )
  const spriteSizeCss = PIXEL_PET_GRID_SIZE * zoom
  const bottomMarginPx = Math.max(4, Math.round(safeH * 0.03))
  const spriteTopCss = Math.max(bubbleReservePx, Math.round(safeH - bottomMarginPx - spriteSizeCss))

  return {
    hostWidth: safeW,
    hostHeight: safeH,
    bubbleReservePx,
    zoom,
    spriteSizeCss,
    spriteLeftCss: Math.round((safeW - spriteSizeCss) / 2),
    spriteTopCss
  }
}

export function buildMaskFromSilhouetteRect(rect: PixelRect): Uint8Array {
  const mask = new Uint8Array(PIXEL_PET_GRID_SIZE * PIXEL_PET_GRID_SIZE)
  const minX = clampGrid(rect.left)
  const maxX = clampGrid(rect.right)
  const minY = clampGrid(rect.top)
  const maxY = clampGrid(rect.bottom)

  for (let y = minY; y <= maxY; y += 1) {
    const rowOffset = y * PIXEL_PET_GRID_SIZE
    for (let x = minX; x <= maxX; x += 1) {
      mask[rowOffset + x] = 1
    }
  }
  return mask
}

export function buildMaskFromRgbaAlpha(
  rgba: Uint8ClampedArray,
  gridSize: number = PIXEL_PET_GRID_SIZE,
  alphaThreshold: number = PIXEL_HIT_MASK_ALPHA_THRESHOLD
): { mask: Uint8Array; topNonEmptyRow: number } {
  const mask = new Uint8Array(gridSize * gridSize)
  let topNonEmptyRow = gridSize - 1
  for (let y = 0; y < gridSize; y += 1) {
    const rowOffset = y * gridSize
    for (let x = 0; x < gridSize; x += 1) {
      const alpha = rgba[(rowOffset + x) * 4 + 3]
      if (alpha >= alphaThreshold) {
        mask[rowOffset + x] = 1
        if (y < topNonEmptyRow) topNonEmptyRow = y
      }
    }
  }
  return { mask, topNonEmptyRow }
}

export function dilatePixelMask(
  source: Uint8Array,
  radius: number = PIXEL_HIT_MASK_DILATION_RADIUS,
  gridSize: number = PIXEL_PET_GRID_SIZE
): Uint8Array {
  const out = new Uint8Array(gridSize * gridSize)
  const r2 = radius * radius

  for (let y = 0; y < gridSize; y += 1) {
    const rowOffset = y * gridSize
    for (let x = 0; x < gridSize; x += 1) {
      if (source[rowOffset + x] === 0) continue
      const minY = Math.max(0, y - radius)
      const maxY = Math.min(gridSize - 1, y + radius)
      const minX = Math.max(0, x - radius)
      const maxX = Math.min(gridSize - 1, x + radius)
      for (let ny = minY; ny <= maxY; ny += 1) {
        const dy = ny - y
        const nyOffset = ny * gridSize
        for (let nx = minX; nx <= maxX; nx += 1) {
          const dx = nx - x
          if (dx * dx + dy * dy <= r2) {
            out[nyOffset + nx] = 1
          }
        }
      }
    }
  }
  return out
}

/**
 * Inverse-projects a viewport client coordinate into integer 64x64 sprite grid coordinates,
 * accurately undoing active squash/stretch and body offset transforms around pivot (32, 60).
 */
export function mapClientPointToSpriteGrid(
  clientX: number,
  clientY: number,
  layout: PixelPetLayout,
  transform?: PixelPetHitTransform
): { gridX: number; gridY: number } {
  const localX = clientX - layout.spriteLeftCss
  const localY = clientY - layout.spriteTopCss

  let rawGridX = localX / layout.zoom
  let rawGridY = localY / layout.zoom

  if (transform) {
    const safeScaleX = Math.abs(transform.scaleX) > 1e-4 ? transform.scaleX : 1
    const safeScaleY = Math.abs(transform.scaleY) > 1e-4 ? transform.scaleY : 1
    rawGridX =
      PIXEL_PET_SCALE_PIVOT_X +
      (rawGridX - PIXEL_PET_SCALE_PIVOT_X) / safeScaleX -
      transform.offsetX
    rawGridY =
      PIXEL_PET_SCALE_PIVOT_Y +
      (rawGridY - PIXEL_PET_SCALE_PIVOT_Y) / safeScaleY -
      transform.offsetY
  }

  return {
    gridX: Math.floor(rawGridX),
    gridY: Math.floor(rawGridY)
  }
}

export function hitTestPixelPet(
  clientX: number,
  clientY: number,
  layout: PixelPetLayout,
  dilatedMask: Uint8Array,
  activeVfxRects: readonly PixelRect[] = [],
  transform?: PixelPetHitTransform
): boolean {
  const { gridX, gridY } = mapClientPointToSpriteGrid(clientX, clientY, layout, transform)

  if (
    gridX >= 0 &&
    gridX < PIXEL_PET_GRID_SIZE &&
    gridY >= 0 &&
    gridY < PIXEL_PET_GRID_SIZE &&
    dilatedMask[gridY * PIXEL_PET_GRID_SIZE + gridX] === 1
  ) {
    return true
  }

  for (const rect of activeVfxRects) {
    const leftCss = layout.spriteLeftCss + rect.left * layout.zoom - PIXEL_VFX_HIT_MARGIN_CSS
    const topCss = layout.spriteTopCss + rect.top * layout.zoom - PIXEL_VFX_HIT_MARGIN_CSS
    const rightCss =
      layout.spriteLeftCss + (rect.right + 1) * layout.zoom + PIXEL_VFX_HIT_MARGIN_CSS
    const bottomCss =
      layout.spriteTopCss + (rect.bottom + 1) * layout.zoom + PIXEL_VFX_HIT_MARGIN_CSS
    if (clientX >= leftCss && clientX <= rightCss && clientY >= topCss && clientY <= bottomCss) {
      return true
    }
  }

  return false
}

/**
 * Projects a sprite's base top non-empty row through the frame's clamped (offset, scale) transform
 * around the bottom-center squash/stretch pivot, returning an integer row in [0..63].
 */
export function computeTransformedTopRow(
  baseTopRow: number,
  transform?: PixelPetHitTransform
): number {
  if (!transform) return clampGrid(baseTopRow)
  const projected =
    PIXEL_PET_SCALE_PIVOT_Y +
    (baseTopRow + transform.offsetY - PIXEL_PET_SCALE_PIVOT_Y) * transform.scaleY
  return clampGrid(projected)
}

export function computePixelInteractiveBounds(
  layout: PixelPetLayout,
  silhouette: PixelRect,
  faceYShift?: number,
  transform?: PixelPetHitTransform,
  faceXShift?: number
): PetInteractiveBounds {
  const gridLeft = silhouette.left - PIXEL_HIT_MASK_DILATION_RADIUS
  const gridRight = silhouette.right + 1 + PIXEL_HIT_MASK_DILATION_RADIUS
  const gridTop = silhouette.top - PIXEL_HIT_MASK_DILATION_RADIUS
  const gridBottom = silhouette.bottom + 1 + PIXEL_HIT_MASK_DILATION_RADIUS

  const projectX = (gx: number): number => {
    if (!transform) return layout.spriteLeftCss + gx * layout.zoom
    return (
      layout.spriteLeftCss +
      (PIXEL_PET_SCALE_PIVOT_X +
        (gx + transform.offsetX - PIXEL_PET_SCALE_PIVOT_X) * transform.scaleX) *
        layout.zoom
    )
  }
  const projectY = (gy: number): number => {
    if (!transform) return layout.spriteTopCss + gy * layout.zoom
    return (
      layout.spriteTopCss +
      (PIXEL_PET_SCALE_PIVOT_Y +
        (gy + transform.offsetY - PIXEL_PET_SCALE_PIVOT_Y) * transform.scaleY) *
        layout.zoom
    )
  }

  return {
    kind: 'rect',
    left: projectX(gridLeft),
    top: projectY(gridTop),
    right: projectX(gridRight),
    bottom: projectY(gridBottom),
    gridLeft,
    gridRight,
    gridTop,
    gridBottom,
    ...(faceXShift !== undefined ? { faceXShift } : {}),
    ...(faceYShift !== undefined ? { faceYShift } : {})
  }
}

export function computePixelPetBubbleAnchor(
  layout: PixelPetLayout,
  topNonEmptyRow: number,
  extraClearancePx = 0
): PetBubbleAnchor {
  const headTopPx = Math.round(layout.spriteTopCss + clampGrid(topNonEmptyRow) * layout.zoom)
  const clearanceMargin = 8 + Math.max(0, Math.round(extraClearancePx))
  const safeBottom = Math.min(headTopPx - 4, Math.max(24, headTopPx - clearanceMargin))
  return {
    centerXRatio: 0.5,
    headTopPx,
    maxBubbleBottomPx: Math.max(20, safeBottom)
  }
}

function clampGrid(value: number): number {
  return Math.max(0, Math.min(PIXEL_PET_GRID_SIZE - 1, Math.round(value)))
}
