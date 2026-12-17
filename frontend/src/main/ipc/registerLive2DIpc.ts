import {
  IPC_CHANNELS,
  isLive2DPetCharacterContext,
  isLive2DPetCommand,
  isProactiveContextAnchor,
  type Live2DPetCharacterContext,
  type Live2DPetCommand,
  type Live2DPetDragPoint,
  type Live2DPetWindowResult,
  type ProactiveContextAnchor
} from '../../shared/electronIpcContract'
import {
  isPetRendererPreferencesPatch,
  type PetRendererPreferences,
  type PetRendererPreferencesPatch
} from '../../shared/petRendererContract'
import {
  registerInvokeHandler,
  registerRendererEvent,
  type IpcMainRegistrar,
  type MaybePromise
} from './typedIpc'
import type { IpcAuthorizer } from './windowIpcCapabilities'

export interface Live2DIpcPort {
  open(context: Live2DPetCharacterContext): MaybePromise<Live2DPetWindowResult>
  toggle(): MaybePromise<Live2DPetWindowResult>
  getSettings(): MaybePromise<Live2DPetWindowResult>
  getContext(): MaybePromise<Live2DPetCharacterContext>
  getRendererPreferences(): MaybePromise<PetRendererPreferences>
  setRendererPreferences(patch: PetRendererPreferencesPatch): MaybePromise<PetRendererPreferences>
  setIgnoreMouseEvents(ignored: boolean): void
  showContextMenu(): void
  beginDrag(point: Live2DPetDragPoint): void
  moveDrag(point: Live2DPetDragPoint): void
  endDrag(): void
  handleCommand(command: Live2DPetCommand): void
  openMainChat(anchor: ProactiveContextAnchor): void
}

export function registerLive2DIpc(
  ipcMain: IpcMainRegistrar,
  authorizer: IpcAuthorizer,
  port: Live2DIpcPort
): void {
  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.live2dPet.open, (_event, context) => {
    if (!isLive2DPetCharacterContext(context)) {
      throw new Error('INVALID_LIVE2D_PET_CHARACTER_CONTEXT')
    }
    return port.open(context)
  })

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.live2dPet.toggle, () => port.toggle())

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.live2dPet.getSettings, () =>
    port.getSettings()
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.live2dPet.getContext, () =>
    port.getContext()
  )

  registerInvokeHandler(ipcMain, authorizer, IPC_CHANNELS.live2dPet.getRendererPreferences, () =>
    port.getRendererPreferences()
  )

  registerInvokeHandler(
    ipcMain,
    authorizer,
    IPC_CHANNELS.live2dPet.setRendererPreferences,
    (_event, patch) => {
      if (!isPetRendererPreferencesPatch(patch)) {
        throw new Error('INVALID_PET_RENDERER_PREFERENCES')
      }
      return port.setRendererPreferences(patch)
    }
  )

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.live2dPet.setIgnoreMouseEvents,
    (_event, ignored: boolean) => {
      port.setIgnoreMouseEvents(ignored)
    }
  )

  registerRendererEvent(ipcMain, authorizer, IPC_CHANNELS.live2dPet.showContextMenu, () => {
    port.showContextMenu()
  })

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.live2dPet.dragStart,
    (_event, point: Live2DPetDragPoint) => {
      port.beginDrag(point)
    }
  )

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.live2dPet.dragMove,
    (_event, point: Live2DPetDragPoint) => {
      port.moveDrag(point)
    }
  )

  registerRendererEvent(ipcMain, authorizer, IPC_CHANNELS.live2dPet.dragEnd, () => {
    port.endDrag()
  })

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.live2dPet.command,
    (_event, command: unknown) => {
      if (!isLive2DPetCommand(command)) {
        console.error('[Live2D pet main] invalid command payload', command)
        return
      }
      port.handleCommand(command)
    }
  )

  registerRendererEvent(
    ipcMain,
    authorizer,
    IPC_CHANNELS.live2dPet.openMainChat,
    (_event, anchor: unknown) => {
      if (!isProactiveContextAnchor(anchor)) {
        console.error('[Live2D pet main] invalid proactive anchor payload', anchor)
        return
      }
      port.openMainChat(anchor)
    }
  )
}
