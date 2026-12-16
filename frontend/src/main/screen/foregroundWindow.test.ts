import { describe, expect, it } from 'vitest'

import {
  desktopCaptureSourceMatchesWindowHandle,
  normalizeNativeWindowId,
  resolveScaledWindowDimensions,
  windowHandleMatchesAnySourceId
} from './foregroundWindow'
import {
  resolveCaptureThumbnailSizeFromBounds,
  resolveDiffThumbnailSize
} from './resolveThumbnailSize'

describe('foregroundWindow handle normalization and multi-monitor DPI bounds', () => {
  it('normalizes Windows 32-bit unsigned handles including negative signed and 64-bit pointer forms', () => {
    expect(normalizeNativeWindowId(131642, 'win32')).toBe('131642')
    expect(normalizeNativeWindowId(-1, 'windows')).toBe('4294967295')
    expect(normalizeNativeWindowId('0x000100000002023a', 'win32')).toBe('131642')
    expect(normalizeNativeWindowId(Number.NaN, 'win32')).toBeNull()
    expect(normalizeNativeWindowId('', 'win32')).toBeNull()
  })

  it('preserves full integer handle on macOS and Linux', () => {
    expect(normalizeNativeWindowId(9876543210, 'macos')).toBe('9876543210')
    expect(normalizeNativeWindowId(42, 'linux')).toBe('42')
  })

  it('matches Electron desktopCapturer window source IDs against normalized handles', () => {
    expect(desktopCaptureSourceMatchesWindowHandle('window:131642:0', '131642', 'win32')).toBe(true)
    expect(desktopCaptureSourceMatchesWindowHandle('window:-1:0', '4294967295', 'win32')).toBe(true)
    expect(desktopCaptureSourceMatchesWindowHandle('screen:0:0', '0', 'win32')).toBe(false)
    expect(
      windowHandleMatchesAnySourceId('131642', ['window:999:0', 'window:131642:1'], 'win32')
    ).toBe(true)
  })

  it('scales multi-monitor bounds by matching display DPI and clamps capture size to <= 1280x720', () => {
    const displayLookup = {
      getDisplayMatching: (rect: { x: number; y: number }) =>
        rect.x < 0 ? { scaleFactor: 2 } : { scaleFactor: 1.5 }
    }

    // Secondary HiDPI monitor at negative X coordinates
    expect(
      resolveScaledWindowDimensions({ x: -1200, y: 100, width: 800, height: 600 }, displayLookup)
    ).toEqual({ width: 1600, height: 1200 })

    expect(
      resolveCaptureThumbnailSizeFromBounds(
        { x: -1200, y: 100, width: 800, height: 600 },
        displayLookup
      )
    ).toEqual({ width: 960, height: 720 })

    // Portrait window keeps aspect ratio cleanly for both capture and diff thumbnails
    expect(
      resolveCaptureThumbnailSizeFromBounds(
        { x: 50, y: 50, width: 400, height: 900 },
        displayLookup
      )
    ).toEqual({ width: 320, height: 720 })
    expect(resolveDiffThumbnailSize(320, 720)).toEqual({ width: 32, height: 72 })

    // Invalid bounds fall back safely to 1280x720
    expect(resolveCaptureThumbnailSizeFromBounds(null, displayLookup)).toEqual({
      width: 1280,
      height: 720
    })
  })
})
