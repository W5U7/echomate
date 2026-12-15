import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'

import type {
  IpcInvokeContract,
  MainToRendererEventContract,
  RendererToMainEventContract
} from '../../shared/electronIpcContract'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export type MaybePromise<T> = T | Promise<T>

export type UntypedInvokeListener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

export type UntypedRendererEventListener = (event: IpcMainEvent, ...args: unknown[]) => void

export interface IpcMainRegistrar {
  handle(channel: string, listener: UntypedInvokeListener): void
  on(channel: string, listener: UntypedRendererEventListener): void
}

export type RendererEventTarget = Pick<WebContents, 'send'>

export function registerInvokeHandler<TChannel extends keyof IpcInvokeContract>(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  channel: TChannel,
  listener: (
    event: IpcMainInvokeEvent,
    ...args: IpcInvokeContract[TChannel]['args']
  ) => MaybePromise<IpcInvokeContract[TChannel]['result']>
): void {
  ipcMain.handle(channel, (event, ...args) => {
    authorizer(event.sender, channel, event.senderFrame)
    return listener(event, ...(args as unknown as IpcInvokeContract[TChannel]['args']))
  })
}

export function registerRendererEvent<TChannel extends keyof RendererToMainEventContract>(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  channel: TChannel,
  listener: (event: IpcMainEvent, ...args: RendererToMainEventContract[TChannel]['args']) => void
): void {
  ipcMain.on(channel, (event, ...args) => {
    authorizer(event.sender, channel, event.senderFrame)
    listener(event, ...(args as unknown as RendererToMainEventContract[TChannel]['args']))
  })
}

export function sendToRenderer<TChannel extends keyof MainToRendererEventContract>(
  target: RendererEventTarget | null | undefined,
  channel: TChannel,
  ...args: MainToRendererEventContract[TChannel]['args']
): void {
  target?.send(channel, ...args)
}
