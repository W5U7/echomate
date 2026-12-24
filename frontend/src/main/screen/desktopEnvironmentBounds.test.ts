// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import {
  ForegroundBoundsDebouncer,
  MIN_FOREGROUND_BOUNDS_DEBOUNCE_MS,
  normalizeForegroundWindowBoundsToDip,
  type DesktopDisplayInfo,
  type DesktopScreenCoordinatePort,
  type NormalizedForegroundWindowTarget
} from './desktopEnvironmentBounds'
import type { ForegroundWindowMetadata, WindowBounds } from './foregroundWindow'

function createWin32MixedDpiScreen(): {
  screen: DesktopScreenCoordinatePort
  screenToDipRect: ReturnType<typeof vi.fn>
} {
  // Display 1: 4K at 150% -> DIP 2560x1440 (physical 0..3840 x 0..2160)
  const primary: DesktopDisplayInfo = {
    id: 1,
    bounds: { x: 0, y: 0, width: 2560, height: 1440 },
    workArea: { x: 0, y: 0, width: 2560, height: 1392 },
    scaleFactor: 1.5
  }
  // Display 2: 1080p at 100% to the right -> DIP 2560..4480 (physical 3840..5760)
  const secondary: DesktopDisplayInfo = {
    id: 2,
    bounds: { x: 2560, y: 0, width: 1920, height: 1080 },
    workArea: { x: 2560, y: 0, width: 1920, height: 1040 },
    scaleFactor: 1
  }

  const screenToDipRect = vi.fn((_win: unknown, rect: WindowBounds): WindowBounds => {
    if (rect.x >= 3840) {
      return {
        x: Math.round(2560 + (rect.x - 3840)),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    }
    return {
      x: Math.round(rect.x / 1.5),
      y: Math.round(rect.y / 1.5),
      width: Math.round(rect.width / 1.5),
      height: Math.round(rect.height / 1.5)
    }
  })

  return {
    screenToDipRect,
    screen: {
      getPrimaryDisplay: () => primary,
      getAllDisplays: () => [primary, secondary],
      getDisplayMatching: (rect) => (rect.x + rect.width / 2 >= 2560 ? secondary : primary),
      screenToDipRect
    }
  }
}

function createDarwinMultiMonitorScreen(): {
  screen: DesktopScreenCoordinatePort
  screenToDipRect: ReturnType<typeof vi.fn>
} {
  // Primary MacBook Pro Retina (2x) with 38pt notch menu bar
  const retinaPrimary: DesktopDisplayInfo = {
    id: 10,
    bounds: { x: 0, y: 0, width: 1512, height: 982 },
    workArea: { x: 0, y: 38, width: 1512, height: 944 },
    scaleFactor: 2
  }
  // External non-Retina monitor positioned to the LEFT (negative X in Quartz DIP coordinates)
  const leftExternal: DesktopDisplayInfo = {
    id: 20,
    bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
    workArea: { x: -1920, y: 25, width: 1920, height: 1055 },
    scaleFactor: 1
  }

  // Must NEVER be called on darwin (Windows-only API in Electron)
  const screenToDipRect = vi.fn(() => {
    throw new Error('screenToDipRect must not be called on macOS')
  })

  return {
    screenToDipRect,
    screen: {
      getPrimaryDisplay: () => retinaPrimary,
      getAllDisplays: () => [retinaPrimary, leftExternal],
      getDisplayMatching: (rect) => (rect.x + rect.width / 2 < 0 ? leftExternal : retinaPrimary),
      screenToDipRect
    }
  }
}

describe('desktopEnvironmentBounds (Windows & macOS multi-monitor DPI normalization)', () => {
  it('win32: converts physical pixels via screenToDipRect and strips invisible DWM shadow frames', () => {
    const { screen, screenToDipRect } = createWin32MixedDpiScreen()
    const foreground: ForegroundWindowMetadata = {
      handle: '131642',
      title: 'main.ts - Visual Studio Code',
      appName: 'Visual Studio Code',
      processId: 4200,
      processPath: 'C:\\Program Files\\Code\\Code.exe',
      // Physical coords at 150% DPI with 11px invisible DWM shadow border on left/right/bottom
      bounds: { x: 589, y: 450, width: 1822, height: 1211 },
      contentBounds: { x: 600, y: 495, width: 1800, height: 1155 },
      platform: 'windows'
    }

    const target = normalizeForegroundWindowBoundsToDip(foreground, screen, {
      platform: 'win32',
      selfProcessId: 9999
    })

    expect(screenToDipRect).toHaveBeenCalledTimes(1)
    expect(target).not.toBeNull()
    expect(target!.bounds).toEqual({ x: 400, y: 300, width: 1200, height: 800 })
    expect(target!.scaleFactor).toBe(1.5)
    expect(target!.platform).toBe('win32')

    // Secondary 100% DPI monitor positioned to the right of 150% primary (physical x=4040 -> DIP x=2760)
    const secondaryTarget = normalizeForegroundWindowBoundsToDip(
      {
        handle: '131643',
        title: 'Docs - Edge',
        appName: 'msedge.exe',
        processId: 4300,
        processPath: '',
        bounds: { x: 4040, y: 240, width: 1000, height: 700 },
        platform: 'windows'
      },
      screen,
      { platform: 'win32', selfProcessId: 9999 }
    )
    expect(secondaryTarget).not.toBeNull()
    expect(secondaryTarget!.bounds).toEqual({ x: 2760, y: 240, width: 1000, height: 700 })
    expect(secondaryTarget!.scaleFactor).toBe(1)
    expect(secondaryTarget!.workArea.x).toBe(2560)
  })

  it('win32: falls back cleanly to display-aware physical-to-DIP conversion when screenToDipRect is unavailable', () => {
    const { screen } = createWin32MixedDpiScreen()
    const screenWithoutHelper: DesktopScreenCoordinatePort = {
      getPrimaryDisplay: screen.getPrimaryDisplay,
      getDisplayMatching: screen.getDisplayMatching,
      getAllDisplays: screen.getAllDisplays
    }

    const foreground: ForegroundWindowMetadata = {
      handle: '2001',
      title: 'Browser',
      appName: 'Chrome',
      processId: 3333,
      processPath: '',
      bounds: { x: 600, y: 450, width: 1800, height: 1200 },
      platform: 'windows'
    }

    const target = normalizeForegroundWindowBoundsToDip(foreground, screenWithoutHelper, {
      platform: 'win32',
      selfProcessId: 9999
    })

    expect(target?.bounds).toEqual({ x: 400, y: 300, width: 1200, height: 800 })
    expect(target?.scaleFactor).toBe(1.5)

    // Mixed-DPI secondary monitor (100% right of 150% primary -> physical origin 3840, DIP origin 2560)
    // must also convert accurately without screenToDipRect via adjacency physical-origin propagation!
    const secondaryTarget = normalizeForegroundWindowBoundsToDip(
      {
        handle: '2002',
        title: 'Docs - Edge',
        appName: 'msedge.exe',
        processId: 3334,
        processPath: '',
        bounds: { x: 4040, y: 240, width: 1000, height: 700 },
        platform: 'windows'
      },
      screenWithoutHelper,
      { platform: 'win32', selfProcessId: 9999 }
    )
    expect(secondaryTarget?.bounds).toEqual({ x: 2760, y: 240, width: 1000, height: 700 })
    expect(secondaryTarget?.scaleFactor).toBe(1)

    // High-DPI (350%-400%) DWM shadow border (28px physical) trims cleanly
    const hidpiTarget = normalizeForegroundWindowBoundsToDip(
      {
        handle: '2003',
        title: 'HiDPI App',
        appName: 'Code.exe',
        processId: 3335,
        processPath: '',
        bounds: { x: 572, y: 450, width: 1856, height: 1228 },
        contentBounds: { x: 600, y: 500, width: 1800, height: 1150 },
        platform: 'windows'
      },
      screen,
      { platform: 'win32', selfProcessId: 9999 }
    )
    expect(hidpiTarget?.bounds).toEqual({ x: 400, y: 300, width: 1200, height: 800 })
  })

  it('win32: rejects minimized sentinel (-32000), system shell, fullscreen, and EchoMate self windows', () => {
    const { screen } = createWin32MixedDpiScreen()

    // Minimized window sentinel
    expect(
      normalizeForegroundWindowBoundsToDip(
        {
          handle: '10',
          title: 'Minimized',
          appName: 'Code',
          processId: 500,
          processPath: '',
          bounds: { x: -32000, y: -32000, width: 160, height: 28 },
          platform: 'windows'
        },
        screen,
        { platform: 'win32', selfProcessId: 9999 }
      )
    ).toBeNull()

    // Windows system shell
    expect(
      normalizeForegroundWindowBoundsToDip(
        {
          handle: '11',
          title: 'Start',
          appName: 'StartMenuExperienceHost.exe',
          processId: 501,
          processPath: '',
          bounds: { x: 300, y: 300, width: 900, height: 900 },
          platform: 'windows'
        },
        screen,
        { platform: 'win32', selfProcessId: 9999 }
      )
    ).toBeNull()

    // Self PID excluded
    expect(
      normalizeForegroundWindowBoundsToDip(
        {
          handle: '12',
          title: 'EchoMate',
          appName: 'EchoMate',
          processId: 9999,
          processPath: '',
          bounds: { x: 600, y: 450, width: 1800, height: 1200 },
          platform: 'windows'
        },
        screen,
        { platform: 'win32', selfProcessId: 9999 }
      )
    ).toBeNull()

    // Self mediaSourceId excluded even if PID differs
    expect(
      normalizeForegroundWindowBoundsToDip(
        {
          handle: '131642',
          title: 'EchoMate Pet',
          appName: 'Electron',
          processId: 8888,
          processPath: '',
          bounds: { x: 600, y: 450, width: 1800, height: 1200 },
          platform: 'windows'
        },
        screen,
        { platform: 'win32', selfProcessId: 9999, selfSourceIds: ['window:131642:0'] }
      )
    ).toBeNull()
  })

  it('darwin: preserves Quartz DIP coordinates on Retina (2x) and negative-X external displays without double scaling', () => {
    const { screen, screenToDipRect } = createDarwinMultiMonitorScreen()

    // Safari on primary Retina (2x) display
    const safariOnRetina = normalizeForegroundWindowBoundsToDip(
      {
        handle: '5762',
        title: '', // Empty when screenRecordingPermission: false (zero TCC prompt)
        appName: 'Safari',
        processId: 410,
        processPath: '/Applications/Safari.app',
        bounds: { x: 180, y: 260, width: 1100, height: 680 },
        platform: 'macos'
      },
      screen,
      { platform: 'darwin', selfProcessId: 9999 }
    )

    expect(screenToDipRect).not.toHaveBeenCalled()
    expect(safariOnRetina).not.toBeNull()
    expect(safariOnRetina!.bounds).toEqual({ x: 180, y: 260, width: 1100, height: 680 })
    expect(safariOnRetina!.scaleFactor).toBe(2)
    expect(safariOnRetina!.workArea.y).toBe(38)

    // Terminal on external left monitor (negative X)
    const terminalOnLeft = normalizeForegroundWindowBoundsToDip(
      {
        handle: '5901',
        title: '',
        appName: 'Terminal',
        processId: 512,
        processPath: '/System/Applications/Utilities/Terminal.app',
        bounds: { x: -1600, y: 300, width: 900, height: 600 },
        platform: 'macos'
      },
      screen,
      { platform: 'darwin', selfProcessId: 9999 }
    )

    expect(terminalOnLeft).not.toBeNull()
    expect(terminalOnLeft!.bounds).toEqual({ x: -1600, y: 300, width: 900, height: 600 })
    expect(terminalOnLeft!.scaleFactor).toBe(1)
    expect(terminalOnLeft!.workArea.x).toBe(-1920)
  })

  it('darwin: rejects macOS system shell apps, fullscreen Spaces, and self windows', () => {
    const { screen } = createDarwinMultiMonitorScreen()

    for (const shellApp of ['Window Server', 'Dock', 'Control Center', 'Spotlight']) {
      expect(
        normalizeForegroundWindowBoundsToDip(
          {
            handle: '900',
            title: '',
            appName: shellApp,
            processId: 80,
            processPath: '',
            bounds: { x: 100, y: 260, width: 800, height: 500 },
            platform: 'macos'
          },
          screen,
          { platform: 'darwin', selfProcessId: 9999 }
        )
      ).toBeNull()
    }

    // Fullscreen macOS Space covering entire Retina display
    expect(
      normalizeForegroundWindowBoundsToDip(
        {
          handle: '901',
          title: '',
          appName: 'Visual Studio Code',
          processId: 400,
          processPath: '',
          bounds: { x: 0, y: 0, width: 1512, height: 982 },
          platform: 'macos'
        },
        screen,
        { platform: 'darwin', selfProcessId: 9999 }
      )
    ).toBeNull()

    // Self macOS window excluded
    expect(
      normalizeForegroundWindowBoundsToDip(
        {
          handle: '902',
          title: '',
          appName: 'EchoMate',
          processId: 9999,
          processPath: '',
          bounds: { x: 200, y: 260, width: 1000, height: 650 },
          platform: 'macos'
        },
        screen,
        { platform: 'darwin', selfProcessId: 9999 }
      )
    ).toBeNull()
  })
})

describe('ForegroundBoundsDebouncer (multi-monitor DPI scaling & jitter debounce)', () => {
  function makeTarget(
    handle: string,
    x: number,
    y: number,
    scaleFactor: number
  ): NormalizedForegroundWindowTarget {
    return {
      handle,
      bounds: { x, y, width: 1000, height: 650 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      displayBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      scaleFactor,
      platform: 'win32'
    }
  }

  it('enforces >= 250ms debounce during rapid cross-DPI drags and suppresses <= 3px rounding jitter', () => {
    vi.useFakeTimers()
    try {
      const emitted: Array<NormalizedForegroundWindowTarget | null> = []
      const debouncer = new ForegroundBoundsDebouncer({
        debounceMs: 100, // Deliberately below 250ms -> must clamp to >= 250ms
        jitterTolerancePx: 3,
        onEmit: (t) => emitted.push(t)
      })

      // Rapid cross-monitor drag updates every 80ms while transitioning from 1.5x to 1.0x
      debouncer.push(makeTarget('w1', 200, 300, 1.5))
      vi.advanceTimersByTime(80)
      debouncer.push(makeTarget('w1', 900, 300, 1.5))
      vi.advanceTimersByTime(80)
      debouncer.push(makeTarget('w1', 2600, 300, 1.0))

      // Before MIN_FOREGROUND_BOUNDS_DEBOUNCE_MS (250ms), nothing unstable is emitted
      vi.advanceTimersByTime(MIN_FOREGROUND_BOUNDS_DEBOUNCE_MS - 10)
      expect(emitted).toHaveLength(0)

      // Once settled for 250ms, final cross-DPI bounds emit once
      vi.advanceTimersByTime(20)
      expect(emitted).toHaveLength(1)
      expect(emitted[0]?.bounds.x).toBe(2600)
      expect(emitted[0]?.scaleFactor).toBe(1.0)

      // Sub-pixel rounding jitter (<= 3px) on same handle & scale is suppressed
      debouncer.push(makeTarget('w1', 2602, 298, 1.0))
      vi.advanceTimersByTime(500)
      expect(emitted).toHaveLength(1)

      // Genuine move (> 3px) emits after debounce
      debouncer.push(makeTarget('w1', 2640, 310, 1.0))
      vi.advanceTimersByTime(MIN_FOREGROUND_BOUNDS_DEBOUNCE_MS + 10)
      expect(emitted).toHaveLength(2)
      expect(emitted[1]?.bounds.x).toBe(2640)
    } finally {
      vi.useRealTimers()
    }
  })

  it('invalidates cached bounds and holds DPI settle cooldown on display-metrics-changed', () => {
    vi.useFakeTimers()
    try {
      const emitted: Array<NormalizedForegroundWindowTarget | null> = []
      const debouncer = new ForegroundBoundsDebouncer({
        debounceMs: 260,
        dpiSettleCooldownMs: 320,
        onEmit: (t) => emitted.push(t)
      })

      debouncer.push(makeTarget('w1', 400, 300, 1.25))
      vi.advanceTimersByTime(270)
      expect(emitted).toHaveLength(1)

      // OS fires display-metrics-changed (e.g. user changes scaling 125% -> 150% or plugs Retina monitor)
      debouncer.notifyDisplayMetricsChanged()
      expect(emitted).toHaveLength(2)
      expect(emitted[1]).toBeNull()

      // Half-scaled intermediate rect during cooldown is held until DPI settles
      debouncer.push(makeTarget('w1', 400, 300, 1.5))
      vi.advanceTimersByTime(270)
      expect(emitted).toHaveLength(2)

      vi.advanceTimersByTime(60)
      expect(emitted).toHaveLength(3)
      expect(emitted[2]?.scaleFactor).toBe(1.5)
    } finally {
      vi.useRealTimers()
    }
  })
})
