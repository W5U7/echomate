import type {
  CaptureAllowedWindowResult,
  ScreenCaptureSkipReason,
  ScreenObservationCaptureSettings,
  ScreenObservationCaptureSkipReason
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
  isPaused?: () => boolean
  now?: () => Date
}

async function safeGetForegroundWindowHandle(
  getForegroundWindowHandle: () => Promise<string | null>
): Promise<string | null> {
  try {
    return await getForegroundWindowHandle()
  } catch (error) {
    console.warn('[Screen observation] failed to resolve foreground window handle', error)
    return null
  }
}

export async function captureAllowedWindow({
  desktopCapturer,
  getCaptureContext,
  getSelfSourceIds,
  getForegroundWindowHandle,
  isPaused,
  now = () => new Date()
}: CaptureAllowedWindowDependencies): Promise<CaptureAllowedWindowResult> {
  if (isPaused?.()) {
    return { kind: 'skipped', reason: 'observation_paused' }
  }

  const context = getCaptureContext()
  const { settings } = context
  const initialSelfSourceIds = getSelfSourceIds()

  // Pre-validate capture eligibility BEFORE invoking desktopCapturer.getSources() so we never
  // capture bitmaps of unauthorized windows when rules already dictate skipping.
  let foregroundWindowHandle: string | null = null
  if (settings.mode === 'pinned_window') {
    if (!settings.pinnedSourceId) {
      return { kind: 'skipped', reason: 'pinned_window_not_selected' }
    }
    if (initialSelfSourceIds.includes(settings.pinnedSourceId)) {
      return { kind: 'skipped', reason: 'pinned_window_unavailable' }
    }
  } else {
    if (settings.foregroundScope === 'allowlist' && settings.allowlist.length === 0) {
      return { kind: 'skipped', reason: 'active_window_not_allowed' }
    }

    foregroundWindowHandle = await safeGetForegroundWindowHandle(getForegroundWindowHandle)
    if (captureContextChanged(context, getCaptureContext())) {
      return { kind: 'skipped', reason: 'capture_settings_changed' }
    }
    if (!foregroundWindowHandle) {
      return { kind: 'skipped', reason: 'no_active_window' }
    }

    const activeHandle = foregroundWindowHandle
    if (
      initialSelfSourceIds.some((sourceId) =>
        desktopCaptureSourceMatchesWindowHandle(sourceId, activeHandle)
      )
    ) {
      return { kind: 'skipped', reason: 'no_active_window' }
    }

    if (
      settings.foregroundScope === 'allowlist' &&
      !settings.allowlist.some((sourceId) =>
        desktopCaptureSourceMatchesWindowHandle(sourceId, activeHandle)
      )
    ) {
      return { kind: 'skipped', reason: 'active_window_not_allowed' }
    }
  }

  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: WINDOW_CAPTURE_THUMBNAIL_SIZE,
    fetchWindowIcons: false
  })

  if (isPaused?.()) {
    return { kind: 'skipped', reason: 'observation_paused' }
  }

  if (captureContextChanged(context, getCaptureContext())) {
    return { kind: 'skipped', reason: 'capture_settings_changed' }
  }

  // Re-verify foreground handle after capture to eliminate TOCTOU window-switch races.
  if (settings.mode === 'follow_foreground') {
    const postCaptureHandle = await safeGetForegroundWindowHandle(getForegroundWindowHandle)
    if (captureContextChanged(context, getCaptureContext())) {
      return { kind: 'skipped', reason: 'capture_settings_changed' }
    }
    if (!postCaptureHandle || postCaptureHandle !== foregroundWindowHandle) {
      return { kind: 'skipped', reason: 'no_active_window' }
    }
  }

  const selfSourceIds = [...new Set([...initialSelfSourceIds, ...getSelfSourceIds()])]
  const windows = sources.map((source) => ({
    id: source.id,
    hasUsableThumbnail: !source.thumbnail.isEmpty(),
    isActive:
      foregroundWindowHandle !== null &&
      desktopCaptureSourceMatchesWindowHandle(source.id, foregroundWindowHandle),
    title: source.name
  }))

  const decision = resolveCaptureDecision({
    ...settings,
    windows,
    selfSourceIds
  })

  if (decision.kind === 'skip') {
    return {
      kind: 'skipped',
      reason: mapToLegacySkipReason(decision.reason, settings.mode)
    }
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

function mapToLegacySkipReason(
  reason: ScreenCaptureSkipReason,
  mode: ScreenObservationCaptureSettings['mode']
): ScreenObservationCaptureSkipReason {
  if (reason === 'pinned_window_not_selected') return 'pinned_window_not_selected'
  if (reason === 'active_window_not_allowed') return 'active_window_not_allowed'
  if (reason === 'capture_settings_changed') return 'capture_settings_changed'
  if (mode === 'pinned_window') return 'pinned_window_unavailable'
  return 'no_active_window'
}

function captureContextChanged(
  before: CaptureSettingsContext,
  after: CaptureSettingsContext
): boolean {
  return before.observationSessionId !== after.observationSessionId
}
