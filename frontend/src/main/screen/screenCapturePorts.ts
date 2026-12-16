import type { ThumbnailSize } from './resolveThumbnailSize'

export type ScreenCaptureThumbnail = {
  isEmpty(): boolean
  getSize(): ThumbnailSize
  toDataURL(): string
  resize?(options: {
    width?: number
    height?: number
    quality?: 'good' | 'better' | 'best'
  }): ScreenCaptureThumbnail
  toBitmap?(): Uint8Array
  toPNG?(): Uint8Array
  toJPEG?(quality: number): Uint8Array
}

export type ScreenCaptureSource = {
  id: string
  display_id: string
  name: string
  thumbnail: ScreenCaptureThumbnail
}

export type ScreenCaptureSourceOptions = {
  types: Array<'screen' | 'window'>
  thumbnailSize: ThumbnailSize
  fetchWindowIcons: boolean
}

export interface ScreenCaptureDesktopCapturerPort {
  getSources(options: ScreenCaptureSourceOptions): Promise<readonly ScreenCaptureSource[]>
}
