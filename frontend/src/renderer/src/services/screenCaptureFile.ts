import type { ScreenObservationUploadMetadata } from '@renderer/types/screenObservationContract'
import type { CaptureAllowedWindowResult, WindowCaptureResult } from '@shared/electronIpcContract'

type CapturedScreenObservationWindow = Extract<CaptureAllowedWindowResult, { kind: 'captured' }>

export interface ScreenObservationUploadFile {
  file: File
  metadata: ScreenObservationUploadMetadata
}

export function buildScreenObservationUploadFile(
  capture: CapturedScreenObservationWindow
): ScreenObservationUploadFile {
  assertWindowCaptureResult(capture)
  const blob = dataUrlToBlob(capture.dataUrl)
  const extension = imageExtensionFromMimeType(blob.type)
  return {
    file: new File([blob], `screen-observation-${Date.now()}.${extension}`, { type: blob.type }),
    metadata: buildScreenObservationUploadMetadata(capture)
  }
}

export function buildScreenObservationUploadMetadata(
  capture: CapturedScreenObservationWindow
): ScreenObservationUploadMetadata {
  const normalizedSourceName = capture.sourceName.trim()
    ? capture.sourceName.trim().slice(0, 120)
    : '未命名窗口'
  return {
    source_name: normalizedSourceName,
    captured_at: capture.capturedAt,
    width: capture.width,
    height: capture.height,
    capture_session_id: capture.captureSessionId
  }
}

function assertWindowCaptureResult(capture: WindowCaptureResult): void {
  if (!capture.dataUrl || typeof capture.dataUrl !== 'string') {
    throw new Error('截图数据无效')
  }
  if (!Number.isFinite(capture.width) || capture.width <= 0) {
    throw new Error('截图宽度无效')
  }
  if (!Number.isFinite(capture.height) || capture.height <= 0) {
    throw new Error('截图高度无效')
  }
  if (typeof capture.sourceName !== 'string') {
    throw new Error('截图来源无效')
  }
  if (!capture.capturedAt || Number.isNaN(Date.parse(capture.capturedAt))) {
    throw new Error('截图捕获时间无效')
  }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [metadata, encoded] = dataUrl.split(',', 2)
  if (!metadata || !encoded) {
    throw new Error('截图数据无效')
  }

  const mimeTypeMatch = /^data:([^;]+);base64$/i.exec(metadata)
  if (!mimeTypeMatch) {
    throw new Error('截图 MIME 类型无效')
  }

  const mimeType = mimeTypeMatch[1]
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new Blob([bytes], { type: mimeType })
}

function imageExtensionFromMimeType(mimeType: string): 'png' | 'jpg' | 'webp' {
  if (mimeType === 'image/png') return 'png'
  if (mimeType === 'image/jpeg') return 'jpg'
  if (mimeType === 'image/webp') return 'webp'
  throw new Error(`不支持的截图类型：${mimeType}`)
}
