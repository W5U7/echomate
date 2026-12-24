// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { IPC_CHANNELS } from '../../shared/electronIpcContract'
import { registerLive2DIpc, type Live2DIpcPort } from './registerLive2DIpc'
import {
  registerScreenObservationIpc,
  type ScreenObservationIpcPort
} from './registerScreenObservationIpc'
import type { IpcMainRegistrar } from './typedIpc'
import { createIpcAuthorizer, type IpcAuthorizer } from './windowIpcCapabilities'

function createIpcHarness(): {
  ipcMain: IpcMainRegistrar
  invokeHandlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>
  eventHandlers: Map<string, (event: unknown, ...args: unknown[]) => void>
  authorizer: IpcAuthorizer
} {
  const invokeHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const eventHandlers = new Map<string, (event: unknown, ...args: unknown[]) => void>()

  const ipcMain: IpcMainRegistrar = {
    handle: (channel, listener) => {
      invokeHandlers.set(channel, listener as (event: unknown, ...args: unknown[]) => unknown)
    },
    on: (channel, listener) => {
      eventHandlers.set(channel, listener as (event: unknown, ...args: unknown[]) => void)
    }
  }

  const authorizer: IpcAuthorizer = () => true
  return { ipcMain, invokeHandlers, eventHandlers, authorizer }
}

describe('IPC boundary payload validation (P2-2 & P2-6)', () => {
  it('rejects main-only Live2DPetCommand types and invalid drag coordinates from renderer', () => {
    const { ipcMain, eventHandlers, authorizer } = createIpcHarness()
    const port: Live2DIpcPort = {
      open: vi.fn(),
      toggle: vi.fn(),
      setGravityEnabled: vi.fn(),
      setWindowPerchEnabled: vi.fn(),
      setWorkRhythmEnabled: vi.fn(),
      setScale: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      resetPosition: vi.fn(),
      getSyncSnapshot: vi.fn(),
      setRendererPreferences: vi.fn(),
      setIgnoreMouseEvents: vi.fn(),
      showContextMenu: vi.fn(),
      openChat: vi.fn(),
      beginDrag: vi.fn(),
      moveDrag: vi.fn(),
      endDrag: vi.fn(),
      handleCommand: vi.fn(),
      openMainChat: vi.fn()
    }
    registerLive2DIpc(ipcMain, authorizer, port)

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fakeEvent = { sender: {} }

    const commandHandler = eventHandlers.get(IPC_CHANNELS.live2dPet.command)!
    // Main-only commands must be rejected from renderer upstream channel
    for (const forged of [
      { type: 'physics-event', phase: 'fall', impactSpeed: 1, vx: 0, vy: 1 },
      {
        type: 'desktop-rhythm-update',
        enabled: true,
        state: 'focused',
        idleSeconds: 0,
        continuousActiveMinutes: 10,
        windowSwitchesPerMin: 0.3,
        sedentaryReminderDue: false
      },
      { type: 'desktop-perch-state', perched: true, surface: 'window-top' },
      { type: 'system-power-state', paused: true },
      { type: 'set-gravity-enabled', enabled: true },
      {
        type: 'set-renderer-preference',
        preferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null }
      },
      { type: 'trigger-manual-proactive' },
      { type: 'trigger-manual-observe' },
      { type: 'apply-style-to-profile', characterId: 1, modelId: 'pixel-slime' },
      { type: 'toggle-quick-reply' },
      { type: 'character-config-changed', characterId: 1, modelId: 'haru' }
    ]) {
      commandHandler(fakeEvent, forged)
    }
    expect(port.handleCommand).not.toHaveBeenCalled()

    // Valid renderer commands pass through
    commandHandler(fakeEvent, {
      type: 'select-character',
      characterId: 1,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    expect(port.handleCommand).toHaveBeenCalledTimes(1)

    // Invalid dragStart / dragMove payloads are dropped
    const dragStartHandler = eventHandlers.get(IPC_CHANNELS.live2dPet.dragStart)!
    const dragMoveHandler = eventHandlers.get(IPC_CHANNELS.live2dPet.dragMove)!
    dragStartHandler(fakeEvent, { screenX: Number.NaN, screenY: 10 })
    dragStartHandler(fakeEvent, null)
    dragMoveHandler(fakeEvent, { screenX: '10', screenY: 20 })
    expect(port.beginDrag).not.toHaveBeenCalled()
    expect(port.moveDrag).not.toHaveBeenCalled()

    dragStartHandler(fakeEvent, { screenX: 120, screenY: 240 })
    dragMoveHandler(fakeEvent, { screenX: 150, screenY: 260 })
    expect(port.beginDrag).toHaveBeenCalledWith({ screenX: 120, screenY: 240 })
    expect(port.moveDrag).toHaveBeenCalledWith({ screenX: 150, screenY: 260 })

    errorSpy.mockRestore()
  })

  it('validates setCaptureSettings and captureAndDiff options in registerScreenObservationIpc', async () => {
    const { ipcMain, invokeHandlers, eventHandlers, authorizer } = createIpcHarness()
    const port: ScreenObservationIpcPort = {
      captureAndDiff: vi.fn().mockResolvedValue({
        kind: 'skipped',
        reason: 'unchanged_frame',
        fallbackToTextNudge: false
      }),
      commitCapturedAnchor: vi.fn(),
      listCaptureWindows: vi.fn(),
      getCaptureSettings: vi.fn(),
      setCaptureSettings: vi.fn(),
      clearSessionGrants: vi.fn(),
      reportChatActivity: vi.fn(),
      setPaused: vi.fn()
    }
    registerScreenObservationIpc(ipcMain, authorizer, port)

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fakeEvent = { sender: {} }

    const setSettings = invokeHandlers.get(IPC_CHANNELS.screenObservation.setCaptureSettings)!
    await expect(setSettings(fakeEvent, null)).rejects.toThrow(
      'INVALID_SCREEN_OBSERVATION_CAPTURE_SETTINGS'
    )
    await expect(
      setSettings(fakeEvent, {
        mode: 'invalid_mode',
        foregroundScope: 'all',
        pinnedSourceId: null,
        allowlist: []
      })
    ).rejects.toThrow('INVALID_SCREEN_OBSERVATION_CAPTURE_SETTINGS')
    await expect(
      setSettings(fakeEvent, {
        mode: 'follow_foreground',
        foregroundScope: 'all',
        pinnedSourceId: null,
        allowlist: [],
        allowlistRules: []
      })
    ).rejects.toThrow('INVALID_SCREEN_OBSERVATION_CAPTURE_SETTINGS')
    expect(port.setCaptureSettings).not.toHaveBeenCalled()

    await setSettings(fakeEvent, {
      mode: 'follow_foreground',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist: ['window:1:0']
    })
    expect(port.setCaptureSettings).toHaveBeenCalledTimes(1)

    const captureAndDiff = invokeHandlers.get(IPC_CHANNELS.screenObservation.captureAndDiff)!
    await expect(captureAndDiff(fakeEvent, { lastChatActivityAtMs: Number.NaN })).rejects.toThrow(
      'INVALID_CAPTURE_AND_DIFF_OPTIONS'
    )
    await expect(captureAndDiff(fakeEvent, { unexpected: true })).rejects.toThrow(
      'INVALID_CAPTURE_AND_DIFF_OPTIONS'
    )
    await expect(captureAndDiff(fakeEvent, undefined)).resolves.toMatchObject({ kind: 'skipped' })

    const reportChatActivity = eventHandlers.get(IPC_CHANNELS.screenObservation.reportChatActivity)!
    reportChatActivity(fakeEvent, 'bad' as unknown)
    expect(port.reportChatActivity).not.toHaveBeenCalled()
    reportChatActivity(fakeEvent, 123456)
    expect(port.reportChatActivity).toHaveBeenCalledWith(123456)

    errorSpy.mockRestore()
  })

  it('authorizes live2d-pet window for try-on setRendererPreferences and command while blocking main-only channels', () => {
    const mainFrame = { url: 'app://echomate/live2d-pet' }
    const petSender = { mainFrame } as unknown as Electron.WebContents
    const authorizer = createIpcAuthorizer(
      (sender) => (sender === petSender ? 'live2d-pet' : null),
      (url) => url.startsWith('app://echomate/')
    )

    expect(() =>
      authorizer(
        petSender,
        IPC_CHANNELS.live2dPet.setRendererPreferences,
        mainFrame as unknown as Electron.WebFrameMain
      )
    ).not.toThrow()
    expect(() =>
      authorizer(
        petSender,
        IPC_CHANNELS.live2dPet.command,
        mainFrame as unknown as Electron.WebFrameMain
      )
    ).not.toThrow()
    expect(() =>
      authorizer(
        petSender,
        IPC_CHANNELS.serverConfig.setOrigin,
        mainFrame as unknown as Electron.WebFrameMain
      )
    ).toThrow(/IPC_UNAUTHORIZED/)
  })

  it('validates Phase 3 setWindowPerchEnabled and setWorkRhythmEnabled boolean IPC payloads', () => {
    const { ipcMain, invokeHandlers, authorizer } = createIpcHarness()
    const port: Live2DIpcPort = {
      open: vi.fn(),
      toggle: vi.fn(),
      setGravityEnabled: vi.fn(),
      setWindowPerchEnabled: vi.fn().mockReturnValue({
        visible: true,
        alwaysOnTop: true,
        gravityEnabled: false,
        windowPerchEnabled: false,
        workRhythmEnabled: true,
        scaleMultiplier: 1
      }),
      setWorkRhythmEnabled: vi.fn().mockReturnValue({
        visible: true,
        alwaysOnTop: true,
        gravityEnabled: false,
        windowPerchEnabled: false,
        workRhythmEnabled: false,
        scaleMultiplier: 1
      }),
      setScale: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      resetPosition: vi.fn(),
      getSyncSnapshot: vi.fn(),
      setRendererPreferences: vi.fn(),
      setIgnoreMouseEvents: vi.fn(),
      showContextMenu: vi.fn(),
      openChat: vi.fn(),
      beginDrag: vi.fn(),
      moveDrag: vi.fn(),
      endDrag: vi.fn(),
      handleCommand: vi.fn(),
      openMainChat: vi.fn()
    }
    registerLive2DIpc(ipcMain, authorizer, port)

    const fakeEvent = { sender: {} }
    const setPerch = invokeHandlers.get(IPC_CHANNELS.live2dPet.setWindowPerchEnabled)!
    const setRhythm = invokeHandlers.get(IPC_CHANNELS.live2dPet.setWorkRhythmEnabled)!

    expect(() => setPerch(fakeEvent, 'true')).toThrow('INVALID_LIVE2D_PET_WINDOW_PERCH_ENABLED')
    expect(() => setRhythm(fakeEvent, 1)).toThrow('INVALID_LIVE2D_PET_WORK_RHYTHM_ENABLED')

    expect(setPerch(fakeEvent, false)).toMatchObject({ windowPerchEnabled: false })
    expect(setRhythm(fakeEvent, false)).toMatchObject({ workRhythmEnabled: false })
    expect(port.setWindowPerchEnabled).toHaveBeenCalledWith(false)
    expect(port.setWorkRhythmEnabled).toHaveBeenCalledWith(false)
  })
})
