import type { ThumbnailSize } from './resolveThumbnailSize'

export type ScreenCaptureSource = {
  id: string
  display_id: string
  name: string
  thumbnail: {
    isEmpty(): boolean
    getSize(): ThumbnailSize
    toDataURL(): string
    toJPEG?(quality: number): Buffer
  }
}

export type ScreenCaptureSourceOptions = {
  types: Array<'screen' | 'window'>
  thumbnailSize: ThumbnailSize
  fetchWindowIcons: boolean
}

export interface ScreenCaptureDesktopCapturerPort {
  getSources(options: ScreenCaptureSourceOptions): Promise<readonly ScreenCaptureSource[]>
}
