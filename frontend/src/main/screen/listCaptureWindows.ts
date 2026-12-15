import type { CaptureWindowInfo } from '../../shared/electronIpcContract'
import type { ThumbnailSize } from './resolveThumbnailSize'
import type { ScreenCaptureDesktopCapturerPort } from './screenCapturePorts'

export const CAPTURE_WINDOW_PICKER_THUMBNAIL_SIZE: ThumbnailSize = {
  width: 320,
  height: 200
}

export type ListCaptureWindowsOptions = {
  desktopCapturer: ScreenCaptureDesktopCapturerPort
  selfSourceIds: readonly string[]
  thumbnailSize?: ThumbnailSize
}

export async function listCaptureWindows({
  desktopCapturer,
  selfSourceIds,
  thumbnailSize = CAPTURE_WINDOW_PICKER_THUMBNAIL_SIZE
}: ListCaptureWindowsOptions): Promise<CaptureWindowInfo[]> {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize,
    fetchWindowIcons: false
  })
  const selfSourceIdSet = new Set(selfSourceIds)

  return sources
    .filter((source) => !selfSourceIdSet.has(source.id) && !source.thumbnail.isEmpty())
    .map((source) => ({
      id: source.id,
      title: source.name,
      thumbnail: source.thumbnail.toDataURL()
    }))
}
