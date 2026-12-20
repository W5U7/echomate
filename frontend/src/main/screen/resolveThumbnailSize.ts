import {
  resolveScaledWindowDimensions,
  type DisplayScaleLookup,
  type WindowBounds
} from './foregroundWindow'

export const SCREEN_CAPTURE_MAX_WIDTH = 1280
export const SCREEN_CAPTURE_MAX_HEIGHT = 720
export const DIFF_THUMBNAIL_MAX_WIDTH = 128
export const DIFF_THUMBNAIL_MAX_HEIGHT = 72

export type ThumbnailSize = {
  width: number
  height: number
}

export function resolveThumbnailSize(
  width: number,
  height: number,
  maxWidth: number = SCREEN_CAPTURE_MAX_WIDTH,
  maxHeight: number = SCREEN_CAPTURE_MAX_HEIGHT
): ThumbnailSize {
  const safeWidth = Math.max(1, Math.round(Number.isFinite(width) ? width : maxWidth))
  const safeHeight = Math.max(1, Math.round(Number.isFinite(height) ? height : maxHeight))
  const safeMaxWidth = Math.max(1, Math.round(maxWidth))
  const safeMaxHeight = Math.max(1, Math.round(maxHeight))
  const scale = Math.min(1, safeMaxWidth / safeWidth, safeMaxHeight / safeHeight)

  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale))
  }
}

export function resolveDiffThumbnailSize(width: number, height: number): ThumbnailSize {
  return resolveThumbnailSize(width, height, DIFF_THUMBNAIL_MAX_WIDTH, DIFF_THUMBNAIL_MAX_HEIGHT)
}

export function resolveCaptureThumbnailSizeFromBounds(
  bounds: WindowBounds | null | undefined,
  displayLookup?: DisplayScaleLookup | null
): ThumbnailSize {
  const scaled = resolveScaledWindowDimensions(bounds, displayLookup)
  if (!scaled) {
    return {
      width: SCREEN_CAPTURE_MAX_WIDTH,
      height: SCREEN_CAPTURE_MAX_HEIGHT
    }
  }
  return resolveThumbnailSize(
    scaled.width,
    scaled.height,
    SCREEN_CAPTURE_MAX_WIDTH,
    SCREEN_CAPTURE_MAX_HEIGHT
  )
}
