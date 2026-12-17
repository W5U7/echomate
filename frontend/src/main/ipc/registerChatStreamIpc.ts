import {
  IPC_CHANNELS,
  isChatStreamEventName,
  type ChatStreamEventName
} from '../../shared/electronIpcContract'
import {
  registerInvokeHandler,
  registerRendererEvent,
  type IpcMainRegistrar,
  type RendererEventTarget
} from './typedIpc'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export function registerChatStreamIpc(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  getPetTarget: () => RendererEventTarget | null,
  isMainWindowAvailable: () => boolean = () => true
): void {
  let mainStreamReady = false

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.chatStream.event,
    (_event, event: ChatStreamEventName, rawData: string) => {
      if (!isChatStreamEventName(event) || typeof rawData !== 'string') return
      if (event === 'connected' || event === 'heartbeat') {
        mainStreamReady = true
      }
      getPetTarget()?.send(IPC_CHANNELS.chatStream.event, event, rawData)
    }
  )

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.chatStream.reportReadyState,
    (_event, ready: boolean) => {
      mainStreamReady = Boolean(ready)
    }
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.chatStream.getReadyState, () => ({
    ready: mainStreamReady && isMainWindowAvailable()
  }))
}
