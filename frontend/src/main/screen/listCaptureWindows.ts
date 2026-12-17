import type { CaptureWindowInfo } from '../../shared/electronIpcContract'
import type { ThumbnailSize } from './resolveThumbnailSize'
import type { ScreenCaptureDesktopCapturerPort } from './screenCapturePorts'

export const CAPTURE_WINDOW_PICKER_THUMBNAIL_SIZE: ThumbnailSize = {
  width: 96,
  height: 64
}

const PICKER_THUMBNAIL_JPEG_QUALITY = 75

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
    .map((source) => {
      let thumbnail: string
      if (typeof source.thumbnail.toJPEG === 'function') {
        const jpegBuffer = source.thumbnail.toJPEG(PICKER_THUMBNAIL_JPEG_QUALITY)
        thumbnail =
          jpegBuffer && jpegBuffer.length > 0
            ? `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`
            : source.thumbnail.toDataURL()
      } else {
        thumbnail = source.thumbnail.toDataURL()
      }
      return {
        id: source.id,
        title: source.name,
        thumbnail
      }
    })
}
