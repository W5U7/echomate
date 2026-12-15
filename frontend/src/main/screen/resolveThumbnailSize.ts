export const SCREEN_CAPTURE_MAX_WIDTH = 1920
export const SCREEN_CAPTURE_MAX_HEIGHT = 1080

export type ThumbnailSize = {
  width: number
  height: number
}

export function resolveThumbnailSize(width: number, height: number): ThumbnailSize {
  const safeWidth = Math.max(1, Math.round(width))
  const safeHeight = Math.max(1, Math.round(height))
  const scale = Math.min(
    1,
    SCREEN_CAPTURE_MAX_WIDTH / safeWidth,
    SCREEN_CAPTURE_MAX_HEIGHT / safeHeight
  )

  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale))
  }
}
