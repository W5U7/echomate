import {
  IPC_CHANNELS,
  isChatStreamEventName,
  isChatStreamStatus,
  type ChatStreamEventName,
  type ChatStreamStatus
} from '../../shared/electronIpcContract'
import {
  registerInvokeHandler,
  registerRendererEvent,
  sendToRenderer,
  type IpcMainRegistrar,
  type RendererEventTarget
} from './typedIpc'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export interface ChatStreamStatusPort {
  getStatus(): ChatStreamStatus
  setStatus(status: ChatStreamStatus): void
}

export function registerChatStreamIpc(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  getPetTarget: () => RendererEventTarget | null,
  statusPort?: ChatStreamStatusPort,
  isMainWindowAvailable: () => boolean = () => true
): void {
  let fallbackStatus: ChatStreamStatus = 'idle'
  const statusStore: ChatStreamStatusPort = statusPort ?? {
    getStatus: () => fallbackStatus,
    setStatus: (status) => {
      fallbackStatus = status
    }
  }

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.chatStream.event,
    (_event, event: ChatStreamEventName, rawData: string) => {
      if (!isChatStreamEventName(event) || typeof rawData !== 'string') return
      if (event === 'connected' || event === 'heartbeat') {
        if (statusStore.getStatus() !== 'open') {
          statusStore.setStatus('open')
        }
      }
      sendToRenderer(getPetTarget(), IPC_CHANNELS.chatStream.event, event, rawData)
    }
  )

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.chatStream.status,
    (_event, status: unknown) => {
      if (!isChatStreamStatus(status)) return
      statusStore.setStatus(status)
    }
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.chatStream.getStatus, () =>
    isMainWindowAvailable() ? statusStore.getStatus() : 'closed'
  )
}
