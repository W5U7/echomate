import type {
  ScreenCaptureSkipReason,
  ScreenObservationPermissionStatus
} from '../../shared/electronIpcContract'

export const DEFAULT_IDLE_PAUSE_SECONDS = 180
export const CHAT_ACTIVE_SUPPRESS_MS = 180_000

export type PowerMonitorEventName = 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume'

export interface ScreenPowerMonitorPort {
  on(event: PowerMonitorEventName, listener: () => void): unknown
  removeListener?(event: PowerMonitorEventName, listener: () => void): unknown
  off?(event: PowerMonitorEventName, listener: () => void): unknown
  getSystemIdleTime(): number
  getSystemIdleState?(idleThresholdSeconds: number): 'active' | 'idle' | 'locked' | 'unknown'
}

export interface ScreenSystemPreferencesPort {
  getMediaAccessStatus?(mediaType: 'screen' | 'microphone' | 'camera'): string
}

export type CaptureAvailabilityResult =
  | { available: true }
  | {
      available: false
      reason: Extract<
        ScreenCaptureSkipReason,
        'permission_denied' | 'os_locked_or_idle' | 'chat_active_suppressed'
      >
    }

export type CheckAvailabilityOptions = {
  nowMs?: number
  lastChatActivityAtMs?: number | null
  idlePauseSeconds?: number
}

export interface CaptureAvailabilityMonitor {
  getPermissionStatus(): ScreenObservationPermissionStatus
  checkAvailability(options?: CheckAvailabilityOptions): CaptureAvailabilityResult
  isLockedOrSuspended(): boolean
  dispose(): void
}

export type CaptureAvailabilityMonitorOptions = {
  platform?: NodeJS.Platform
  powerMonitor?: ScreenPowerMonitorPort | null
  systemPreferences?: ScreenSystemPreferencesPort | null
  defaultIdlePauseSeconds?: number
  now?: () => number
}

export function checkScreenCapturePermission(
  platform: NodeJS.Platform,
  systemPreferences?: ScreenSystemPreferencesPort | null
): ScreenObservationPermissionStatus {
  // Only macOS requires TCC screen-recording authorization before capturing windows.
  // Windows always reports 'granted' and Linux does not support getMediaAccessStatus('screen').
  if (platform === 'darwin') {
    const status = systemPreferences?.getMediaAccessStatus?.('screen')
    return {
      granted: status === 'granted',
      platform,
      canOpenSettings: true
    }
  }

  return {
    granted: true,
    platform,
    canOpenSettings: false
  }
}

export function createCaptureAvailabilityMonitor(
  options: CaptureAvailabilityMonitorOptions = {}
): CaptureAvailabilityMonitor {
  const platform = options.platform ?? process.platform
  const powerMonitor = options.powerMonitor ?? null
  const systemPreferences = options.systemPreferences ?? null
  const defaultIdlePauseSeconds = options.defaultIdlePauseSeconds ?? DEFAULT_IDLE_PAUSE_SECONDS
  const now = options.now ?? (() => Date.now())

  let screenLocked = false
  let systemSuspended = false
  let disposed = false

  const handleLock = (): void => {
    screenLocked = true
  }
  const handleUnlock = (): void => {
    screenLocked = false
  }
  const handleSuspend = (): void => {
    systemSuspended = true
  }
  const handleResume = (): void => {
    systemSuspended = false
  }

  if (powerMonitor) {
    powerMonitor.on('lock-screen', handleLock)
    powerMonitor.on('unlock-screen', handleUnlock)
    powerMonitor.on('suspend', handleSuspend)
    powerMonitor.on('resume', handleResume)
  }

  function getPermissionStatus(): ScreenObservationPermissionStatus {
    return checkScreenCapturePermission(platform, systemPreferences)
  }

  function checkAvailability(
    checkOptions: CheckAvailabilityOptions = {}
  ): CaptureAvailabilityResult {
    const permission = getPermissionStatus()
    if (!permission.granted) {
      return { available: false, reason: 'permission_denied' }
    }

    if (screenLocked || systemSuspended) {
      return { available: false, reason: 'os_locked_or_idle' }
    }

    const idleThreshold = Math.max(1, checkOptions.idlePauseSeconds ?? defaultIdlePauseSeconds)
    if (powerMonitor) {
      try {
        const idleState = powerMonitor.getSystemIdleState?.(idleThreshold)
        if (idleState === 'locked' || idleState === 'idle') {
          return { available: false, reason: 'os_locked_or_idle' }
        }
        const idleSeconds = powerMonitor.getSystemIdleTime()
        if (Number.isFinite(idleSeconds) && idleSeconds >= idleThreshold) {
          return { available: false, reason: 'os_locked_or_idle' }
        }
      } catch {
        // Ignore platform idle-probe errors and continue safely
      }
    }

    const nowMs = checkOptions.nowMs ?? now()
    const lastChatAt = checkOptions.lastChatActivityAtMs
    if (
      typeof lastChatAt === 'number' &&
      Number.isFinite(lastChatAt) &&
      nowMs - lastChatAt >= 0 &&
      nowMs - lastChatAt < CHAT_ACTIVE_SUPPRESS_MS
    ) {
      return { available: false, reason: 'chat_active_suppressed' }
    }

    return { available: true }
  }

  function isLockedOrSuspended(): boolean {
    return screenLocked || systemSuspended
  }

  function dispose(): void {
    if (disposed || !powerMonitor) return
    disposed = true
    detachPowerListener(powerMonitor, 'lock-screen', handleLock)
    detachPowerListener(powerMonitor, 'unlock-screen', handleUnlock)
    detachPowerListener(powerMonitor, 'suspend', handleSuspend)
    detachPowerListener(powerMonitor, 'resume', handleResume)
  }

  return {
    getPermissionStatus,
    checkAvailability,
    isLockedOrSuspended,
    dispose
  }
}

function detachPowerListener(
  powerMonitor: ScreenPowerMonitorPort,
  event: PowerMonitorEventName,
  listener: () => void
): void {
  if (powerMonitor.removeListener) {
    powerMonitor.removeListener(event, listener)
  } else if (powerMonitor.off) {
    powerMonitor.off(event, listener)
  }
}
