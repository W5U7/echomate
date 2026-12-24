import type { ScreenObservationSettingsRepository } from '../persistence/screenObservationSettingsRepository'
import type { ScreenObservationIpcPort } from '../ipc/registerScreenObservationIpc'
import { captureAndDiff } from './captureAndDiff'
import {
  createCaptureAvailabilityMonitor,
  type CaptureAvailabilityMonitor,
  type ScreenPowerMonitorPort,
  type ScreenSystemPreferencesPort
} from './captureAvailability'
import { getForegroundWindowMetadata, type DisplayScaleLookup } from './foregroundWindow'
import { listCaptureWindows } from './listCaptureWindows'
import { MemoryAnchorRingCache, WindowDwellTracker } from './localScreenDiff'
import type { ScreenCaptureDesktopCapturerPort } from './screenCapturePorts'

export type ScreenObservationPortDependencies = {
  desktopCapturer: ScreenCaptureDesktopCapturerPort
  settingsRepository: ScreenObservationSettingsRepository
  getSelfSourceIds: () => readonly string[]
  powerMonitor?: ScreenPowerMonitorPort | null
  systemPreferences?: ScreenSystemPreferencesPort | null
  displayLookup?: DisplayScaleLookup | null
  platform?: NodeJS.Platform
  availabilityMonitor?: CaptureAvailabilityMonitor
  onPausedChanged?: (paused: boolean) => void
}

export type DisposableScreenObservationIpcPort = ScreenObservationIpcPort & {
  getPaused(): boolean
  dispose(): void
}

export function createScreenObservationPort(
  dependencies: ScreenObservationPortDependencies
): DisposableScreenObservationIpcPort {
  const ownsAvailabilityMonitor = !dependencies.availabilityMonitor
  const availabilityMonitor =
    dependencies.availabilityMonitor ??
    createCaptureAvailabilityMonitor({
      platform: dependencies.platform,
      powerMonitor: dependencies.powerMonitor,
      systemPreferences: dependencies.systemPreferences
    })
  const dwellTracker = new WindowDwellTracker()
  const anchorCache = new MemoryAnchorRingCache()
  let lastChatActivityAt: number | null = null
  let paused = false

  return {
    captureAndDiff: (options) => {
      if (paused) {
        return {
          kind: 'skipped',
          reason: 'observation_paused',
          fallbackToTextNudge: false
        }
      }
      return captureAndDiff(
        {
          desktopCapturer: dependencies.desktopCapturer,
          getCaptureContext: () => dependencies.settingsRepository.readContext(),
          getSelfSourceIds: dependencies.getSelfSourceIds,
          getForegroundWindowMetadata,
          availabilityMonitor,
          displayLookup: dependencies.displayLookup,
          dwellTracker,
          anchorCache,
          platform: dependencies.platform
        },
        {
          ...options,
          lastChatActivityAtMs: options?.lastChatActivityAtMs ?? lastChatActivityAt
        }
      )
    },
    commitCapturedAnchor: (captureSessionId: string) => {
      const committed = anchorCache.commitPending(captureSessionId)
      if (committed?.foregroundHandle) {
        dwellTracker.markCaptured(committed.foregroundHandle)
      }
    },
    listCaptureWindows: () =>
      listCaptureWindows({
        desktopCapturer: dependencies.desktopCapturer,
        selfSourceIds: dependencies.getSelfSourceIds()
      }),
    getCaptureSettings: () => {
      const full = dependencies.settingsRepository.read()
      return {
        mode: full.mode,
        foregroundScope: full.foregroundScope,
        pinnedSourceId: full.pinnedSourceId,
        allowlist: [...full.allowlist]
      }
    },
    setCaptureSettings: (settings) => {
      dependencies.settingsRepository.write(settings)
      anchorCache.clear()
    },
    clearSessionGrants: () => {
      dependencies.settingsRepository.clearSessionGrants()
      anchorCache.clear()
      dwellTracker.reset()
      lastChatActivityAt = null
    },
    reportChatActivity: (timestampMs?: number) => {
      lastChatActivityAt =
        typeof timestampMs === 'number' && Number.isFinite(timestampMs) && timestampMs > 0
          ? timestampMs
          : Date.now()
    },
    getPaused: () => paused,
    setPaused: (nextPaused) => {
      if (paused === nextPaused) return paused
      paused = nextPaused
      dependencies.onPausedChanged?.(paused)
      return paused
    },
    dispose: () => {
      anchorCache.clear()
      dwellTracker.reset()
      if (ownsAvailabilityMonitor) {
        availabilityMonitor.dispose()
      }
    }
  }
}
