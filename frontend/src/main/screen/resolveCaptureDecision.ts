import type {
  ScreenObservationCanonicalCaptureMode,
  ScreenObservationCaptureSkipReason,
  ScreenObservationForegroundScope
} from '../../shared/electronIpcContract'

export type CaptureDecision =
  | { kind: 'capture'; sourceId: string }
  | {
      kind: 'skip'
      reason: Exclude<ScreenObservationCaptureSkipReason, 'capture_settings_changed'>
    }

export type CaptureWindowCandidate = {
  id: string
  hasUsableThumbnail: boolean
  isActive: boolean
}

export type ResolveCaptureDecisionOptions = {
  mode: ScreenObservationCanonicalCaptureMode
  foregroundScope: ScreenObservationForegroundScope
  pinnedSourceId: string | null
  allowlist: readonly string[]
  windows: readonly CaptureWindowCandidate[]
  selfSourceIds: readonly string[]
}

export function resolveCaptureDecision(options: ResolveCaptureDecisionOptions): CaptureDecision {
  const selfSourceIds = new Set(options.selfSourceIds)

  if (options.mode === 'pinned_window') {
    if (!options.pinnedSourceId) {
      return { kind: 'skip', reason: 'pinned_window_not_selected' }
    }

    const pinnedWindow = options.windows.find((window) => window.id === options.pinnedSourceId)
    if (!pinnedWindow || !pinnedWindow.hasUsableThumbnail || selfSourceIds.has(pinnedWindow.id)) {
      return { kind: 'skip', reason: 'pinned_window_unavailable' }
    }

    return { kind: 'capture', sourceId: pinnedWindow.id }
  }

  const activeWindow = options.windows.find((window) => window.isActive)
  if (!activeWindow || !activeWindow.hasUsableThumbnail || selfSourceIds.has(activeWindow.id)) {
    return { kind: 'skip', reason: 'no_active_window' }
  }

  if (options.foregroundScope === 'allowlist' && !options.allowlist.includes(activeWindow.id)) {
    return { kind: 'skip', reason: 'active_window_not_allowed' }
  }

  return { kind: 'capture', sourceId: activeWindow.id }
}
