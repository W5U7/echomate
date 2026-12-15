import {
  IPC_CHANNELS,
  isChatStreamEventName,
  type ChatStreamEventName
} from '../../shared/electronIpcContract'
import { registerRendererEvent, type IpcMainRegistrar, type RendererEventTarget } from './typedIpc'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export function registerChatStreamIpc(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  getPetTarget: () => RendererEventTarget | null
): void {
  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.chatStream.event,
    (_event, event: ChatStreamEventName, rawData: string) => {
      if (!isChatStreamEventName(event) || typeof rawData !== 'string') return
      getPetTarget()?.send(IPC_CHANNELS.chatStream.event, event, rawData)
    }
  )
}
