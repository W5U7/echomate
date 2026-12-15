import {
  IPC_CHANNELS,
  type IpcAcceptedResult,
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
