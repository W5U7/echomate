import type { DesktopWorkRhythmState } from '../../shared/electronIpcContract'

export const DEFAULT_IDLE_THRESHOLD_SECONDS = 120
export const DEFAULT_REST_RESET_SECONDS = 180
export const DEFAULT_FOCUSED_THRESHOLD_SECONDS = 180
export const DEFAULT_SWITCH_WINDOW_MS = 180_000
export const DEFAULT_FOCUSED_MAX_SWITCHES_IN_WINDOW = 3
export const DEFAULT_SEDENTARY_THRESHOLD_MINUTES = 60
export const DEFAULT_SEDENTARY_COOLDOWN_MS = 60 * 60_000

const MAX_SAMPLE_STEP_MS = 60_000

export interface DesktopWorkRhythmSnapshot {
  state: DesktopWorkRhythmState
  idleSeconds: number
  continuousActiveMinutes: number
  windowSwitchesPerMin: number
  sedentaryReminderDue: boolean
}

export interface DesktopWorkRhythmClassifierOptions {
  idleThresholdSeconds?: number
  restResetSeconds?: number
  focusedThresholdSeconds?: number
  switchWindowMs?: number
  focusedMaxSwitchesInWindow?: number
  sedentaryThresholdMinutes?: number
  sedentaryCooldownMs?: number
}

export interface WorkRhythmSampleInput {
  nowMs: number
  idleSeconds: number
  powerPaused?: boolean
  /** Opaque window handle identifier only (never titles, URLs, or keystrokes) */
  foregroundHandle?: string | null
}

/**
 * Privacy-zero-risk desktop work rhythm classifier (`active` | `focused` | `idle`).
 * Consumes ONLY OS idle seconds (`powerMonitor.getSystemIdleTime()`), OS lock/suspend flags,
 * and opaque foreground handle switch cadence — strictly zero keyboard hooks or content inspection.
 */
export class DesktopWorkRhythmClassifier {
  private readonly idleThresholdSeconds: number
  private readonly restResetSeconds: number
  private readonly focusedThresholdMs: number
  private readonly switchWindowMs: number
  private readonly focusedMaxSwitchesInWindow: number
  private readonly sedentaryThresholdMinutes: number
  private readonly sedentaryCooldownMs: number

  private lastSampleAtMs: number | null = null
  private lastSampleWasIdleOrPaused = false
  private continuousActiveMs = 0
  private lastSedentaryReminderAtMs = -Infinity
  private lastForegroundHandle: string | null = null
  private readonly switchTimestampsMs: number[] = []
  private lastSnapshot: DesktopWorkRhythmSnapshot = {
    state: 'active',
    idleSeconds: 0,
    continuousActiveMinutes: 0,
    windowSwitchesPerMin: 0,
    sedentaryReminderDue: false
  }

  constructor(options: DesktopWorkRhythmClassifierOptions = {}) {
    this.idleThresholdSeconds = Math.max(
      10,
      Math.round(options.idleThresholdSeconds ?? DEFAULT_IDLE_THRESHOLD_SECONDS)
    )
    this.restResetSeconds = Math.max(
      this.idleThresholdSeconds,
      Math.round(options.restResetSeconds ?? DEFAULT_REST_RESET_SECONDS)
    )
    this.focusedThresholdMs =
      Math.max(
        30,
        Math.round(options.focusedThresholdSeconds ?? DEFAULT_FOCUSED_THRESHOLD_SECONDS)
      ) * 1000
    this.switchWindowMs = Math.max(
      30_000,
      Math.round(options.switchWindowMs ?? DEFAULT_SWITCH_WINDOW_MS)
    )
    this.focusedMaxSwitchesInWindow = Math.max(
      0,
      Math.round(options.focusedMaxSwitchesInWindow ?? DEFAULT_FOCUSED_MAX_SWITCHES_IN_WINDOW)
    )
    this.sedentaryThresholdMinutes = Math.max(
      1,
      Math.round(options.sedentaryThresholdMinutes ?? DEFAULT_SEDENTARY_THRESHOLD_MINUTES)
    )
    this.sedentaryCooldownMs = Math.max(
      60_000,
      Math.round(options.sedentaryCooldownMs ?? DEFAULT_SEDENTARY_COOLDOWN_MS)
    )
  }

  recordForegroundHandle(handle: string | null | undefined, nowMs: number): void {
    const normalized = typeof handle === 'string' && handle.trim().length > 0 ? handle : null
    this.pruneOldSwitches(nowMs)
    if (normalized && this.lastForegroundHandle && normalized !== this.lastForegroundHandle) {
      this.switchTimestampsMs.push(nowMs)
    }
    if (normalized) {
      this.lastForegroundHandle = normalized
    }
  }

  sample(input: WorkRhythmSampleInput): DesktopWorkRhythmSnapshot {
    const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
    const safeIdleSeconds =
      typeof input.idleSeconds === 'number' && Number.isFinite(input.idleSeconds)
        ? Math.max(0, Math.floor(input.idleSeconds))
        : 0
    const powerPaused = Boolean(input.powerPaused)

    if (input.foregroundHandle !== undefined) {
      this.recordForegroundHandle(input.foregroundHandle, nowMs)
    } else {
      this.pruneOldSwitches(nowMs)
    }

    const dtMs =
      this.lastSampleAtMs === null
        ? 0
        : Math.min(MAX_SAMPLE_STEP_MS, Math.max(0, nowMs - this.lastSampleAtMs))
    this.lastSampleAtMs = nowMs

    const isIdle = powerPaused || safeIdleSeconds >= this.idleThresholdSeconds
    if (powerPaused || safeIdleSeconds >= this.restResetSeconds) {
      this.continuousActiveMs = 0
      this.lastSedentaryReminderAtMs = -Infinity
    } else if (!isIdle && !this.lastSampleWasIdleOrPaused && dtMs > 0) {
      this.continuousActiveMs += dtMs
    }
    this.lastSampleWasIdleOrPaused = isIdle

    const switchesInWindow = this.switchTimestampsMs.length
    const windowMinutes = this.switchWindowMs / 60_000
    const windowSwitchesPerMin = Number((switchesInWindow / windowMinutes).toFixed(2))
    const continuousActiveMinutes = Math.floor(this.continuousActiveMs / 60_000)

    let state: DesktopWorkRhythmState
    if (isIdle) {
      state = 'idle'
    } else if (
      this.continuousActiveMs >= this.focusedThresholdMs &&
      switchesInWindow <= this.focusedMaxSwitchesInWindow
    ) {
      state = 'focused'
    } else {
      state = 'active'
    }

    let sedentaryReminderDue = false
    if (
      state !== 'idle' &&
      continuousActiveMinutes >= this.sedentaryThresholdMinutes &&
      nowMs - this.lastSedentaryReminderAtMs >= this.sedentaryCooldownMs
    ) {
      sedentaryReminderDue = true
      this.lastSedentaryReminderAtMs = nowMs
    }

    this.lastSnapshot = {
      state,
      idleSeconds: safeIdleSeconds,
      continuousActiveMinutes,
      windowSwitchesPerMin,
      sedentaryReminderDue
    }
    return { ...this.lastSnapshot }
  }

  getLatest(): DesktopWorkRhythmSnapshot {
    return { ...this.lastSnapshot }
  }

  reset(): void {
    this.lastSampleAtMs = null
    this.lastSampleWasIdleOrPaused = false
    this.continuousActiveMs = 0
    this.lastSedentaryReminderAtMs = -Infinity
    this.lastForegroundHandle = null
    this.switchTimestampsMs.length = 0
    this.lastSnapshot = {
      state: 'active',
      idleSeconds: 0,
      continuousActiveMinutes: 0,
      windowSwitchesPerMin: 0,
      sedentaryReminderDue: false
    }
  }

  private pruneOldSwitches(nowMs: number): void {
    const cutoff = nowMs - this.switchWindowMs
    while (this.switchTimestampsMs.length > 0 && this.switchTimestampsMs[0] < cutoff) {
      this.switchTimestampsMs.shift()
    }
  }
}
