import {
  IPC_CHANNELS,
  isMainWindowCloseBehavior,
  type IpcAcceptedResult,
  type MainWindowCloseBehavior,
  type MainWindowState
} from '../../shared/electronIpcContract'
import { registerInvokeHandler, type IpcMainRegistrar, type MaybePromise } from './typedIpc'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export interface MainWindowIpcPort {
  completeStartup(): MaybePromise<void>
  minimize(): MaybePromise<MainWindowState>
  toggleMaximize(): MaybePromise<MainWindowState>
  close(): MaybePromise<void>
  getState(): MaybePromise<MainWindowState>
  getCloseBehavior(): MaybePromise<MainWindowCloseBehavior>
  setCloseBehavior(behavior: MainWindowCloseBehavior): MaybePromise<MainWindowCloseBehavior>
  resolveCloseRequest(payload: unknown): MaybePromise<IpcAcceptedResult>
  acknowledgeCloseRequest(payload: unknown): MaybePromise<IpcAcceptedResult>
}

export function registerMainWindowIpc(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  port: MainWindowIpcPort
): void {
  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.mainWindow.completeStartup, () =>
    port.completeStartup()
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.mainWindow.minimize, () =>
    port.minimize()
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.mainWindow.toggleMaximize, () =>
    port.toggleMaximize()
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.mainWindow.close, () => port.close())

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.mainWindow.getState, () =>
    port.getState()
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.mainWindow.getCloseBehavior, () =>
    port.getCloseBehavior()
  )

  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.mainWindow.setCloseBehavior,
    (_event, behavior: unknown) => {
      if (!isMainWindowCloseBehavior(behavior)) {
        throw new Error('INVALID_MAIN_WINDOW_CLOSE_BEHAVIOR')
      }
      return port.setCloseBehavior(behavior)
    }
  )

  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.mainWindow.resolveCloseRequest,
    (_event, payload: unknown) => port.resolveCloseRequest(payload)
  )

  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.mainWindow.ackCloseRequest,
    (_event, payload: unknown) => port.acknowledgeCloseRequest(payload)
  )
}
