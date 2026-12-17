import { describe, expect, it, vi } from 'vitest'

import type { ScreenObservationCaptureSettings } from '../../shared/electronIpcContract'
import { DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS } from '../persistence/screenObservationSettingsRepository'
import { captureAllowedWindow, type ScreenCaptureSource } from './captureAllowedWindow'

function makeSettings(
  overrides: Partial<ScreenObservationCaptureSettings>
): ScreenObservationCaptureSettings {
  return {
    ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS,
    ...overrides
  }
}

function createSource(id: string, name = 'Target Window'): ScreenCaptureSource {
  return {
    id,
    name,
    display_id: '',
    thumbnail: {
      isEmpty: () => false,
      getSize: () => ({ width: 1280, height: 720 }),
      toDataURL: () => 'data:image/png;base64,AAAA'
    }
  }
}

describe('captureAllowedWindow privacy pre-check and TOCTOU guard', () => {
  it('skips without calling desktopCapturer.getSources when pinned window is unselected', async () => {
    const getSources = vi.fn()
    const result = await captureAllowedWindow({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        observationSessionId: 'session-1',
        settings: makeSettings({
          mode: 'pinned_window',
          foregroundScope: 'all',
          pinnedSourceId: null,
          allowlist: []
        })
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowHandle: vi.fn(async () => '100')
    })

    expect(result).toEqual({ kind: 'skipped', reason: 'pinned_window_not_selected' })
    expect(getSources).not.toHaveBeenCalled()
  })

  it('skips without calling desktopCapturer.getSources when foreground window is not in allowlist', async () => {
    const getSources = vi.fn()
    const result = await captureAllowedWindow({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        observationSessionId: 'session-1',
        settings: makeSettings({
          mode: 'follow_foreground',
          foregroundScope: 'allowlist',
          pinnedSourceId: null,
          allowlist: ['window:200:0']
        })
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowHandle: vi.fn(async () => '100')
    })

    expect(result).toEqual({ kind: 'skipped', reason: 'active_window_not_allowed' })
    expect(getSources).not.toHaveBeenCalled()
  })

  it('aborts capture when foreground window switches mid-getSources (TOCTOU guard)', async () => {
    const getSources = vi.fn(async () => [
      createSource('window:100:0'),
      createSource('window:200:0')
    ])
    const getForegroundWindowHandle = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce('100')
      .mockResolvedValueOnce('200')

    const result = await captureAllowedWindow({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        observationSessionId: 'session-1',
        settings: makeSettings({
          mode: 'follow_foreground',
          foregroundScope: 'all',
          pinnedSourceId: null,
          allowlist: []
        })
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowHandle
    })

    expect(getSources).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ kind: 'skipped', reason: 'no_active_window' })
  })

  it('captures normally when foreground window stays stable and allowed', async () => {
    const getSources = vi.fn(async () => [createSource('window:200:0', 'VS Code')])
    const getForegroundWindowHandle = vi.fn(async () => '200')

    const result = await captureAllowedWindow({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        observationSessionId: 'session-1',
        settings: makeSettings({
          mode: 'follow_foreground',
          foregroundScope: 'allowlist',
          pinnedSourceId: null,
          allowlist: ['window:200:0']
        })
      }),
      getSelfSourceIds: () => ['window:999:0'],
      getForegroundWindowHandle
    })

    expect(result.kind).toBe('captured')
    if (result.kind === 'captured') {
      expect(result.sourceName).toBe('VS Code')
      expect(result.captureSessionId).toBe('session-1')
    }
  })

  it('skips without calling desktopCapturer.getSources when global observation is paused', async () => {
    const getSources = vi.fn()
    const getForegroundWindowHandle = vi.fn(async () => '200')

    const result = await captureAllowedWindow({
      desktopCapturer: { getSources },
      getCaptureContext: () => ({
        observationSessionId: 'session-1',
        settings: makeSettings({
          mode: 'follow_foreground',
          foregroundScope: 'all',
          pinnedSourceId: null,
          allowlist: []
        })
      }),
      getSelfSourceIds: () => [],
      getForegroundWindowHandle,
      isPaused: () => true
    })

    expect(result).toEqual({ kind: 'skipped', reason: 'observation_paused' })
    expect(getSources).not.toHaveBeenCalled()
    expect(getForegroundWindowHandle).not.toHaveBeenCalled()
  })
})
