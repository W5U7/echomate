import type { CapturedRawFrame } from '@shared/electronIpcContract'

export const CURRENT_FRAME_BUDGET_BYTES = 350 * 1024
export const ANCHOR_FRAME_BUDGET_BYTES = 150 * 1024
export const DEFAULT_WEBP_QUALITY = 0.85
export const DEFAULT_JPEG_FALLBACK_QUALITY = 0.88

export type EncodedScreenFrame = {
  blob: Blob
  file: File
  mimeType: 'image/webp' | 'image/jpeg'
  byteLength: number
  width: number
  height: number
}

export type FrameEncodingAdapter = {
  encodeWithCanvas: (
    pngBytes: Uint8Array,
    width: number,
    height: number,
    mimeType: 'image/webp' | 'image/jpeg',
    quality: number
  ) => Promise<Blob>
}

export type EncodeScreenFrameOptions = {
  maxBytes?: number
  preferredQuality?: number
  filePrefix?: string
  adapter?: FrameEncodingAdapter
}

export async function encodeCapturedRawFrame(
  frame: CapturedRawFrame,
  options: EncodeScreenFrameOptions = {}
): Promise<EncodedScreenFrame> {
  assertCapturedRawFrame(frame)
  const maxBytes = options.maxBytes ?? CURRENT_FRAME_BUDGET_BYTES
  const preferredQuality = options.preferredQuality ?? DEFAULT_WEBP_QUALITY
  const filePrefix = options.filePrefix ?? 'screen-observation'
  const adapter = options.adapter ?? defaultCanvasEncodingAdapter

  const attempts: Array<{ mimeType: 'image/webp' | 'image/jpeg'; quality: number }> = [
    { mimeType: 'image/webp', quality: preferredQuality },
    { mimeType: 'image/webp', quality: Math.max(0.55, preferredQuality - 0.15) },
    { mimeType: 'image/webp', quality: 0.55 },
    { mimeType: 'image/jpeg', quality: DEFAULT_JPEG_FALLBACK_QUALITY },
    { mimeType: 'image/jpeg', quality: 0.78 },
    { mimeType: 'image/jpeg', quality: 0.65 }
  ]

  let smallest: { blob: Blob; mimeType: 'image/webp' | 'image/jpeg' } | null = null

  for (const attempt of attempts) {
    try {
      const blob = await adapter.encodeWithCanvas(
        frame.bytes,
        frame.width,
        frame.height,
        attempt.mimeType,
        attempt.quality
      )
      if (!blob || blob.size === 0) continue
      const actualMime =
        blob.type === 'image/webp' || blob.type === 'image/jpeg' ? blob.type : attempt.mimeType
      if (!smallest || blob.size < smallest.blob.size) {
        smallest = { blob, mimeType: actualMime }
      }
      if (blob.size <= maxBytes) {
        return finalizeEncodedFrame(blob, actualMime, frame, filePrefix)
      }
    } catch {
      // Fall through to next quality / JPEG fallback
    }
  }

  if (smallest && smallest.blob.size <= maxBytes) {
    return finalizeEncodedFrame(smallest.blob, smallest.mimeType, frame, filePrefix)
  }

  throw new Error(`SCREEN_FRAME_EXCEEDS_BUDGET:${smallest ? smallest.blob.size : 0}>${maxBytes}`)
}

function finalizeEncodedFrame(
  blob: Blob,
  mimeType: 'image/webp' | 'image/jpeg',
  frame: CapturedRawFrame,
  filePrefix: string
): EncodedScreenFrame {
  const ext = mimeType === 'image/webp' ? 'webp' : 'jpg'
  const file = new File([blob], `${filePrefix}-${Date.now()}.${ext}`, { type: mimeType })
  return {
    blob,
    file,
    mimeType,
    byteLength: blob.size,
    width: frame.width,
    height: frame.height
  }
}

function assertCapturedRawFrame(frame: CapturedRawFrame): void {
  if (frame.pixelFormat !== 'png') {
    throw new Error(`UNSUPPORTED_RAW_FRAME_FORMAT:${String(frame.pixelFormat)}`)
  }
  if (!(frame.bytes instanceof Uint8Array) || frame.bytes.byteLength === 0) {
    throw new Error('EMPTY_RAW_FRAME_BYTES')
  }
  if (!Number.isFinite(frame.width) || frame.width <= 0) {
    throw new Error('INVALID_RAW_FRAME_WIDTH')
  }
  if (!Number.isFinite(frame.height) || frame.height <= 0) {
    throw new Error('INVALID_RAW_FRAME_HEIGHT')
  }
}

const defaultCanvasEncodingAdapter: FrameEncodingAdapter = {
  async encodeWithCanvas(pngBytes, width, height, mimeType, quality) {
    if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
      throw new Error('OFFSCREEN_CANVAS_UNAVAILABLE')
    }
    const copy = new Uint8Array(pngBytes.byteLength)
    copy.set(pngBytes)
    const sourceBlob = new Blob([copy], { type: 'image/png' })
    const bitmap = await createImageBitmap(sourceBlob)
    try {
      const targetWidth = Math.max(1, Math.round(bitmap.width || width))
      const targetHeight = Math.max(1, Math.round(bitmap.height || height))
      const canvas = new OffscreenCanvas(targetWidth, targetHeight)
      const context = canvas.getContext('2d')
      if (!context) {
        throw new Error('OFFSCREEN_CANVAS_2D_UNAVAILABLE')
      }
      context.drawImage(bitmap, 0, 0, targetWidth, targetHeight)
      return await canvas.convertToBlob({ type: mimeType, quality })
    } finally {
      bitmap.close()
    }
  }
}
