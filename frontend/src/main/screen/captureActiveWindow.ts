import type { WindowCaptureResult } from '../../shared/electronIpcContract'
import { SCREEN_CAPTURE_MAX_HEIGHT, SCREEN_CAPTURE_MAX_WIDTH } from './resolveThumbnailSize'
import type { ScreenCaptureSource } from './screenCapturePorts'

export const WINDOW_CAPTURE_THUMBNAIL_SIZE = {
  width: SCREEN_CAPTURE_MAX_WIDTH,
  height: SCREEN_CAPTURE_MAX_HEIGHT
} as const

export const WINDOW_CAPTURE_JPEG_QUALITY = 85

export type CaptureActiveWindowOptions = {
  source: ScreenCaptureSource
  now?: () => Date
}

function encodeThumbnailDataUrl(thumbnail: ScreenCaptureSource['thumbnail']): string {
  if (typeof thumbnail.toJPEG === 'function') {
    const jpegBuffer = thumbnail.toJPEG(WINDOW_CAPTURE_JPEG_QUALITY)
    if (jpegBuffer && jpegBuffer.length > 0) {
      return `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`
    }
  }
  return thumbnail.toDataURL()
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
    dataUrl: encodeThumbnailDataUrl(source.thumbnail),
    width: size.width,
    height: size.height,
    sourceName: source.name,
    capturedAt: now().toISOString()
  }
}
