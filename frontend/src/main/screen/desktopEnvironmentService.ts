import {
  DEFAULT_DPI_SETTLE_COOLDOWN_MS,
  DEFAULT_FOREGROUND_BOUNDS_DEBOUNCE_MS,
  ForegroundBoundsDebouncer,
  isSelfForegroundWindow,
  normalizeForegroundWindowBoundsToDip,
  type DesktopScreenCoordinatePort,
  type NormalizedForegroundWindowTarget
} from './desktopEnvironmentBounds'
import {
  DesktopWorkRhythmClassifier,
  type DesktopWorkRhythmSnapshot
} from './desktopWorkRhythmMonitor'
import {
  getForegroundWindowMetadata,
  type ForegroundWindowMetadata,
  type GetForegroundWindowOptions
} from './foregroundWindow'

export const DEFAULT_FOREGROUND_POLL_INTERVAL_WIN32_MS = 450
export const DEFAULT_FOREGROUND_POLL_INTERVAL_DARWIN_MS = 650
export const DEFAULT_WORK_RHYTHM_POLL_INTERVAL_MS = 10_000

export interface DesktopEnvironmentPowerMonitorPort {
  getSystemIdleTime(): number
}

export interface DesktopEnvironmentConfig {
  windowPerchEnabled: boolean
  workRhythmEnabled: boolean
}

export interface DesktopEnvironmentListeners {
  onForegroundTargetChanged?: (target: NormalizedForegroundWindowTarget | null) => void
  onWorkRhythmChanged?: (snapshot: DesktopWorkRhythmSnapshot) => void
}

export interface DesktopEnvironmentServiceOptions {
  platform?: NodeJS.Platform
  selfProcessId?: number
  getSelfSourceIds?: () => readonly string[]
  screen: DesktopScreenCoordinatePort
  powerMonitor?: DesktopEnvironmentPowerMonitorPort | null
  getForegroundWindow?: (
    options?: GetForegroundWindowOptions
  ) => Promise<ForegroundWindowMetadata | null>
  foregroundPollIntervalMs?: number
  workRhythmPollIntervalMs?: number
  boundsDebounceMs?: number
  dpiSettleCooldownMs?: number
  now?: () => number
}

export interface DesktopEnvironmentService {
  setListeners(listeners: DesktopEnvironmentListeners): void
  setActive(active: boolean): void
  setConfig(config: DesktopEnvironmentConfig): void
  setPowerPaused(paused: boolean): void
  notifyDisplayMetricsChanged(): void
  getLatestForegroundTarget(): NormalizedForegroundWindowTarget | null
  getLatestWorkRhythm(): DesktopWorkRhythmSnapshot
  /** Triggers one immediate foreground + rhythm sample (helpful for tests or post-drag refresh) */
  pollOnce(): Promise<void>
  dispose(): void
}

export function resolvePlatformForegroundPollIntervalMs(platform: NodeJS.Platform): number {
  // macOS get-windows spawns a native Swift helper binary; poll slightly less aggressively
  // than Windows in-process N-API to keep CPU/battery overhead negligible.
  return platform === 'darwin'
    ? DEFAULT_FOREGROUND_POLL_INTERVAL_DARWIN_MS
    : DEFAULT_FOREGROUND_POLL_INTERVAL_WIN32_MS
}

export function createDesktopEnvironmentService(
  options: DesktopEnvironmentServiceOptions
): DesktopEnvironmentService {
  const platform = options.platform ?? process.platform
  const selfProcessId = options.selfProcessId ?? process.pid
  const getSelfSourceIds = options.getSelfSourceIds ?? (() => [])
  const fetchForeground = options.getForegroundWindow ?? getForegroundWindowMetadata
  const foregroundPollIntervalMs = Math.max(
    250,
    Math.round(
      options.foregroundPollIntervalMs ?? resolvePlatformForegroundPollIntervalMs(platform)
    )
  )
  const workRhythmPollIntervalMs = Math.max(
    1000,
    Math.round(options.workRhythmPollIntervalMs ?? DEFAULT_WORK_RHYTHM_POLL_INTERVAL_MS)
  )
  const now = options.now ?? (() => Date.now())

  let listeners: DesktopEnvironmentListeners = {}
  let active = false
  let powerPaused = false
  let disposed = false
  let config: DesktopEnvironmentConfig = {
    windowPerchEnabled: true,
    workRhythmEnabled: true
  }

  let foregroundPollTimer: ReturnType<typeof setInterval> | null = null
  let rhythmPollTimer: ReturnType<typeof setInterval> | null = null
  let foregroundPollInFlight = false
  let lastEmittedRhythmKey: string | null = null

  const rhythmClassifier = new DesktopWorkRhythmClassifier()
  const boundsDebouncer = new ForegroundBoundsDebouncer({
    debounceMs: options.boundsDebounceMs ?? DEFAULT_FOREGROUND_BOUNDS_DEBOUNCE_MS,
    dpiSettleCooldownMs: options.dpiSettleCooldownMs ?? DEFAULT_DPI_SETTLE_COOLDOWN_MS,
    now,
    onEmit: (target) => {
      if (disposed) return
      if (target !== null && (!active || !config.windowPerchEnabled)) return
      listeners.onForegroundTargetChanged?.(target)
    }
  })

  function readSafeIdleSeconds(): number {
    if (!options.powerMonitor) return 0
    try {
      const value = options.powerMonitor.getSystemIdleTime()
      return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
    } catch {
      return 0
    }
  }

  function emitRhythmIfChanged(snapshot: DesktopWorkRhythmSnapshot, force = false): void {
    const key = [
      snapshot.state,
      snapshot.continuousActiveMinutes,
      snapshot.sedentaryReminderDue ? '1' : '0'
    ].join(':')
    if (!force && !snapshot.sedentaryReminderDue && key === lastEmittedRhythmKey) {
      return
    }
    lastEmittedRhythmKey = key
    listeners.onWorkRhythmChanged?.(snapshot)
  }

  async function sampleForegroundWindow(): Promise<void> {
    if (disposed || !active || powerPaused) return
    if (!config.windowPerchEnabled && !config.workRhythmEnabled) return
    if (foregroundPollInFlight) return

    foregroundPollInFlight = true
    try {
      // Strictly disable accessibility & screen-recording permission prompts on macOS:
      // window bounds & owner processId are available via CGWindowListCopyWindowInfo with zero TCC prompts.
      const foreground = await fetchForeground({ allowScreenRecordingMetadata: false })
      if (disposed || !active || powerPaused) return

      const selfSourceIds = getSelfSourceIds()
      const isSelfWindow =
        foreground !== null &&
        isSelfForegroundWindow(foreground, selfProcessId, selfSourceIds, platform)

      // Clicking the pet, opening Quick Reply / context menu, or interacting with EchoMate's
      // own window temporarily focuses EchoMate: do NOT count this as external multitasking
      // window-switching, and preserve the current external perch target.
      if (isSelfWindow) {
        return
      }

      if (config.workRhythmEnabled) {
        rhythmClassifier.recordForegroundHandle(foreground?.handle ?? null, now())
      }

      if (config.windowPerchEnabled) {
        const normalized = normalizeForegroundWindowBoundsToDip(foreground, options.screen, {
          platform,
          selfProcessId,
          selfSourceIds
        })
        boundsDebouncer.push(normalized)
      }
    } catch {
      // Never disrupt desktop pet runtime if OS foreground query transiently fails
    } finally {
      foregroundPollInFlight = false
    }
  }

  function sampleWorkRhythm(forceEmit = false): void {
    if (disposed || !active || !config.workRhythmEnabled) return
    const snapshot = rhythmClassifier.sample({
      nowMs: now(),
      idleSeconds: readSafeIdleSeconds(),
      powerPaused
    })
    emitRhythmIfChanged(snapshot, forceEmit)
  }

  function clearForegroundTimer(): void {
    if (foregroundPollTimer !== null) {
      clearInterval(foregroundPollTimer)
      foregroundPollTimer = null
    }
  }

  function clearRhythmTimer(): void {
    if (rhythmPollTimer !== null) {
      clearInterval(rhythmPollTimer)
      rhythmPollTimer = null
    }
  }

  function reconcileTimers(): void {
    if (disposed || !active || powerPaused) {
      clearForegroundTimer()
      clearRhythmTimer()
      if (!active) {
        boundsDebouncer.reset(false)
        rhythmClassifier.reset()
        lastEmittedRhythmKey = null
      } else if (powerPaused) {
        boundsDebouncer.reset(true)
      } else if (!config.windowPerchEnabled) {
        boundsDebouncer.reset(false)
      }
      return
    }

    // Foreground window polling runs at perch cadence when windowPerchEnabled=true,
    // or at low 0.1Hz rhythm cadence (inside rhythmPollTimer) when only workRhythmEnabled=true.
    if (config.windowPerchEnabled) {
      if (foregroundPollTimer === null) {
        void sampleForegroundWindow()
        foregroundPollTimer = setInterval(() => {
          void sampleForegroundWindow()
        }, foregroundPollIntervalMs)
      }
    } else {
      clearForegroundTimer()
      boundsDebouncer.reset(true)
    }

    if (config.workRhythmEnabled) {
      if (rhythmPollTimer === null) {
        sampleWorkRhythm(true)
        rhythmPollTimer = setInterval(() => {
          if (!config.windowPerchEnabled) {
            void sampleForegroundWindow().finally(() => {
              if (!disposed && active && !powerPaused && config.workRhythmEnabled) {
                sampleWorkRhythm(false)
              }
            })
          } else {
            sampleWorkRhythm(false)
          }
        }, workRhythmPollIntervalMs)
      }
    } else {
      clearRhythmTimer()
      rhythmClassifier.reset()
      lastEmittedRhythmKey = null
    }
  }

  return {
    setListeners(nextListeners) {
      listeners = { ...nextListeners }
    },
    setActive(nextActive) {
      if (disposed || active === nextActive) return
      active = nextActive
      if (!active) {
        lastEmittedRhythmKey = null
      }
      reconcileTimers()
    },
    setConfig(nextConfig) {
      if (disposed) return
      const changed =
        config.windowPerchEnabled !== nextConfig.windowPerchEnabled ||
        config.workRhythmEnabled !== nextConfig.workRhythmEnabled
      config = {
        windowPerchEnabled: Boolean(nextConfig.windowPerchEnabled),
        workRhythmEnabled: Boolean(nextConfig.workRhythmEnabled)
      }
      if (!changed) return
      reconcileTimers()
    },
    setPowerPaused(paused) {
      if (disposed || powerPaused === paused) return
      powerPaused = paused
      if (paused) {
        const pausedSnapshot = rhythmClassifier.sample({
          nowMs: now(),
          idleSeconds: readSafeIdleSeconds(),
          powerPaused: true
        })
        if (active && config.workRhythmEnabled) {
          emitRhythmIfChanged(pausedSnapshot, true)
        }
        lastEmittedRhythmKey = null
      }
      reconcileTimers()
    },
    notifyDisplayMetricsChanged() {
      if (disposed) return
      boundsDebouncer.notifyDisplayMetricsChanged()
    },
    getLatestForegroundTarget() {
      return config.windowPerchEnabled ? boundsDebouncer.getEmitted() : null
    },
    getLatestWorkRhythm() {
      return rhythmClassifier.getLatest()
    },
    async pollOnce() {
      await sampleForegroundWindow()
      sampleWorkRhythm(true)
    },
    dispose() {
      if (disposed) return
      disposed = true
      clearForegroundTimer()
      clearRhythmTimer()
      boundsDebouncer.reset(false)
      rhythmClassifier.reset()
    }
  }
}
