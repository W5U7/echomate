import {
  IPC_CHANNELS,
  isPositiveInteger,
  type AuthRefreshFinishPayload,
  type AuthRefreshTurnResult
} from '../../shared/electronIpcContract'
import { registerInvokeHandler, type IpcMainRegistrar, type MaybePromise } from './typedIpc'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export interface AuthIpcPort {
  getGeneration(): MaybePromise<number>
  beginRefresh(seenGeneration: number, senderId: number): MaybePromise<AuthRefreshTurnResult>
  finishRefresh(payload: AuthRefreshFinishPayload): MaybePromise<{ generation: number }>
  notifySessionEnded(senderId: number): MaybePromise<void>
}

export function registerAuthIpc(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  port: AuthIpcPort
): void {
  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.auth.getGeneration, () =>
    port.getGeneration()
  )

  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.auth.beginRefresh,
    (event, seenGeneration) => {
      if (
        typeof seenGeneration !== 'number' ||
        !Number.isInteger(seenGeneration) ||
        seenGeneration < 0
      ) {
        throw new Error('INVALID_AUTH_REFRESH_GENERATION')
      }
      return port.beginRefresh(seenGeneration, event.sender.id)
    }
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.auth.finishRefresh, (_event, payload) => {
    if (
      !payload ||
      typeof payload !== 'object' ||
      !isPositiveInteger(payload.leaseId) ||
      typeof payload.succeeded !== 'boolean' ||
      (payload.expired !== undefined && typeof payload.expired !== 'boolean')
    ) {
      throw new Error('INVALID_AUTH_REFRESH_FINISH')
    }
    return port.finishRefresh(payload)
  })

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.auth.notifySessionEnded, (event) =>
    port.notifySessionEnded(event.sender.id)
  )
}
