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
  let mainStreamReady = false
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
        mainStreamReady = true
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
      mainStreamReady = status === 'open'
    }
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.chatStream.getStatus, () =>
    statusStore.getStatus()
  )

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.chatStream.reportReadyState,
    (_event, ready: boolean) => {
      mainStreamReady = Boolean(ready)
      if (mainStreamReady) {
        statusStore.setStatus('open')
      } else if (statusStore.getStatus() === 'open') {
        statusStore.setStatus('idle')
      }
    }
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.chatStream.getReadyState, () => ({
    ready: (mainStreamReady || statusStore.getStatus() === 'open') && isMainWindowAvailable()
  }))
}
