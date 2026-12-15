import type {
  CaptureAllowedWindowResult,
  ScreenObservationCaptureSettings
} from '../../shared/electronIpcContract'
import { captureActiveWindow, WINDOW_CAPTURE_THUMBNAIL_SIZE } from './captureActiveWindow'
import { desktopCaptureSourceMatchesWindowHandle } from './foregroundWindow'
import { resolveCaptureDecision } from './resolveCaptureDecision'
import type { ScreenCaptureDesktopCapturerPort } from './screenCapturePorts'

export type {
  ScreenCaptureDesktopCapturerPort,
  ScreenCaptureSource,
  ScreenCaptureSourceOptions
} from './screenCapturePorts'

export type CaptureSettingsContext = {
  settings: ScreenObservationCaptureSettings
  observationSessionId: string
}

export type CaptureAllowedWindowDependencies = {
  desktopCapturer: ScreenCaptureDesktopCapturerPort
  getCaptureContext: () => CaptureSettingsContext
  getSelfSourceIds: () => readonly string[]
  getForegroundWindowHandle: () => Promise<string | null>
  now?: () => Date
}

export async function captureAllowedWindow({
  desktopCapturer,
  getCaptureContext,
  getSelfSourceIds,
  getForegroundWindowHandle,
  now = () => new Date()
}: CaptureAllowedWindowDependencies): Promise<CaptureAllowedWindowResult> {
  const context = getCaptureContext()
  const { settings } = context
  const selfSourceIds = getSelfSourceIds()

  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: WINDOW_CAPTURE_THUMBNAIL_SIZE,
    fetchWindowIcons: false
  })

  if (captureContextChanged(context, getCaptureContext())) {
    return { kind: 'skipped', reason: 'capture_settings_changed' }
  }

  let foregroundWindowHandle: string | null = null
  if (settings.mode === 'follow_foreground') {
    try {
      foregroundWindowHandle = await getForegroundWindowHandle()
    } catch {
      foregroundWindowHandle = null
    }
  }

  const windows = sources.map((source) => ({
    id: source.id,
    hasUsableThumbnail: !source.thumbnail.isEmpty(),
    isActive:
      foregroundWindowHandle !== null &&
      desktopCaptureSourceMatchesWindowHandle(source.id, foregroundWindowHandle)
  }))

  if (captureContextChanged(context, getCaptureContext())) {
    return { kind: 'skipped', reason: 'capture_settings_changed' }
  }

  const decision = resolveCaptureDecision({
    ...settings,
    windows,
    selfSourceIds
  })

  if (decision.kind === 'skip') {
    return { kind: 'skipped', reason: decision.reason }
  }

  const source = sources.find((candidate) => candidate.id === decision.sourceId)
  if (!source) throw new Error('无法截取当前窗口')

  const captured = captureActiveWindow({ source, now })
  return {
    kind: 'captured',
    captureSessionId: context.observationSessionId,
    ...captured
  }
}

function captureContextChanged(
  before: CaptureSettingsContext,
  after: CaptureSettingsContext
): boolean {
  return before.observationSessionId !== after.observationSessionId
}
