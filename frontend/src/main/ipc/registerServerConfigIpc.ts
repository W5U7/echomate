import {
  IPC_CHANNELS,
  isValidServerApiOrigin,
  type ServerConnectionTestResult
} from '../../shared/electronIpcContract'
import { registerInvokeHandler, type IpcMainRegistrar, type MaybePromise } from './typedIpc'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export interface ServerConfigIpcPort {
  getOrigin(): MaybePromise<string>
  setOrigin(origin: string): MaybePromise<string>
  resetOrigin(): MaybePromise<string>
  testConnection(origin: string): MaybePromise<ServerConnectionTestResult>
}

export function registerServerConfigIpc(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  port: ServerConfigIpcPort
): void {
  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.serverConfig.getOrigin, () =>
    port.getOrigin()
  )

  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.serverConfig.setOrigin,
    (_event, origin) => {
      if (!isValidServerApiOrigin(origin)) {
        throw new Error('INVALID_SERVER_API_ORIGIN')
      }
      return port.setOrigin(origin)
    }
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.serverConfig.resetOrigin, () =>
    port.resetOrigin()
  )

  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.serverConfig.testConnection,
    (_event, origin) => {
      if (typeof origin !== 'string') {
        throw new Error('INVALID_SERVER_API_ORIGIN')
      }
      return port.testConnection(origin)
    }
  )
}
