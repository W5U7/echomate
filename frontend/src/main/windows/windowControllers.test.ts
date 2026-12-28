// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { BrowserWindow, Menu, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { IPC_CHANNELS, type ProactiveContextAnchor } from '../../shared/electronIpcContract'
import { MainWindowSettingsRepository } from '../persistence/mainWindowSettingsRepository'
import { ServerConfigRepository } from '../persistence/serverConfigRepository'
import type { NormalizedForegroundWindowTarget } from '../screen/desktopEnvironmentBounds'
import type {
  DesktopEnvironmentConfig,
  DesktopEnvironmentListeners,
  DesktopEnvironmentService
} from '../screen/desktopEnvironmentService'
import type { DesktopWorkRhythmSnapshot } from '../screen/desktopWorkRhythmMonitor'
import { Live2DPetWindowController } from './live2DPetWindowController'
import { MainWindowController } from './mainWindowController'

type MockWindowHarness = {
  window: BrowserWindow
  webContents: WebContents
  emitter: EventEmitter
  webContentsEmitter: EventEmitter
  sent: Array<{ channel: string; args: unknown[] }>
  setLoading: (loading: boolean) => void
  destroy: () => void
}

function createMockWindow(initialLoading = true): MockWindowHarness {
  const emitter = new EventEmitter()
  const webContentsEmitter = new EventEmitter()
  const sent: Array<{ channel: string; args: unknown[] }> = []
  let loading = initialLoading
  let destroyed = false
  let visible = false
  let bounds = { x: 100, y: 100, width: 360, height: 520 }

  const webContents = Object.assign(webContentsEmitter, {
    id: Math.floor(Math.random() * 100_000) + 1,
    isDestroyed: () => destroyed,
    isLoading: () => loading,
    send: (channel: string, ...args: unknown[]) => {
      sent.push({ channel, args })
    }
  }) as unknown as WebContents

  const window = Object.assign(emitter, {
    webContents,
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    isMinimized: () => false,
    isMaximized: () => false,
    restore: vi.fn(),
    show: vi.fn(() => {
      visible = true
      emitter.emit('show')
    }),
    hide: vi.fn(() => {
      visible = false
      emitter.emit('hide')
    }),
    focus: vi.fn(),
    close: vi.fn(() => {
      destroyed = true
      visible = false
      emitter.emit('closed')
    }),
    moveTop: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setVisibleOnAllWorkspaces: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    getBounds: vi.fn(() => ({ ...bounds })),
    setBounds: vi.fn((next: typeof bounds) => {
      bounds = { ...next }
    }),
    setPosition: vi.fn((x: number, y: number) => {
      for (const [index, value] of [x, y].entries()) {
        if (typeof value !== 'number' || !Number.isInteger(value) || Object.is(value, -0)) {
          throw new TypeError(
            `Error processing argument at index ${index}, conversion failure from `
          )
        }
      }
      bounds = { ...bounds, x, y }
    })
  }) as unknown as BrowserWindow

  return {
    window,
    webContents,
    emitter,
    webContentsEmitter,
    sent,
    setLoading: (next: boolean) => {
      loading = next
    },
    destroy: () => {
      destroyed = true
      emitter.emit('closed')
    }
  }
}

function createMainController(...windows: BrowserWindow[]): MainWindowController {
  const queue = [...windows]
  return new MainWindowController({
    platform: 'win32',
    icon: undefined,
    preloadPath: '/preload.js',
    createBrowserWindow: () => queue.shift()!,
    loadRenderer: vi.fn(),
    handleClose: vi.fn()
  })
}

function createPetController(window: BrowserWindow): Live2DPetWindowController {
  const workArea = { x: 0, y: 0, width: 1920, height: 1080 }
  return new Live2DPetWindowController({
    icon: undefined,
    preloadPath: '/preload.js',
    screen: {
      getPrimaryDisplay: () => ({ workArea }),
      getDisplayMatching: () => ({ workArea })
    },
    persistence: { read: () => ({}), save: vi.fn(), scheduleSave: vi.fn() },
    createBrowserWindow: () => window,
    loadRenderer: vi.fn(),
    buildMenu: () => ({ popup: vi.fn() }) as unknown as Menu,
    showMainWindow: vi.fn(),
    onVisibilityChanged: vi.fn()
  })
}

describe('MainWindowController openMainChat loading queue', () => {
  it('queues openMainChat during initial load and flushes via sendToRenderer on did-finish-load', () => {
    const harness = createMockWindow(true)
    const controller = createMainController(harness.window)

    const anchor: ProactiveContextAnchor = {
      characterId: 7,
      proactiveMessageId: 42,
      observationId: 'obs-1',
      interactionId: 'int-1',
      bubbleText: '你在调试测试吗？'
    }

    controller.openMainChat(anchor)
    expect(harness.sent).toEqual([])

    harness.setLoading(false)
    harness.webContentsEmitter.emit('did-finish-load')

    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.openMainChat,
      args: [anchor]
    })

    // Once loaded, subsequent openMainChat dispatches immediately
    harness.sent.length = 0
    controller.openMainChat({ ...anchor, proactiveMessageId: 43 })
    expect(harness.sent).toEqual([
      {
        channel: IPC_CHANNELS.live2dPet.openMainChat,
        args: [{ ...anchor, proactiveMessageId: 43 }]
      }
    ])
  })

  it('clears stale pending openMainChat and navigate payloads on render-process-gone and closed', () => {
    const first = createMockWindow(true)
    const second = createMockWindow(true)
    const controller = createMainController(first.window, second.window)

    const anchor: ProactiveContextAnchor = {
      characterId: 9,
      proactiveMessageId: 99,
      observationId: 'obs-stale',
      interactionId: 'int-stale',
      bubbleText: '旧的弹窗气泡'
    }

    controller.openMainChat(anchor)
    controller.navigate({ path: '/dashboard', characterId: 9 })
    // Window crashes before did-finish-load -> stale queues must be discarded
    first.webContentsEmitter.emit('render-process-gone')
    first.setLoading(false)
    first.webContentsEmitter.emit('did-finish-load')
    expect(
      first.sent.filter((item) => item.channel === IPC_CHANNELS.live2dPet.openMainChat)
    ).toEqual([])
    expect(first.sent.filter((item) => item.channel === IPC_CHANNELS.mainWindow.navigate)).toEqual(
      []
    )

    // Queue again while loading, then close window before did-finish-load -> new window must NOT replay stale payloads
    first.setLoading(true)
    controller.openMainChat(anchor)
    controller.navigate({ path: '/dashboard', characterId: 9 })
    first.destroy()

    controller.show()
    second.setLoading(false)
    second.webContentsEmitter.emit('did-finish-load')
    expect(
      second.sent.filter((item) => item.channel === IPC_CHANNELS.live2dPet.openMainChat)
    ).toEqual([])
    expect(second.sent.filter((item) => item.channel === IPC_CHANNELS.mainWindow.navigate)).toEqual(
      []
    )
  })
})

describe('Live2DPetWindowController toggleQuickReply first-open race', () => {
  it('queues first Alt+Space toggleQuickReply until the pet renderer fetches getSyncSnapshot', () => {
    const harness = createMockWindow(true)
    const controller = createPetController(harness.window)

    // Returns false before any character is selected
    expect(controller.toggleQuickReply()).toBe(false)

    // Select a character without creating the pet window yet
    controller.handleCommand({
      type: 'select-character',
      characterId: 5,
      modelId: 'pixel-cat',
      emotion: 'happy'
    })

    // First Alt+Space creates the window while renderer is still loading -> must NOT drop command
    expect(controller.toggleQuickReply()).toBe(true)
    expect(harness.sent.filter((item) => item.channel === IPC_CHANNELS.live2dPet.command)).toEqual(
      []
    )

    // Main window calling getSyncSnapshot() does NOT flush pet-only readiness
    controller.getSyncSnapshot()
    expect(harness.sent.filter((item) => item.channel === IPC_CHANNELS.live2dPet.command)).toEqual(
      []
    )

    // Pet renderer mounts, registers onCommand, and invokes getSyncSnapshot(sender) -> flushes toggle-quick-reply
    harness.setLoading(false)
    const snapshot = controller.getSyncSnapshot(harness.webContents)
    expect(snapshot.context.characterId).toBe(5)
    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [{ type: 'toggle-quick-reply' }]
    })

    // Subsequent toggleQuickReply dispatches immediately
    harness.sent.length = 0
    expect(controller.toggleQuickReply()).toBe(true)
    expect(harness.sent).toEqual([
      {
        channel: IPC_CHANNELS.live2dPet.command,
        args: [{ type: 'toggle-quick-reply' }]
      }
    ])
  })

  it('dispatches toggleQuickReply immediately after getSyncSnapshot(sender) even while subresources keep isLoading() true', () => {
    const harness = createMockWindow(true)
    const controller = createPetController(harness.window)

    controller.open({
      characterId: 8,
      modelId: 'pixel-slime',
      emotion: 'calm'
    })
    // Vue onMounted calls getSyncSnapshot(sender) BEFORE window.onload (webContents.isLoading() is still true)
    controller.getSyncSnapshot(harness.webContents)
    harness.sent.length = 0

    // Alt+Space pressed while isLoading() is still true must NOT be stranded in pendingQuickReplyToggle
    expect(controller.toggleQuickReply()).toBe(true)
    expect(harness.sent).toEqual([
      {
        channel: IPC_CHANNELS.live2dPet.command,
        args: [{ type: 'toggle-quick-reply' }]
      }
    ])
  })

  it('Phase 2 METRIC-E7: distinguishes temporary try-on from applying species to profile and supports manual screen observe in context menu', () => {
    const harness = createMockWindow(false)
    let capturedMenuTemplate: Array<{
      label?: string
      submenu?: Array<{ label?: string; click?: () => void }>
      click?: () => void
    }> = []
    const workArea = { x: 0, y: 0, width: 1920, height: 1080 }
    let savedState: Record<string, unknown> = {}
    const controller = new Live2DPetWindowController({
      icon: undefined,
      preloadPath: '/preload.js',
      screen: {
        getPrimaryDisplay: () => ({ workArea }),
        getDisplayMatching: () => ({ workArea })
      },
      persistence: {
        read: () => savedState,
        save: (state) => {
          savedState = { ...state }
        },
        scheduleSave: vi.fn()
      },
      createBrowserWindow: () => harness.window,
      loadRenderer: vi.fn(),
      buildMenu: (template) => {
        capturedMenuTemplate = template as typeof capturedMenuTemplate
        return { popup: vi.fn() } as unknown as Menu
      },
      showMainWindow: vi.fn(),
      onVisibilityChanged: vi.fn()
    })

    controller.open({
      characterId: 7,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    controller.setRendererPreferences({ pixelStyleOverride: 'slime' })
    harness.sent.length = 0

    controller.showContextMenu()
    const styleSubmenu = capturedMenuTemplate.find((item) => item.label === '桌宠风格')?.submenu
    expect(styleSubmenu?.some((item) => item.label === '临时试穿 · 像素史莱姆')).toBe(true)
    const applyItem = styleSubmenu?.find((item) =>
      item.label?.includes('应用「像素史莱姆」为当前伙伴形态')
    )
    expect(applyItem).toBeDefined()
    applyItem?.click?.()

    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [{ type: 'apply-style-to-profile', characterId: 7, modelId: 'pixel-slime' }]
    })

    const observeItem = capturedMenuTemplate.find((item) => item.label === '让 TA 看看当前屏幕')
    expect(observeItem).toBeDefined()
    observeItem?.click?.()
    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [{ type: 'trigger-manual-observe' }]
    })
  })

  it('Phase 3 (win32 & darwin): supports window-perch follow/release, work-rhythm forwarding, DPI debounce notify, and user-closable toggles', () => {
    vi.useFakeTimers()
    try {
      const harness = createMockWindow(false)
      let listeners: DesktopEnvironmentListeners = {}
      let latestTarget: NormalizedForegroundWindowTarget | null = null
      let latestRhythm: DesktopWorkRhythmSnapshot = {
        state: 'active',
        idleSeconds: 0,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: false
      }
      const setActive = vi.fn()
      const setConfig = vi.fn((config: DesktopEnvironmentConfig) => {
        void config
      })
      const setPowerPaused = vi.fn()
      const notifyDisplayMetricsChanged = vi.fn()
      const mockEnv: DesktopEnvironmentService = {
        setListeners: (next) => {
          listeners = { ...next }
        },
        setActive,
        setConfig,
        setPowerPaused,
        notifyDisplayMetricsChanged,
        getLatestForegroundTarget: () => latestTarget,
        getLatestWorkRhythm: () => latestRhythm,
        pollOnce: vi.fn().mockResolvedValue(undefined),
        dispose: vi.fn()
      }

      const macWorkArea = { x: 0, y: 38, width: 1512, height: 944 }
      let savedState: Record<string, unknown> = {}
      let capturedMenuTemplate: Array<{
        label?: string
        checked?: boolean
        click?: () => void
      }> = []

      const controller = new Live2DPetWindowController({
        platform: 'darwin',
        icon: undefined,
        preloadPath: '/preload.js',
        screen: {
          getPrimaryDisplay: () => ({ workArea: macWorkArea }),
          getDisplayMatching: () => ({ workArea: macWorkArea })
        },
        persistence: {
          read: () => savedState,
          save: (state) => {
            savedState = { ...state }
          },
          scheduleSave: vi.fn()
        },
        desktopEnvironment: mockEnv,
        createBrowserWindow: () => harness.window,
        loadRenderer: vi.fn(),
        buildMenu: (template) => {
          capturedMenuTemplate = template as typeof capturedMenuTemplate
          return { popup: vi.fn() } as unknown as Menu
        },
        showMainWindow: vi.fn(),
        onVisibilityChanged: vi.fn()
      })

      // Open cat pet window on macOS (windowPerchEnabled & workRhythmEnabled default ON and user-closable)
      const opened = controller.open({
        characterId: 3,
        modelId: 'pixel-cat',
        emotion: 'calm'
      })
      expect(opened.windowPerchEnabled).toBe(true)
      expect(opened.workRhythmEnabled).toBe(true)
      harness.window.show()
      expect(setActive).toHaveBeenLastCalledWith(true)

      // 1. Work rhythm update forwards cleanly to renderer
      latestRhythm = {
        state: 'focused',
        idleSeconds: 5,
        continuousActiveMinutes: 60,
        windowSwitchesPerMin: 0.33,
        sedentaryReminderDue: true
      }
      listeners.onWorkRhythmChanged?.(latestRhythm)
      expect(harness.sent).toContainEqual({
        channel: IPC_CHANNELS.live2dPet.command,
        args: [
          {
            type: 'desktop-rhythm-update',
            enabled: true,
            state: 'focused',
            idleSeconds: 5,
            continuousActiveMinutes: 60,
            windowSwitchesPerMin: 0.33,
            sedentaryReminderDue: true
          }
        ]
      })

      // 2. Foreground window appears; dragging & dropping cat onto its titlebar magnetically snaps & follows moves
      const safariTarget: NormalizedForegroundWindowTarget = {
        handle: '5762',
        bounds: { x: 200, y: 460, width: 960, height: 480 },
        workArea: macWorkArea,
        displayBounds: { x: 0, y: 0, width: 1512, height: 982 },
        scaleFactor: 2,
        platform: 'darwin'
      }
      latestTarget = safariTarget
      listeners.onForegroundTargetChanged?.(safariTarget)

      // Cat feet rest at window.y + (520 - 24) = safari.y (460) -> restY = -36
      harness.window.setPosition(480, -24)
      controller.beginDrag({ screenX: 500, screenY: 100 })
      controller.moveDrag({ screenX: 500, screenY: 100 })
      controller.endDrag()

      expect(harness.window.getBounds().y).toBe(-36)
      expect(harness.sent).toContainEqual({
        channel: IPC_CHANNELS.live2dPet.command,
        args: [{ type: 'desktop-perch-state', perched: true, surface: 'window-top' }]
      })

      // Moving foreground window right by +60 and down by +40 smoothly moves perched pet
      const movedSafari: NormalizedForegroundWindowTarget = {
        ...safariTarget,
        bounds: { x: 260, y: 500, width: 960, height: 480 }
      }
      latestTarget = movedSafari
      listeners.onForegroundTargetChanged?.(movedSafari)
      expect(harness.window.getBounds().x).toBe(540)
      expect(harness.window.getBounds().y).toBe(4)

      // 3. Display metrics change triggers DPI debounce invalidation and clears active perch
      controller.ensureOnVisibleDisplay()
      expect(notifyDisplayMetricsChanged).toHaveBeenCalledTimes(1)
      expect(harness.sent).toContainEqual({
        channel: IPC_CHANNELS.live2dPet.command,
        args: [{ type: 'desktop-perch-state', perched: false, surface: 'none' }]
      })

      // 4. Context menu exposes user-closable switches for both features
      controller.showContextMenu()
      const perchItem = capturedMenuTemplate.find((item) => item.label === '窗口顶栏栖息')
      const rhythmItem = capturedMenuTemplate.find((item) => item.label === '系统节拍感知')
      expect(perchItem?.checked).toBe(true)
      expect(rhythmItem?.checked).toBe(true)

      perchItem?.click?.()
      rhythmItem?.click?.()
      expect(controller.result().windowPerchEnabled).toBe(false)
      expect(controller.result().workRhythmEnabled).toBe(false)
      expect(savedState.windowPerchEnabled).toBe(false)
      expect(savedState.workRhythmEnabled).toBe(false)
      expect(setConfig).toHaveBeenLastCalledWith({
        windowPerchEnabled: false,
        workRhythmEnabled: false
      })
      expect(harness.sent).toContainEqual({
        channel: IPC_CHANNELS.live2dPet.command,
        args: [
          {
            type: 'desktop-rhythm-update',
            enabled: false,
            state: 'active',
            idleSeconds: 0,
            continuousActiveMinutes: 0,
            windowSwitchesPerMin: 0,
            sedentaryReminderDue: false
          }
        ]
      })

      // 5. Re-enabling work rhythm clears stale sedentaryReminderDue and getSyncSnapshot never replays one-shot reminders
      controller.setWorkRhythmEnabled(true)
      listeners.onWorkRhythmChanged?.({
        state: 'focused',
        idleSeconds: 1,
        continuousActiveMinutes: 60,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: true
      })
      harness.sent.length = 0
      controller.getSyncSnapshot(harness.webContents)
      expect(harness.sent).toContainEqual({
        channel: IPC_CHANNELS.live2dPet.command,
        args: [
          {
            type: 'desktop-rhythm-update',
            enabled: true,
            state: 'focused',
            idleSeconds: 1,
            continuousActiveMinutes: 60,
            windowSwitchesPerMin: 0,
            sedentaryReminderDue: false
          }
        ]
      })

      // 6. Disabling alwaysOnTop on macOS while perched above workArea.y clears perch and clamps window >= workArea.y
      controller.setWindowPerchEnabled(true)
      listeners.onForegroundTargetChanged?.(safariTarget)
      harness.window.setPosition(480, -30)
      controller.beginDrag({ screenX: 500, screenY: 100 })
      controller.moveDrag({ screenX: 500, screenY: 100 })
      controller.endDrag()
      expect(harness.window.getBounds().y).toBe(-36)

      harness.sent.length = 0
      controller.setAlwaysOnTop(false)
      expect(harness.window.getBounds().y).toBeGreaterThanOrEqual(macWorkArea.y)
      expect(harness.sent).toContainEqual({
        channel: IPC_CHANNELS.live2dPet.command,
        args: [{ type: 'desktop-perch-state', perched: false, surface: 'none' }]
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('Phase 3 edge cases: resolves stacked vertical monitors by opaque body, snaps gentle gravity placement, clears side-cling on character switch, and hydrates persisted flags before early toggles', () => {
    const harness = createMockWindow(false)
    let listeners: DesktopEnvironmentListeners = {}
    const topWorkArea = { x: 0, y: -1080, width: 1920, height: 1080 }
    const bottomWorkArea = { x: 0, y: 0, width: 1920, height: 1040 }
    let persisted: Record<string, unknown> = {
      alwaysOnTop: false,
      gravityEnabled: true,
      windowPerchEnabled: false,
      workRhythmEnabled: true
    }

    const mockEnv: DesktopEnvironmentService = {
      setListeners: (next) => {
        listeners = { ...next }
      },
      setActive: vi.fn(),
      setConfig: vi.fn(),
      setPowerPaused: vi.fn(),
      notifyDisplayMetricsChanged: vi.fn(),
      getLatestForegroundTarget: () => null,
      getLatestWorkRhythm: () => ({
        state: 'active',
        idleSeconds: 0,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: false
      }),
      pollOnce: vi.fn().mockResolvedValue(undefined),
      dispose: vi.fn()
    }

    const controller = new Live2DPetWindowController({
      platform: 'win32',
      icon: undefined,
      preloadPath: '/preload.js',
      screen: {
        getPrimaryDisplay: () => ({ workArea: bottomWorkArea }),
        getDisplayMatching: (rect) =>
          rect.y + rect.height / 2 < 0 ? { workArea: topWorkArea } : { workArea: bottomWorkArea }
      },
      persistence: {
        read: () => ({ ...persisted }),
        save: (state) => {
          persisted = { ...state }
        },
        scheduleSave: vi.fn()
      },
      desktopEnvironment: mockEnv,
      createBrowserWindow: () => harness.window,
      loadRenderer: vi.fn(),
      buildMenu: () => ({ popup: vi.fn() }) as unknown as Menu,
      showMainWindow: vi.fn(),
      onVisibilityChanged: vi.fn()
    })

    // 1. Toggling workRhythmEnabled BEFORE create()/getSyncSnapshot() must preserve other persisted flags!
    controller.setWorkRhythmEnabled(false)
    expect(persisted.alwaysOnTop).toBe(false)
    expect(persisted.gravityEnabled).toBe(true)
    expect(persisted.windowPerchEnabled).toBe(false)
    expect(persisted.workRhythmEnabled).toBe(false)

    // 2. Open slime with gravity ON + windowPerch ON on stacked vertical dual monitors
    controller.setWindowPerchEnabled(true)
    controller.open({ characterId: 10, modelId: 'pixel-slime', emotion: 'calm' })
    harness.window.show()

    const bottomMonitorWindow: NormalizedForegroundWindowTarget = {
      handle: '7001',
      bounds: { x: 400, y: 240, width: 960, height: 600 },
      workArea: bottomWorkArea,
      displayBounds: { x: 0, y: 0, width: 1920, height: 1080 },
      scaleFactor: 1,
      platform: 'win32'
    }
    listeners.onForegroundTargetChanged?.(bottomMonitorWindow)

    // Place slime near bottom monitor window's top bar (window.y = -246 -> >50% transparent top on upper monitor,
    // while opaque slime body is 100% on bottom monitor!) and gently release with gravityEnabled=true -> must snap!
    harness.window.setPosition(600, -246)
    controller.beginDrag({ screenX: 700, screenY: 100 })
    controller.moveDrag({ screenX: 700, screenY: 100 })
    controller.endDrag()
    // restY = 240 - (520 - 24) = -256
    expect(harness.window.getBounds().y).toBe(-256)
    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [{ type: 'desktop-perch-state', perched: true, surface: 'window-top' }]
    })

    // 3. Slime gently placed against window left side-edge clings, then switching character to cat detaches side-cling!
    // Slime right body edge at x + (360 - 84) = 400 -> leftClingX = 124
    harness.window.setPosition(116, 200)
    controller.beginDrag({ screenX: 200, screenY: 300 })
    controller.moveDrag({ screenX: 200, screenY: 300 })
    controller.endDrag()
    expect(harness.window.getBounds().x).toBe(124)
    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [{ type: 'desktop-perch-state', perched: true, surface: 'window-side-left' }]
    })

    // Switch character directly to cat via select-character (no pixelStyleOverride involved) -> clears side-cling!
    harness.sent.length = 0
    controller.handleCommand({
      type: 'select-character',
      characterId: 11,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [{ type: 'desktop-perch-state', perched: false, surface: 'none' }]
    })

    // Clean up any active gravity simulation timer
    controller.setGravityEnabled(false)
  })

  it('Phase 3 Bug 1 & Bug 2: preserves edge-flush & stacked-monitor bounds across create/setScale/ensureOnVisibleDisplay and syncs viewportInsets only when changed', () => {
    const topWorkArea = { x: 0, y: -1080, width: 1920, height: 1080 }
    const bottomWorkArea = { x: 0, y: 0, width: 1920, height: 1040 }
    let harness!: MockWindowHarness
    let createdBounds: { x?: number; y?: number; width?: number; height?: number } | null = null
    let persisted: Record<string, unknown> = {
      bounds: { x: -100, y: 544, width: 360, height: 520 },
      scaleMultiplier: 1,
      alwaysOnTop: true,
      rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null }
    }

    const controller = new Live2DPetWindowController({
      platform: 'win32',
      icon: undefined,
      preloadPath: '/preload.js',
      screen: {
        getPrimaryDisplay: () => ({ workArea: bottomWorkArea }),
        getDisplayMatching: (rect) =>
          rect.y + rect.height / 2 < 0 ? { workArea: topWorkArea } : { workArea: bottomWorkArea }
      },
      persistence: {
        read: () => ({ ...persisted }),
        save: (state) => {
          persisted = { ...state }
        },
        scheduleSave: vi.fn()
      },
      createBrowserWindow: (options) => {
        createdBounds = {
          x: options.x,
          y: options.y,
          width: options.width,
          height: options.height
        }
        harness = createMockWindow(false)
        harness.window.setBounds({
          x: options.x ?? 0,
          y: options.y ?? 0,
          width: options.width ?? 360,
          height: options.height ?? 520
        })
        return harness.window
      },
      loadRenderer: vi.fn(),
      buildMenu: () => ({ popup: vi.fn() }) as unknown as Menu,
      showMainWindow: vi.fn(),
      onVisibilityChanged: vi.fn()
    })

    // 1. create() restores flush-left cat at x = -100, y = 544 instead of jumping to x = 0
    controller.create()
    expect(createdBounds).toEqual({ x: -100, y: 544, width: 360, height: 520 })

    // 2. getSyncSnapshot(sender) includes exact viewportInsets for flush-left + flush-taskbar overhang
    const snap = controller.getSyncSnapshot(harness.webContents)
    expect(snap.viewportInsets).toEqual({ left: 100, right: 0, top: 0, bottom: 24 })

    // 3. ensureOnVisibleDisplay() preserves flush-left edge & emits zero duplicate viewport-insets-update
    harness.sent.length = 0
    controller.ensureOnVisibleDisplay()
    expect(harness.window.getBounds()).toEqual({ x: -100, y: 544, width: 360, height: 520 })
    expect(
      harness.sent.filter(
        (item) =>
          item.channel === IPC_CHANNELS.live2dPet.command &&
          (item.args[0] as { type?: string })?.type === 'viewport-insets-update'
      )
    ).toHaveLength(0)

    // 4. setScale(1.5) keeps opaque cat body flush left (x = -150) & emits updated viewportInsets once
    controller.setScale(1.5)
    expect(harness.window.getBounds().x).toBe(-150)
    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [
        {
          type: 'viewport-insets-update',
          insets: { left: 150, right: 0, top: 0, bottom: 35 }
        }
      ]
    })

    // 5. Dragging inside middle of screen emits {0,0,0,0} ONCE and does NOT spam while still inside
    controller.setScale(1)
    harness.window.setPosition(500, 200)
    harness.sent.length = 0
    controller.beginDrag({ screenX: 500, screenY: 200 })
    controller.moveDrag({ screenX: 520, screenY: 220 })
    controller.moveDrag({ screenX: 560, screenY: 240 })
    controller.moveDrag({ screenX: 600, screenY: 260 })
    controller.endDrag()
    const insetUpdates = harness.sent.filter(
      (item) =>
        item.channel === IPC_CHANNELS.live2dPet.command &&
        (item.args[0] as { type?: string })?.type === 'viewport-insets-update'
    )
    expect(insetUpdates).toHaveLength(1)
    expect(insetUpdates[0].args[0]).toEqual({
      type: 'viewport-insets-update',
      insets: { left: 0, right: 0, top: 0, bottom: 0 }
    })

    // 6. Stacked vertical monitors: top-overhanging slime stays on bottom monitor on ensureOnVisibleDisplay & setScale
    controller.handleCommand({
      type: 'select-character',
      characterId: 22,
      modelId: 'pixel-slime',
      emotion: 'calm'
    })
    harness.window.setBounds({ x: 600, y: -256, width: 360, height: 520 })
    harness.sent.length = 0
    controller.ensureOnVisibleDisplay()
    expect(harness.window.getBounds()).toEqual({ x: 600, y: -256, width: 360, height: 520 })
    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [
        {
          type: 'viewport-insets-update',
          insets: { left: 0, right: 0, top: 256, bottom: 0 }
        }
      ]
    })

    // Rescaling top-overhanging slime from 1.0x -> 1.5x keeps it on bottom monitor instead of jumping to top monitor!
    controller.setScale(1.5)
    expect(harness.window.getBounds().y).toBeGreaterThanOrEqual(-500)
    expect(harness.window.getBounds().y + harness.window.getBounds().height).toBeGreaterThan(0)

    // 7. Switching style from cat (insets.left=100) to slime (insets.left=84) while flush left re-clamps x to -84 (no opaque body clipping!)
    controller.setScale(1)
    controller.handleCommand({
      type: 'select-character',
      characterId: 23,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    harness.window.setBounds({ x: -100, y: 544, width: 360, height: 520 })
    harness.sent.length = 0
    controller.setRendererPreferences({ pixelStyleOverride: 'slime' })
    expect(harness.window.getBounds().x).toBe(-84)
    expect(harness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [
        {
          type: 'viewport-insets-update',
          insets: { left: 84, right: 0, top: 0, bottom: 24 }
        }
      ]
    })

    // 8. On macOS, disabling alwaysOnTop while overhanging above workArea.y (even when NOT perched) clamps y >= workArea.y and syncs viewportInsets!
    const macWorkArea = { x: 0, y: 38, width: 1512, height: 944 }
    const macHarness = createMockWindow(false)
    const macController = new Live2DPetWindowController({
      platform: 'darwin',
      icon: undefined,
      preloadPath: '/preload.js',
      screen: {
        getPrimaryDisplay: () => ({ workArea: macWorkArea }),
        getDisplayMatching: () => ({ workArea: macWorkArea })
      },
      persistence: { read: () => ({ alwaysOnTop: true }), save: vi.fn(), scheduleSave: vi.fn() },
      createBrowserWindow: () => macHarness.window,
      loadRenderer: vi.fn(),
      buildMenu: () => ({ popup: vi.fn() }) as unknown as Menu,
      showMainWindow: vi.fn(),
      onVisibilityChanged: vi.fn()
    })
    macController.open({ characterId: 30, modelId: 'pixel-cat', emotion: 'calm' })
    macHarness.window.setBounds({ x: 400, y: -180, width: 360, height: 520 })
    macController.getSyncSnapshot(macHarness.webContents)
    macHarness.sent.length = 0
    macController.setAlwaysOnTop(false)
    expect(macHarness.window.getBounds().y).toBe(macWorkArea.y)
    expect(macHarness.sent).toContainEqual({
      channel: IPC_CHANNELS.live2dPet.command,
      args: [
        {
          type: 'viewport-insets-update',
          insets: { left: 0, right: 0, top: 0, bottom: 0 }
        }
      ]
    })
  })

  it('normalizes -0 coordinates to +0 across gravity ticks and fractional DPI drags so Electron setPosition never throws', () => {
    vi.useFakeTimers()
    try {
      const harness = createMockWindow(false)
      const controller = createPetController(harness.window)
      controller.open({ characterId: 40, modelId: 'pixel-cat', emotion: 'calm' })
      harness.emitter.emit('ready-to-show')
      expect(harness.window.isVisible()).toBe(true)

      const setPosMock = harness.window.setPosition as unknown as ReturnType<typeof vi.fn>

      // 1. Fractional DPI moveDrag landing in [-0.5, 0) on both axes
      harness.window.setBounds({ x: 0, y: 0, width: 360, height: 520 })
      setPosMock.mockClear()
      controller.beginDrag({ screenX: 100, screenY: 100 })
      expect(() => controller.moveDrag({ screenX: 99.8, screenY: 99.8 })).not.toThrow()
      expect(setPosMock).toHaveBeenCalledWith(0, 0)
      expect(Object.is(setPosMock.mock.calls[0][0], 0)).toBe(true)
      expect(Object.is(setPosMock.mock.calls[0][1], 0)).toBe(true)
      controller.endDrag()

      // 2. Gravity fall from y = -1 crosses [-0.5, 0) on the first 16ms tick (y ≈ -0.4112 -> Math.round = -0!)
      harness.window.setBounds({ x: 400, y: -1, width: 360, height: 520 })
      setPosMock.mockClear()
      controller.setGravityEnabled(true)
      expect(() => vi.advanceTimersByTime(16)).not.toThrow()
      expect(setPosMock).toHaveBeenCalledWith(400, 0)
      expect(Object.is(setPosMock.mock.calls[0][1], 0)).toBe(true)
      expect(() => vi.advanceTimersByTime(200)).not.toThrow()
      expect(harness.window.getBounds().y).toBeGreaterThan(0)

      // 3. Horizontal throw from negative left overhang x = -1 crossing x ∈ [-0.5, 0)
      controller.setGravityEnabled(false)
      harness.window.setBounds({ x: -1, y: 200, width: 360, height: 520 })
      setPosMock.mockClear()
      controller.setGravityEnabled(true)
      controller.beginDrag({ screenX: 100, screenY: 200 })
      vi.advanceTimersByTime(20)
      controller.moveDrag({ screenX: 103, screenY: 200 })
      expect(() => controller.endDrag()).not.toThrow()
      expect(() => vi.advanceTimersByTime(300)).not.toThrow()
      expect(harness.window.getBounds().x).toBeGreaterThan(0)

      // Verify every setPosition invocation received canonical +0 (never -0) and finite integers
      expect(setPosMock.mock.calls.length).toBeGreaterThan(0)
      for (const [x, y] of setPosMock.mock.calls) {
        expect(Number.isInteger(x) && !Object.is(x, -0)).toBe(true)
        expect(Number.isInteger(y) && !Object.is(y, -0)).toBe(true)
      }
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Persistence write error propagation', () => {
  it('propagates disk write errors in ServerConfigRepository and MainWindowSettingsRepository', () => {
    const failingFs = {
      exists: () => false,
      ensureDirectory: () => undefined,
      readText: () => {
        throw new Error('ENOENT')
      },
      writeText: () => {
        throw new Error('EACCES: read-only filesystem')
      }
    }
    const warn = vi.fn()

    const serverRepo = new ServerConfigRepository({
      userDataRoot: '/mock-root',
      fileSystem: failingFs,
      warn
    })
    expect(() => serverRepo.writeOrigin('http://127.0.0.1:9000')).toThrow('EACCES')
    expect(() => serverRepo.resetOrigin()).toThrow('EACCES')

    const mainWindowRepo = new MainWindowSettingsRepository({
      userDataRoot: '/mock-root',
      fileSystem: failingFs,
      warn
    })
    expect(() => mainWindowRepo.write({ closeBehavior: 'quit' })).toThrow('EACCES')
    expect(warn).toHaveBeenCalledTimes(3)
  })
})
