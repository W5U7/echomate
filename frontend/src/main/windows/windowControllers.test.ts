// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { BrowserWindow, Menu, WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { IPC_CHANNELS, type ProactiveContextAnchor } from '../../shared/electronIpcContract'
import { MainWindowSettingsRepository } from '../persistence/mainWindowSettingsRepository'
import { ServerConfigRepository } from '../persistence/serverConfigRepository'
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
