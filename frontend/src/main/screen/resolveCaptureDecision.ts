import type {
  ScreenCaptureSkipReason,
  ScreenObservationCanonicalCaptureMode,
  ScreenObservationCaptureRule,
  ScreenObservationForegroundScope
} from '../../shared/electronIpcContract'
import { windowHandleMatchesAnySourceId, type ForegroundWindowMetadata } from './foregroundWindow'
import {
  DEFAULT_PRIVACY_DENYLIST_PATTERNS,
  matchesAnyAllowlistRule,
  matchesPrivacyDenylist
} from './privacyPolicy'

export type CaptureDecision =
  | { kind: 'capture'; sourceId: string }
  | {
      kind: 'skip'
      reason: Exclude<ScreenCaptureSkipReason, 'capture_settings_changed'>
    }

export type CaptureWindowCandidate = {
  id: string
  hasUsableThumbnail: boolean
  isActive: boolean
  title?: string | null
  appName?: string | null
  processPath?: string | null
}

export type ResolveCaptureDecisionOptions = {
  mode: ScreenObservationCanonicalCaptureMode
  foregroundScope: ScreenObservationForegroundScope
  pinnedSourceId: string | null
  allowlist: readonly string[]
  allowlistRules?: readonly ScreenObservationCaptureRule[]
  denylistPatterns?: readonly string[]
  windows: readonly CaptureWindowCandidate[]
  selfSourceIds: readonly string[]
}

export type Tier1GateDecision =
  | { kind: 'proceed' }
  | {
      kind: 'skip'
      reason: Exclude<ScreenCaptureSkipReason, 'capture_settings_changed'>
      fallbackToTextNudge: boolean
    }

export type Tier1GateOptions = {
  mode: ScreenObservationCanonicalCaptureMode
  foregroundScope: ScreenObservationForegroundScope
  pinnedSourceId: string | null
  pinnedAppHint?: ScreenObservationCaptureRule | null
  allowlist: readonly string[]
  allowlistRules?: readonly ScreenObservationCaptureRule[]
  denylistPatterns?: readonly string[]
  selfSourceIds: readonly string[]
  foregroundWindow: ForegroundWindowMetadata | null
  dwellMs: number
  dwellThresholdMs: number
  platform?: NodeJS.Platform
}

export function evaluateTier1CaptureGate(options: Tier1GateOptions): Tier1GateDecision {
  const denylist = options.denylistPatterns ?? DEFAULT_PRIVACY_DENYLIST_PATTERNS
  const selfSourceIds = new Set(options.selfSourceIds)

  if (options.mode === 'pinned_window') {
    if (!options.pinnedSourceId) {
      return { kind: 'skip', reason: 'pinned_window_not_selected', fallbackToTextNudge: true }
    }
    if (selfSourceIds.has(options.pinnedSourceId)) {
      return { kind: 'skip', reason: 'self_window', fallbackToTextNudge: false }
    }
    if (
      options.pinnedAppHint &&
      matchesPrivacyDenylist(
        {
          appName: options.pinnedAppHint.appKey,
          title: options.pinnedAppHint.displayLabel
        },
        denylist
      )
    ) {
      return { kind: 'skip', reason: 'privacy_blocked', fallbackToTextNudge: false }
    }
    return { kind: 'proceed' }
  }

  const foreground = options.foregroundWindow
  if (!foreground) {
    return { kind: 'skip', reason: 'no_active_window', fallbackToTextNudge: true }
  }

  if (windowHandleMatchesAnySourceId(foreground.handle, options.selfSourceIds, options.platform)) {
    return { kind: 'skip', reason: 'self_window', fallbackToTextNudge: false }
  }

  if (
    matchesPrivacyDenylist(
      {
        title: foreground.title,
        appName: foreground.appName,
        processPath: foreground.processPath
      },
      denylist
    )
  ) {
    return { kind: 'skip', reason: 'privacy_blocked', fallbackToTextNudge: false }
  }

  if (options.foregroundScope === 'allowlist') {
    const matchedSessionId = windowHandleMatchesAnySourceId(
      foreground.handle,
      options.allowlist,
      options.platform
    )
    const matchedRule = matchesAnyAllowlistRule(
      {
        title: foreground.title,
        appName: foreground.appName,
        processPath: foreground.processPath
      },
      options.allowlistRules ?? []
    )
    if (!matchedSessionId && !matchedRule) {
      return { kind: 'skip', reason: 'active_window_not_allowed', fallbackToTextNudge: true }
    }
  }

  if (options.dwellMs < options.dwellThresholdMs) {
    return { kind: 'skip', reason: 'dwell_too_short', fallbackToTextNudge: false }
  }

  return { kind: 'proceed' }
}

export function resolveCaptureDecision(options: ResolveCaptureDecisionOptions): CaptureDecision {
  const selfSourceIds = new Set(options.selfSourceIds)
  const denylist = options.denylistPatterns ?? DEFAULT_PRIVACY_DENYLIST_PATTERNS
  const allowlistRules = options.allowlistRules ?? []

  if (options.mode === 'pinned_window') {
    if (!options.pinnedSourceId) {
      return { kind: 'skip', reason: 'pinned_window_not_selected' }
    }

    if (selfSourceIds.has(options.pinnedSourceId)) {
      return { kind: 'skip', reason: 'self_window' }
    }

    const pinnedWindow = options.windows.find((window) => window.id === options.pinnedSourceId)
    if (!pinnedWindow || !pinnedWindow.hasUsableThumbnail) {
      return { kind: 'skip', reason: 'target_window_unavailable' }
    }

    if (
      matchesPrivacyDenylist(
        {
          title: pinnedWindow.title,
          appName: pinnedWindow.appName,
          processPath: pinnedWindow.processPath
        },
        denylist
      )
    ) {
      return { kind: 'skip', reason: 'privacy_blocked' }
    }

    return { kind: 'capture', sourceId: pinnedWindow.id }
  }

  const activeWindow = options.windows.find((window) => window.isActive)
  if (!activeWindow) {
    return { kind: 'skip', reason: 'no_active_window' }
  }

  if (selfSourceIds.has(activeWindow.id)) {
    return { kind: 'skip', reason: 'self_window' }
  }

  if (
    matchesPrivacyDenylist(
      {
        title: activeWindow.title,
        appName: activeWindow.appName,
        processPath: activeWindow.processPath
      },
      denylist
    )
  ) {
    return { kind: 'skip', reason: 'privacy_blocked' }
  }

  if (options.foregroundScope === 'allowlist') {
    const allowedBySessionId = options.allowlist.includes(activeWindow.id)
    const allowedByRule = matchesAnyAllowlistRule(
      {
        title: activeWindow.title,
        appName: activeWindow.appName,
        processPath: activeWindow.processPath
      },
      allowlistRules
    )
    if (!allowedBySessionId && !allowedByRule) {
      return { kind: 'skip', reason: 'active_window_not_allowed' }
    }
  }

  if (!activeWindow.hasUsableThumbnail) {
    return { kind: 'skip', reason: 'target_window_unavailable' }
  }

  return { kind: 'capture', sourceId: activeWindow.id }
}
