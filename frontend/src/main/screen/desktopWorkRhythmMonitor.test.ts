// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import {
  createDesktopEnvironmentService,
  resolvePlatformForegroundPollIntervalMs
} from './desktopEnvironmentService'
import { DesktopWorkRhythmClassifier } from './desktopWorkRhythmMonitor'
import type { DesktopScreenCoordinatePort } from './desktopEnvironmentBounds'
import type { ForegroundWindowMetadata } from './foregroundWindow'

describe('DesktopWorkRhythmClassifier (zero-privacy-risk active/focused/idle cadence)', () => {
  it('classifies active -> focused -> idle transitions cleanly without any keystroke input', () => {
    const classifier = new DesktopWorkRhythmClassifier({
      idleThresholdSeconds: 120,
      restResetSeconds: 180,
      focusedThresholdSeconds: 180,
      focusedMaxSwitchesInWindow: 3,
      sedentaryThresholdMinutes: 60
    })

    let now = 1_000_000
    // Initial active sample
    const s0 = classifier.sample({ nowMs: now, idleSeconds: 2, foregroundHandle: 'h1' })
    expect(s0.state).toBe('active')
    expect(s0.continuousActiveMinutes).toBe(0)

    // Sustained low-switch work for 3.5 minutes -> focused
    for (let i = 0; i < 7; i += 1) {
      now += 30_000
      classifier.sample({ nowMs: now, idleSeconds: 4, foregroundHandle: 'h1' })
    }
    const focused = classifier.getLatest()
    expect(focused.state).toBe('focused')
    expect(focused.continuousActiveMinutes).toBe(3)
    expect(focused.sedentaryReminderDue).toBe(false)

    // Rapid multitasking (> 3 switches inside 3-minute window) returns to 'active'
    for (const handle of ['h2', 'h3', 'h4', 'h5']) {
      now += 5_000
      classifier.sample({ nowMs: now, idleSeconds: 1, foregroundHandle: handle })
    }
    expect(classifier.getLatest().state).toBe('active')

    // User pauses for 130s -> 'idle', but < 180s restResetSeconds preserves continuousActiveMinutes
    now += 30_000
    const shortIdle = classifier.sample({ nowMs: now, idleSeconds: 130 })
    expect(shortIdle.state).toBe('idle')
    expect(shortIdle.continuousActiveMinutes).toBeGreaterThanOrEqual(3)

    // Genuine rest >= 180s resets continuousActiveMinutes to 0
    now += 60_000
    const deepRest = classifier.sample({ nowMs: now, idleSeconds: 190 })
    expect(deepRest.state).toBe('idle')
    expect(deepRest.continuousActiveMinutes).toBe(0)
  })

  it('triggers one-shot sedentaryReminderDue at 60 continuous active minutes with 60-min cooldown and resets on lock', () => {
    const classifier = new DesktopWorkRhythmClassifier({
      sedentaryThresholdMinutes: 60,
      sedentaryCooldownMs: 60 * 60_000
    })

    let now = 5_000_000
    classifier.sample({ nowMs: now, idleSeconds: 1, foregroundHandle: 'ide' })

    let reminderTriggers = 0
    // Simulate 65 minutes of continuous work in 30s steps
    for (let i = 0; i < 130; i += 1) {
      now += 30_000
      const snap = classifier.sample({ nowMs: now, idleSeconds: 5, foregroundHandle: 'ide' })
      if (snap.sedentaryReminderDue) reminderTriggers += 1
    }
    expect(reminderTriggers).toBe(1)
    expect(classifier.getLatest().continuousActiveMinutes).toBe(65)
    expect(classifier.getLatest().state).toBe('focused')

    // Locking screen immediately transitions to idle and resets continuous streak
    now += 10_000
    const locked = classifier.sample({ nowMs: now, idleSeconds: 0, powerPaused: true })
    expect(locked.state).toBe('idle')
    expect(locked.continuousActiveMinutes).toBe(0)
    expect(locked.sedentaryReminderDue).toBe(false)

    // Unlocking hours later must NOT credit locked/idle elapsed time as active work on first active sample
    now += 30 * 60_000
    const unlocked = classifier.sample({ nowMs: now, idleSeconds: 0, powerPaused: false })
    expect(unlocked.state).toBe('active')
    expect(unlocked.continuousActiveMinutes).toBe(0)
  })
})

describe('createDesktopEnvironmentService (Windows & macOS runtime safety)', () => {
  function createMockScreen(): DesktopScreenCoordinatePort {
    const display = {
      id: 1,
      bounds: { x: 0, y: 0, width: 1512, height: 982 },
      workArea: { x: 0, y: 38, width: 1512, height: 944 },
      scaleFactor: 2
    }
    return {
      getPrimaryDisplay: () => display,
      getDisplayMatching: () => display,
      getAllDisplays: () => [display]
    }
  }

  it('uses gentler polling interval on macOS than Windows and always disables TCC prompts', async () => {
    expect(resolvePlatformForegroundPollIntervalMs('darwin')).toBeGreaterThan(
      resolvePlatformForegroundPollIntervalMs('win32')
    )

    const seenOptions: Array<{ allowScreenRecordingMetadata?: boolean } | undefined> = []
    let resolvePendingCall: ((val: ForegroundWindowMetadata | null) => void) | null = null
    const getForegroundWindow = vi.fn((opts?: { allowScreenRecordingMetadata?: boolean }) => {
      seenOptions.push(opts)
      return new Promise<ForegroundWindowMetadata | null>((resolve) => {
        resolvePendingCall = resolve
      })
    })

    const service = createDesktopEnvironmentService({
      platform: 'darwin',
      selfProcessId: 1000,
      screen: createMockScreen(),
      powerMonitor: { getSystemIdleTime: () => 5 },
      getForegroundWindow,
      foregroundPollIntervalMs: 650,
      boundsDebounceMs: 260
    })

    // Single-flight guard: overlapping pollOnce() calls must NOT spawn parallel macOS helper processes
    service.setActive(true)
    const p1 = service.pollOnce()
    const p2 = service.pollOnce()
    expect(getForegroundWindow).toHaveBeenCalledTimes(1)
    expect(seenOptions[0]).toEqual({ allowScreenRecordingMetadata: false })

    resolvePendingCall!({
      handle: '4422',
      title: '',
      appName: 'Xcode',
      processId: 777,
      processPath: '/Applications/Xcode.app',
      bounds: { x: 120, y: 260, width: 1100, height: 680 },
      platform: 'macos'
    })
    await Promise.all([p1, p2])
    service.dispose()
  })

  it('stops all background polling when both windowPerchEnabled and workRhythmEnabled are turned off', () => {
    vi.useFakeTimers()
    try {
      const getForegroundWindow = vi.fn().mockResolvedValue(null)
      const getSystemIdleTime = vi.fn().mockReturnValue(0)
      const service = createDesktopEnvironmentService({
        platform: 'win32',
        selfProcessId: 1000,
        screen: createMockScreen(),
        powerMonitor: { getSystemIdleTime },
        getForegroundWindow,
        foregroundPollIntervalMs: 450,
        workRhythmPollIntervalMs: 10_000
      })

      service.setConfig({ windowPerchEnabled: false, workRhythmEnabled: false })
      service.setActive(true)
      vi.advanceTimersByTime(30_000)

      expect(getForegroundWindow).not.toHaveBeenCalled()
      expect(getSystemIdleTime).not.toHaveBeenCalled()
      service.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('preserves active external foreground perch target when EchoMate itself temporarily takes focus (e.g. patting/context menu)', async () => {
    vi.useFakeTimers()
    try {
      let currentForeground: ForegroundWindowMetadata | null = {
        handle: '4422',
        title: '',
        appName: 'Xcode',
        processId: 777,
        processPath: '/Applications/Xcode.app',
        bounds: { x: 120, y: 260, width: 1100, height: 680 },
        platform: 'macos'
      }
      const emittedTargets: Array<string | null> = []
      const service = createDesktopEnvironmentService({
        platform: 'darwin',
        selfProcessId: 1000,
        screen: createMockScreen(),
        powerMonitor: { getSystemIdleTime: () => 2 },
        getForegroundWindow: vi.fn(async () => currentForeground),
        boundsDebounceMs: 260
      })
      service.setListeners({
        onForegroundTargetChanged: (target) => emittedTargets.push(target?.handle ?? null)
      })
      service.setActive(true)
      await Promise.resolve()
      vi.advanceTimersByTime(300)
      expect(emittedTargets).toEqual(['4422'])
      expect(service.getLatestForegroundTarget()?.handle).toBe('4422')

      // User clicks the pet / right-click menu -> EchoMate (processId 1000) takes focus temporarily
      currentForeground = {
        handle: '9999',
        title: '',
        appName: 'EchoMate',
        processId: 1000,
        processPath: '/Applications/EchoMate.app',
        bounds: { x: 200, y: 200, width: 360, height: 520 },
        platform: 'macos'
      }
      await service.pollOnce()
      vi.advanceTimersByTime(600)
      // Must NOT emit null or evict the pet from Xcode's titlebar!
      expect(emittedTargets).toEqual(['4422'])
      expect(service.getLatestForegroundTarget()?.handle).toBe('4422')

      // Turning off windowPerchEnabled must actually propagate null to onForegroundTargetChanged listeners
      service.setConfig({ windowPerchEnabled: false, workRhythmEnabled: true })
      expect(emittedTargets).toEqual(['4422', null])
      expect(service.getLatestForegroundTarget()).toBeNull()

      service.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores EchoMate self-window clicks in switch cadence, resets classifier on disable/hide, emits idle on lock, and awaits handle in rhythm-only polling', async () => {
    vi.useFakeTimers()
    try {
      let fakeNow = 10_000_000
      let currentForeground: ForegroundWindowMetadata | null = {
        handle: '101',
        title: '',
        appName: 'Code',
        processId: 777,
        processPath: '',
        bounds: { x: 100, y: 260, width: 1000, height: 600 },
        platform: 'macos'
      }
      const emittedTargets: Array<string | null> = []
      const emittedRhythms: Array<{ state: string; continuousActiveMinutes: number }> = []
      const service = createDesktopEnvironmentService({
        platform: 'darwin',
        selfProcessId: 1000,
        screen: createMockScreen(),
        powerMonitor: { getSystemIdleTime: () => 2 },
        getForegroundWindow: vi.fn(async () => currentForeground),
        workRhythmPollIntervalMs: 10_000,
        boundsDebounceMs: 260,
        now: () => fakeNow
      })
      service.setListeners({
        onForegroundTargetChanged: (t) => emittedTargets.push(t?.handle ?? null),
        onWorkRhythmChanged: (s) =>
          emittedRhythms.push({
            state: s.state,
            continuousActiveMinutes: s.continuousActiveMinutes
          })
      })

      service.setActive(true)
      await Promise.resolve()
      vi.advanceTimersByTime(300)
      expect(emittedTargets).toEqual(['101'])

      // Advance 4 minutes of steady work in '101' while repeatedly clicking EchoMate (processId 1000)
      for (let i = 0; i < 8; i += 1) {
        fakeNow += 30_000
        currentForeground =
          i % 2 === 0
            ? {
                handle: '9999',
                title: '',
                appName: 'EchoMate',
                processId: 1000,
                processPath: '',
                bounds: { x: 200, y: 200, width: 360, height: 520 },
                platform: 'macos'
              }
            : {
                handle: '101',
                title: '',
                appName: 'Code',
                processId: 777,
                processPath: '',
                bounds: { x: 100, y: 260, width: 1000, height: 600 },
                platform: 'macos'
              }
        await service.pollOnce()
      }
      // Patting EchoMate must NOT break focused flow or count as multitasking switches!
      expect(service.getLatestWorkRhythm().state).toBe('focused')
      expect(service.getLatestWorkRhythm().windowSwitchesPerMin).toBe(0)

      // Locking screen immediately emits idle rhythm AND clears stale debounced perch target
      service.setPowerPaused(true)
      expect(emittedRhythms[emittedRhythms.length - 1]).toEqual({
        state: 'idle',
        continuousActiveMinutes: 0
      })
      expect(emittedTargets[emittedTargets.length - 1]).toBeNull()

      // Unlocking, disabling workRhythmEnabled, and re-enabling resets accumulated streak cleanly
      service.setPowerPaused(false)
      fakeNow += 10_000
      service.setConfig({ windowPerchEnabled: false, workRhythmEnabled: true })
      // In rhythm-only mode, timer awaits foreground query BEFORE classifying switches
      currentForeground = {
        handle: '202',
        title: '',
        appName: 'Browser',
        processId: 778,
        processPath: '',
        bounds: { x: 100, y: 260, width: 1000, height: 600 },
        platform: 'macos'
      }
      fakeNow += 10_000
      await vi.advanceTimersByTimeAsync(10_000)
      expect(service.getLatestWorkRhythm().windowSwitchesPerMin).toBeGreaterThan(0)

      service.setConfig({ windowPerchEnabled: false, workRhythmEnabled: false })
      expect(service.getLatestWorkRhythm().continuousActiveMinutes).toBe(0)
      service.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})
