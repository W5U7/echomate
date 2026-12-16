import { describe, expect, it, vi } from 'vitest'

import {
  CHAT_ACTIVE_SUPPRESS_MS,
  checkScreenCapturePermission,
  createCaptureAvailabilityMonitor,
  type PowerMonitorEventName
} from './captureAvailability'

describe('captureAvailability', () => {
  it('enforces getMediaAccessStatus("screen") strictly on macOS and never blocks Windows/Linux', () => {
    const deniedPrefs = { getMediaAccessStatus: vi.fn(() => 'denied') }
    const grantedPrefs = { getMediaAccessStatus: vi.fn(() => 'granted') }

    expect(checkScreenCapturePermission('darwin', deniedPrefs)).toEqual({
      granted: false,
      platform: 'darwin',
      canOpenSettings: true
    })
    expect(checkScreenCapturePermission('darwin', grantedPrefs)).toEqual({
      granted: true,
      platform: 'darwin',
      canOpenSettings: true
    })
    expect(checkScreenCapturePermission('win32', deniedPrefs)).toEqual({
      granted: true,
      platform: 'win32',
      canOpenSettings: false
    })
    expect(checkScreenCapturePermission('linux', undefined)).toEqual({
      granted: true,
      platform: 'linux',
      canOpenSettings: false
    })
  })

  it('tracks powerMonitor lock/suspend/idle(180s) events and detaches listeners on dispose', () => {
    const listeners = new Map<PowerMonitorEventName, () => void>()
    const removeListener = vi.fn((event: PowerMonitorEventName) => {
      listeners.delete(event)
    })
    const getSystemIdleTime = vi.fn(() => 0)
    const getSystemIdleState = vi.fn((): 'active' | 'idle' | 'locked' => 'active')

    const monitor = createCaptureAvailabilityMonitor({
      platform: 'win32',
      powerMonitor: {
        on: (event, listener) => {
          listeners.set(event, listener)
        },
        removeListener,
        getSystemIdleTime,
        getSystemIdleState
      }
    })

    expect(monitor.checkAvailability({ nowMs: 500_000 })).toEqual({ available: true })

    listeners.get('lock-screen')?.()
    expect(monitor.isLockedOrSuspended()).toBe(true)
    expect(monitor.checkAvailability({ nowMs: 500_000 })).toEqual({
      available: false,
      reason: 'os_locked_or_idle'
    })

    listeners.get('unlock-screen')?.()
    expect(monitor.isLockedOrSuspended()).toBe(false)
    expect(monitor.checkAvailability({ nowMs: 500_000 })).toEqual({ available: true })

    listeners.get('suspend')?.()
    expect(monitor.checkAvailability({ nowMs: 500_000 })).toEqual({
      available: false,
      reason: 'os_locked_or_idle'
    })
    listeners.get('resume')?.()

    getSystemIdleTime.mockReturnValue(179)
    expect(monitor.checkAvailability({ nowMs: 500_000 })).toEqual({ available: true })

    getSystemIdleTime.mockReturnValue(180)
    expect(monitor.checkAvailability({ nowMs: 500_000 })).toEqual({
      available: false,
      reason: 'os_locked_or_idle'
    })

    getSystemIdleTime.mockReturnValue(0)
    getSystemIdleState.mockReturnValue('locked')
    expect(monitor.checkAvailability({ nowMs: 500_000 })).toEqual({
      available: false,
      reason: 'os_locked_or_idle'
    })

    monitor.dispose()
    expect(removeListener).toHaveBeenCalledTimes(4)
  })

  it('suppresses capture for 180s after main chat user activity', () => {
    const monitor = createCaptureAvailabilityMonitor({ platform: 'win32' })
    const lastChatAt = 1_000_000

    expect(
      monitor.checkAvailability({
        nowMs: lastChatAt + CHAT_ACTIVE_SUPPRESS_MS - 1,
        lastChatActivityAtMs: lastChatAt
      })
    ).toEqual({
      available: false,
      reason: 'chat_active_suppressed'
    })

    expect(
      monitor.checkAvailability({
        nowMs: lastChatAt + CHAT_ACTIVE_SUPPRESS_MS,
        lastChatActivityAtMs: lastChatAt
      })
    ).toEqual({ available: true })
  })
})
