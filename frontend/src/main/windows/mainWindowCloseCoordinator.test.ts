import { describe, expect, it, vi } from 'vitest'

import type { MainWindowCloseBehavior } from '../../shared/electronIpcContract'
import {
  MainWindowCloseCoordinator,
  type MainWindowCloseDialogResult
} from './mainWindowCloseCoordinator'

interface CloseCoordinatorHarness {
  coordinator: MainWindowCloseCoordinator
  setCloseBehavior: ReturnType<typeof vi.fn<(next: MainWindowCloseBehavior) => void>>
  sendCloseRequest: ReturnType<typeof vi.fn<(requestId: number) => void>>
  hideToTray: ReturnType<typeof vi.fn<() => void>>
  quit: ReturnType<typeof vi.fn<() => void>>
  showNativeDialog: ReturnType<typeof vi.fn<() => Promise<MainWindowCloseDialogResult>>>
}

function createHarness(options?: {
  rendererAvailable?: boolean
  nativeDialogResult?: Promise<MainWindowCloseDialogResult>
}): CloseCoordinatorHarness {
  let closeBehavior: MainWindowCloseBehavior = 'ask'
  const setCloseBehavior = vi.fn((next: MainWindowCloseBehavior) => {
    closeBehavior = next
  })
  const sendCloseRequest = vi.fn<(requestId: number) => void>()
  const hideToTray = vi.fn<() => void>()
  const quit = vi.fn<() => void>()
  const showNativeDialog = vi.fn<() => Promise<MainWindowCloseDialogResult>>(
    () =>
      options?.nativeDialogResult ??
      Promise.resolve({ decision: 'cancel' as const, remember: false })
  )

  const coordinator = new MainWindowCloseCoordinator({
    settings: {
      getCloseBehavior: () => closeBehavior,
      setCloseBehavior
    },
    renderer: {
      isAvailable: () => options?.rendererAvailable ?? true,
      sendCloseRequest
    },
    timer: {
      setTimeout: (cb, ms) => setTimeout(cb, ms),
      clearTimeout: (timer) => clearTimeout(timer)
    },
    hideToTray,
    quit,
    showNativeDialog
  })

  return {
    coordinator,
    setCloseBehavior,
    sendCloseRequest,
    hideToTray,
    quit,
    showNativeDialog
  }
}

describe('MainWindowCloseCoordinator', () => {
  it('treats cancel decision as no-op and never persists remember', async () => {
    const harness = createHarness()
    const preventDefault = vi.fn()

    const pending = harness.coordinator.handleClose({ preventDefault }, false)
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(harness.sendCloseRequest).toHaveBeenCalledWith(1)

    const accepted = harness.coordinator.resolveRequest({
      requestId: 1,
      decision: 'cancel',
      remember: true
    })
    expect(accepted).toEqual({ accepted: true })
    await pending

    expect(harness.setCloseBehavior).not.toHaveBeenCalled()
    expect(harness.hideToTray).not.toHaveBeenCalled()
    expect(harness.quit).not.toHaveBeenCalled()
  })

  it('recovers cleanly from renderer reload/crash via cancelPendingRequest after ack', async () => {
    const harness = createHarness()

    const firstClose = harness.coordinator.handleClose({ preventDefault: vi.fn() }, false)
    expect(harness.sendCloseRequest).toHaveBeenCalledWith(1)
    expect(harness.coordinator.acknowledgeRequest({ requestId: 1 })).toEqual({ accepted: true })

    // Simulate renderer crash or reload while dialog was open
    harness.coordinator.cancelPendingRequest()
    await firstClose

    expect(harness.hideToTray).not.toHaveBeenCalled()
    expect(harness.quit).not.toHaveBeenCalled()

    // Subsequent close request must NOT be deadlocked by stale dialogOpen state
    const secondClose = harness.coordinator.handleClose({ preventDefault: vi.fn() }, false)
    expect(harness.sendCloseRequest).toHaveBeenCalledWith(2)
    harness.coordinator.resolveRequest({
      requestId: 2,
      decision: 'minimize-to-tray',
      remember: false
    })
    await secondClose

    expect(harness.hideToTray).toHaveBeenCalledTimes(1)
  })

  it('resets dialogOpen if native fallback dialog rejects', async () => {
    const harness = createHarness({
      rendererAvailable: false,
      nativeDialogResult: Promise.reject(new Error('dialog failed'))
    })

    await harness.coordinator.handleClose({ preventDefault: vi.fn() }, false)
    expect(harness.hideToTray).not.toHaveBeenCalled()
    expect(harness.quit).not.toHaveBeenCalled()

    // Subsequent close still works
    harness.showNativeDialog.mockResolvedValueOnce({ decision: 'quit', remember: false })
    await harness.coordinator.handleClose({ preventDefault: vi.fn() }, false)
    expect(harness.quit).toHaveBeenCalledTimes(1)
  })

  it('still quits or minimizes to tray if persisting remembered closeBehavior throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const harness = createHarness()
    harness.setCloseBehavior.mockImplementation(() => {
      throw new Error('EACCES: read-only filesystem')
    })

    const quitClose = harness.coordinator.handleClose({ preventDefault: vi.fn() }, false)
    harness.coordinator.resolveRequest({
      requestId: 1,
      decision: 'quit',
      remember: true
    })
    await quitClose
    expect(harness.setCloseBehavior).toHaveBeenCalledWith('quit')
    expect(harness.quit).toHaveBeenCalledTimes(1)

    const trayClose = harness.coordinator.handleClose({ preventDefault: vi.fn() }, false)
    harness.coordinator.resolveRequest({
      requestId: 2,
      decision: 'minimize-to-tray',
      remember: true
    })
    await trayClose
    expect(harness.setCloseBehavior).toHaveBeenCalledWith('minimize-to-tray')
    expect(harness.hideToTray).toHaveBeenCalledTimes(1)

    warnSpy.mockRestore()
  })
})
