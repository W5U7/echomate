import {
  DesktopWorkRhythmClassifier,
  type DesktopWorkRhythmSnapshot
} from './desktopWorkRhythmMonitor'
import {
  getForegroundWindowMetadata,
  windowHandleMatchesAnySourceId,
  type ForegroundWindowMetadata,
  type GetForegroundWindowOptions
} from './foregroundWindow'

export const DEFAULT_WORK_RHYTHM_POLL_INTERVAL_MS = 10_000

export interface DesktopEnvironmentPowerMonitorPort {
  getSystemIdleTime(): number
}

export interface DesktopEnvironmentConfig {
  workRhythmEnabled: boolean
}

export interface DesktopEnvironmentListeners {
  onWorkRhythmChanged?: (snapshot: DesktopWorkRhythmSnapshot) => void
}

export interface DesktopEnvironmentServiceOptions {
  platform?: NodeJS.Platform
  selfProcessId?: number
  getSelfSourceIds?: () => readonly string[]
  powerMonitor?: DesktopEnvironmentPowerMonitorPort | null
  getForegroundWindow?: (
    options?: GetForegroundWindowOptions
  ) => Promise<ForegroundWindowMetadata | null>
  workRhythmPollIntervalMs?: number
  now?: () => number
}

export interface DesktopEnvironmentService {
  setListeners(listeners: DesktopEnvironmentListeners): void
  setActive(active: boolean): void
  setConfig(config: DesktopEnvironmentConfig): void
  setPowerPaused(paused: boolean): void
  getLatestWorkRhythm(): DesktopWorkRhythmSnapshot
  /** Triggers one immediate foreground + rhythm sample (helpful for tests) */
  pollOnce(): Promise<void>
  dispose(): void
}

function isSelfForegroundWindow(
  foreground: Pick<ForegroundWindowMetadata, 'handle' | 'processId'>,
  selfProcessId?: number,
  selfSourceIds: readonly string[] = [],
  platform: NodeJS.Platform = process.platform
): boolean {
  if (
    typeof selfProcessId === 'number' &&
    selfProcessId > 0 &&
    foreground.processId === selfProcessId
  ) {
    return true
  }
  if (
    selfSourceIds.length > 0 &&
    windowHandleMatchesAnySourceId(foreground.handle, selfSourceIds, platform)
  ) {
    return true
  }
  return false
}

export function createDesktopEnvironmentService(
  options: DesktopEnvironmentServiceOptions
): DesktopEnvironmentService {
  const platform = options.platform ?? process.platform
  const selfProcessId = options.selfProcessId ?? process.pid
  const getSelfSourceIds = options.getSelfSourceIds ?? (() => [])
  const fetchForeground = options.getForegroundWindow ?? getForegroundWindowMetadata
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
    workRhythmEnabled: true
  }

  let rhythmPollTimer: ReturnType<typeof setInterval> | null = null
  let foregroundPollInFlight = false
  let lastEmittedRhythmKey: string | null = null

  const rhythmClassifier = new DesktopWorkRhythmClassifier()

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
    if (disposed || !active || powerPaused || !config.workRhythmEnabled) return
    if (foregroundPollInFlight) return

    foregroundPollInFlight = true
    try {
      // Strictly disable accessibility & screen-recording permission prompts on macOS:
      // window handles & owner processId are available with zero TCC prompts.
      const foreground = await fetchForeground({ allowScreenRecordingMetadata: false })
      if (disposed || !active || powerPaused || !config.workRhythmEnabled) return

      const selfSourceIds = getSelfSourceIds()
      const isSelfWindow =
        foreground !== null &&
        isSelfForegroundWindow(foreground, selfProcessId, selfSourceIds, platform)

      // Clicking the pet or interacting with EchoMate's own window should not count as
      // external multitasking window-switching.
      if (isSelfWindow) {
        return
      }

      rhythmClassifier.recordForegroundHandle(foreground?.handle ?? null, now())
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

  function clearRhythmTimer(): void {
    if (rhythmPollTimer !== null) {
      clearInterval(rhythmPollTimer)
      rhythmPollTimer = null
    }
  }

  function reconcileTimers(): void {
    if (disposed || !active || powerPaused) {
      clearRhythmTimer()
      if (!active) {
        rhythmClassifier.reset()
        lastEmittedRhythmKey = null
      }
      return
    }

    if (config.workRhythmEnabled) {
      if (rhythmPollTimer === null) {
        sampleWorkRhythm(true)
        rhythmPollTimer = setInterval(() => {
          void sampleForegroundWindow().finally(() => {
            if (!disposed && active && !powerPaused && config.workRhythmEnabled) {
              sampleWorkRhythm(false)
            }
          })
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
      const changed = config.workRhythmEnabled !== nextConfig.workRhythmEnabled
      config = {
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
      clearRhythmTimer()
      rhythmClassifier.reset()
    }
  }
}
