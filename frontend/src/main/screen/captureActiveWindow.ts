import type { WindowCaptureResult } from '../../shared/electronIpcContract'
import { SCREEN_CAPTURE_MAX_HEIGHT, SCREEN_CAPTURE_MAX_WIDTH } from './resolveThumbnailSize'
import type { ScreenCaptureSource } from './screenCapturePorts'

export const WINDOW_CAPTURE_THUMBNAIL_SIZE = {
  width: SCREEN_CAPTURE_MAX_WIDTH,
  height: SCREEN_CAPTURE_MAX_HEIGHT
} as const

export type CaptureActiveWindowOptions = {
  source: ScreenCaptureSource
  now?: () => Date
}

export function captureActiveWindow({
  source,
  now = () => new Date()
}: CaptureActiveWindowOptions): WindowCaptureResult {
  if (source.thumbnail.isEmpty()) {
    throw new Error('无法截取当前窗口')
  }

  const size = source.thumbnail.getSize()
  return {
    dataUrl: source.thumbnail.toDataURL(),
    width: size.width,
    height: size.height,
    sourceName: source.name,
    capturedAt: now().toISOString()
  }
}
