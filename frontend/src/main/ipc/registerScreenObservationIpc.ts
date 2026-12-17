import {
  IPC_CHANNELS,
  type CaptureAllowedWindowResult,
  type CaptureAndDiffOptions,
  type CaptureAndDiffResult,
  type CaptureWindowInfo,
  type ScreenObservationCaptureSettings,
  type ScreenObservationCaptureSettingsInput,
  type ScreenObservationPermissionStatus
} from '../../shared/electronIpcContract'
import {
  registerInvokeHandler,
  registerRendererEvent,
  type IpcMainRegistrar,
  type MaybePromise
} from './typedIpc'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export interface ScreenObservationIpcPort {
  captureAllowedWindow(): MaybePromise<CaptureAllowedWindowResult>
  captureAndDiff(options?: CaptureAndDiffOptions): MaybePromise<CaptureAndDiffResult>
  getCapturePermissionStatus(): MaybePromise<ScreenObservationPermissionStatus>
  listCaptureWindows(): MaybePromise<CaptureWindowInfo[]>
  getCaptureSettings(): MaybePromise<ScreenObservationCaptureSettings>
  setCaptureSettings(settings: ScreenObservationCaptureSettingsInput): MaybePromise<void>
  clearSessionGrants(): MaybePromise<void>
  reportChatActivity(timestampMs?: number): void
  getPaused(): MaybePromise<boolean>
  setPaused(paused: boolean): MaybePromise<boolean>
}

export function registerScreenObservationIpc(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  port: ScreenObservationIpcPort
): void {
  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.captureAllowedWindow,
    () => guardRejection('captureAllowedWindow', () => port.captureAllowedWindow())
  )
  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.captureAndDiff,
    (_event, options) => guardRejection('captureAndDiff', () => port.captureAndDiff(options))
  )
  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.getCapturePermissionStatus,
    () => guardRejection('getCapturePermissionStatus', () => port.getCapturePermissionStatus())
  )
  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.listCaptureWindows,
    () => guardRejection('listCaptureWindows', () => port.listCaptureWindows())
  )
  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.getCaptureSettings,
    () => guardRejection('getCaptureSettings', () => port.getCaptureSettings())
  )
  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.setCaptureSettings,
    (_event, settings) =>
      guardRejection('setCaptureSettings', () => port.setCaptureSettings(settings))
  )
  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.clearSessionGrants,
    () => guardRejection('clearSessionGrants', () => port.clearSessionGrants())
  )
  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.reportChatActivity,
    (_event, timestampMs?: number) => {
      port.reportChatActivity(timestampMs)
    }
  )
  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.screenObservation.getPaused, () =>
    guardRejection('getPaused', () => port.getPaused())
  )
  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.screenObservation.setPaused,
    (_event, paused: unknown) =>
      guardRejection('setPaused', () => {
        if (typeof paused !== 'boolean') {
          throw new Error('INVALID_SCREEN_OBSERVATION_PAUSED')
        }
        return port.setPaused(paused)
      })
  )
}

function guardRejection<T>(label: string, task: () => MaybePromise<T>): Promise<T> {
  return Promise.resolve()
    .then(task)
    .catch((error: unknown) => {
      console.error(`[Screen observation] ${label} failed`, error)
      throw toReadableError(error)
    })
}

function toReadableError(error: unknown): Error {
  if (error instanceof Error) {
    const readable = new Error(error.message || error.name || '屏幕观察操作失败')
    readable.name = error.name || 'Error'
    return readable
  }
  if (hasMessage(error)) {
    return new Error(error.message)
  }
  return new Error(typeof error === 'string' ? error : '屏幕观察操作失败')
}

function hasMessage(error: unknown): error is { message: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { message?: unknown }).message === 'string' &&
    (error as { message: string }).message.length > 0
  )
}
