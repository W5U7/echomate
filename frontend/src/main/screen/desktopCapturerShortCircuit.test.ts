import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS } from '../persistence/screenObservationSettingsRepository'
import { captureAndDiff } from './captureAndDiff'
import { CHAT_ACTIVE_SUPPRESS_MS, createCaptureAvailabilityMonitor } from './captureAvailability'
import type { ForegroundWindowMetadata } from './foregroundWindow'
import { MemoryAnchorRingCache, WindowDwellTracker } from './localScreenDiff'
import type { ScreenCaptureDesktopCapturerPort, ScreenCaptureThumbnail } from './screenCapturePorts'

function createSyntheticThumbnail(
  width: number,
  height: number,
  fillR = 40
): ScreenCaptureThumbnail {
  const createBgra = (w: number, h: number): Uint8Array => {
    const buffer = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i += 1) {
      buffer[i * 4] = 30
      buffer[i * 4 + 1] = 35
      buffer[i * 4 + 2] = fillR
      buffer[i * 4 + 3] = 255
    }
    return buffer
  }

  return {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    toDataURL: () => 'data:image/png;base64,AAAA',
    resize: ({ width: rw, height: rh }) =>
      createSyntheticThumbnail(rw ?? width, rh ?? height, fillR),
    toBitmap: () => createBgra(width, height),
    toPNG: () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  }
}

function makeForeground(
  overrides: Partial<ForegroundWindowMetadata> = {}
): ForegroundWindowMetadata {
  return {
    handle: '4096',
    title: 'screenObservation.ts - Visual Studio Code',
    appName: 'Code.exe',
    processId: 1234,
    processPath: 'C:\\VSCode\\Code.exe',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    platform: 'windows',
    ...overrides
  }
}

describe('desktopCapturer Tier-1 zero-pixel short-circuit', () => {
  it('calls desktopCapturer.getSources 0 times on S6 privacy blacklist and self windows', async () => {
    const getSources = vi.fn<ScreenCaptureDesktopCapturerPort['getSources']>().mockResolvedValue([])
    const availabilityMonitor = createCaptureAvailabilityMonitor({ platform: 'win32' })
    const dwellTracker = new WindowDwellTracker()
    dwellTracker.observe('4096', 0)

    const privacyResult = await captureAndDiff({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
        observationSessionId: 'sess-1'
      }),
      getSelfSourceIds: () => ['window:9999:0'],
      getForegroundWindowMetadata: async () =>
        makeForeground({ title: 'Vault - 1Password', appName: '1Password.exe' }),
      availabilityMonitor,
      dwellTracker,
      platform: 'win32',
      now: () => 10_000
    })

    expect(privacyResult).toEqual({
      kind: 'skipped',
      reason: 'privacy_blocked',
      fallbackToTextNudge: false
    })
    expect(getSources).toHaveBeenCalledTimes(0)

    const selfResult = await captureAndDiff({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
        observationSessionId: 'sess-1'
      }),
      getSelfSourceIds: () => ['window:4096:0'],
      getForegroundWindowMetadata: async () => makeForeground({ handle: '4096' }),
      availabilityMonitor,
      dwellTracker,
      platform: 'win32',
      now: () => 10_000
    })

    expect(selfResult).toEqual({
      kind: 'skipped',
      reason: 'self_window',
      fallbackToTextNudge: false
    })
    expect(getSources).toHaveBeenCalledTimes(0)
  })

  it('calls desktopCapturer.getSources 0 times on S7 lock-screen, idle>=180s, and macOS denied permission', async () => {
    const getSources = vi.fn<ScreenCaptureDesktopCapturerPort['getSources']>().mockResolvedValue([])
    const listeners = new Map<string, () => void>()
    const powerMonitor = {
      on: (event: string, fn: () => void) => {
        listeners.set(event, fn)
      },
      removeListener: vi.fn(),
      getSystemIdleTime: vi.fn(() => 0),
      getSystemIdleState: vi.fn(() => 'active' as const)
    }

    const lockedMonitor = createCaptureAvailabilityMonitor({
      platform: 'win32',
      powerMonitor
    })
    listeners.get('lock-screen')?.()

    const lockedResult = await captureAndDiff({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
        observationSessionId: 'sess-1'
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowMetadata: async () => makeForeground(),
      availabilityMonitor: lockedMonitor,
      platform: 'win32',
      now: () => 10_000
    })
    expect(lockedResult).toEqual({
      kind: 'skipped',
      reason: 'os_locked_or_idle',
      fallbackToTextNudge: false
    })
    expect(getSources).toHaveBeenCalledTimes(0)

    // Unlock, then test idle >= 180s
    listeners.get('unlock-screen')?.()
    powerMonitor.getSystemIdleTime.mockReturnValue(180)
    const idleResult = await captureAndDiff({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
        observationSessionId: 'sess-1'
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowMetadata: async () => makeForeground(),
      availabilityMonitor: lockedMonitor,
      platform: 'win32',
      now: () => 20_000
    })
    expect(idleResult.kind).toBe('skipped')
    expect(idleResult.kind === 'skipped' && idleResult.reason).toBe('os_locked_or_idle')
    expect(getSources).toHaveBeenCalledTimes(0)

    // macOS permission denied
    const darwinMonitor = createCaptureAvailabilityMonitor({
      platform: 'darwin',
      systemPreferences: { getMediaAccessStatus: () => 'denied' }
    })
    const permResult = await captureAndDiff({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
        observationSessionId: 'sess-1'
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowMetadata: async () => makeForeground(),
      availabilityMonitor: darwinMonitor,
      platform: 'darwin',
      now: () => 20_000
    })
    expect(permResult).toEqual({
      kind: 'skipped',
      reason: 'permission_denied',
      fallbackToTextNudge: false
    })
    expect(getSources).toHaveBeenCalledTimes(0)
  })

  it('calls desktopCapturer.getSources 0 times during 180s active chat suppression and dwell < 8000ms', async () => {
    const getSources = vi.fn<ScreenCaptureDesktopCapturerPort['getSources']>().mockResolvedValue([])
    const availabilityMonitor = createCaptureAvailabilityMonitor({ platform: 'win32' })
    const dwellTracker = new WindowDwellTracker()
    dwellTracker.observe('4096', 100_000)

    const chatSuppressed = await captureAndDiff(
      {
        desktopCapturer: { getSources },
        getCaptureContext: () => ({
          settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
          observationSessionId: 'sess-1'
        }),
        getSelfSourceIds: () => [],
        getForegroundWindowMetadata: async () => makeForeground(),
        availabilityMonitor,
        dwellTracker,
        platform: 'win32',
        now: () => 110_000
      },
      { lastChatActivityAtMs: 110_000 - (CHAT_ACTIVE_SUPPRESS_MS - 10_000) }
    )
    expect(chatSuppressed).toEqual({
      kind: 'skipped',
      reason: 'chat_active_suppressed',
      fallbackToTextNudge: false
    })
    expect(getSources).toHaveBeenCalledTimes(0)

    const shortDwell = await captureAndDiff({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
        observationSessionId: 'sess-1'
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowMetadata: async () => makeForeground(),
      availabilityMonitor,
      dwellTracker,
      platform: 'win32',
      now: () => 107_900
    })
    expect(shortDwell).toEqual({
      kind: 'skipped',
      reason: 'dwell_too_short',
      fallbackToTextNudge: false
    })
    expect(getSources).toHaveBeenCalledTimes(0)
  })

  it('calls desktopCapturer.getSources exactly once with <=1280x720 thumbnail when Tier-1 passes', async () => {
    const thumb = createSyntheticThumbnail(1280, 720)
    const getSources = vi.fn<ScreenCaptureDesktopCapturerPort['getSources']>().mockResolvedValue([
      {
        id: 'window:4096:0',
        display_id: '1',
        name: 'screenObservation.ts - Visual Studio Code',
        thumbnail: thumb
      }
    ])
    const availabilityMonitor = createCaptureAvailabilityMonitor({ platform: 'win32' })
    const dwellTracker = new WindowDwellTracker()
    const anchorCache = new MemoryAnchorRingCache()
    dwellTracker.observe('4096', 100_000)

    const ready = await captureAndDiff({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
        observationSessionId: 'sess-1'
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowMetadata: async () => makeForeground(),
      availabilityMonitor,
      dwellTracker,
      anchorCache,
      platform: 'win32',
      now: () => 108_000
    })

    expect(getSources).toHaveBeenCalledTimes(1)
    expect(getSources).toHaveBeenCalledWith({
      types: ['window'],
      thumbnailSize: { width: 1280, height: 720 },
      fetchWindowIcons: false
    })
    expect(ready.kind).toBe('ready')
    if (ready.kind === 'ready') {
      expect(ready.currentFrame.pixelFormat).toBe('png')
      expect(ready.diffMetrics.localChangeLevel).toBe('initial')
      expect(ready.diffMetrics.dwellMs).toBe(8000)
    }
  })

  it('prefers fast SIMD toJPEG within budget over PNG when thumbnail provides toJPEG', async () => {
    const base = createSyntheticThumbnail(1280, 720)
    const toPNG = vi.fn(() => new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    const toJPEG = vi.fn((q: number) => Buffer.alloc(q >= 85 ? 400_000 : 120_000))
    const thumb: ScreenCaptureThumbnail = {
      ...base,
      resize: (opts) => ({ ...base.resize!(opts), toJPEG: () => Buffer.alloc(50_000), toPNG }),
      toJPEG,
      toPNG
    }
    const dwellTracker = new WindowDwellTracker()
    dwellTracker.observe('4096', 100_000)

    const ready = await captureAndDiff({
      desktopCapturer: {
        getSources: vi.fn(async () => [
          { id: 'window:4096:0', display_id: '', name: 'VS Code', thumbnail: thumb }
        ])
      },
      getCaptureContext: () => ({
        settings: { ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS },
        observationSessionId: 'sess-jpeg'
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowMetadata: async () => makeForeground(),
      availabilityMonitor: createCaptureAvailabilityMonitor({ platform: 'win32' }),
      dwellTracker,
      anchorCache: new MemoryAnchorRingCache(),
      platform: 'win32',
      now: () => 108_000
    })

    expect(ready.kind).toBe('ready')
    if (ready.kind === 'ready') {
      expect(ready.currentFrame.pixelFormat).toBe('jpeg')
      expect(ready.currentFrame.bytes.byteLength).toBe(120_000)
    }
    expect(toJPEG).toHaveBeenCalledWith(85)
    expect(toJPEG).toHaveBeenCalledWith(72)
    expect(toPNG).not.toHaveBeenCalled()
  })
})
