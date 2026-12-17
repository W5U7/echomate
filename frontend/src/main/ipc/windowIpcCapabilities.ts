import type { WebContents, WebFrameMain } from 'electron'

import {
  IPC_CHANNELS,
  type IpcInvokeContract,
  type RendererToMainEventContract
} from '../../shared/electronIpcContract'

export type WindowKind = 'main' | 'startup' | 'live2d-pet'

export type IncomingIpcChannel = keyof IpcInvokeContract | keyof RendererToMainEventContract

export const WINDOW_IPC_CAPABILITIES = {
  startup: [IPC_CHANNELS.mainWindow.completeStartup],
  main: [
    IPC_CHANNELS.auth.beginRefresh,
    IPC_CHANNELS.auth.finishRefresh,
    IPC_CHANNELS.auth.notifySessionEnded,
    IPC_CHANNELS.chatStream.event,
    IPC_CHANNELS.chatStream.status,
    IPC_CHANNELS.chatStream.getStatus,
    IPC_CHANNELS.chatStream.reportReadyState,
    IPC_CHANNELS.chatStream.getReadyState,
    IPC_CHANNELS.mainWindow.minimize,
    IPC_CHANNELS.mainWindow.toggleMaximize,
    IPC_CHANNELS.mainWindow.close,
    IPC_CHANNELS.mainWindow.getState,
    IPC_CHANNELS.mainWindow.getCloseBehavior,
    IPC_CHANNELS.mainWindow.setCloseBehavior,
    IPC_CHANNELS.mainWindow.resolveCloseRequest,
    IPC_CHANNELS.mainWindow.ackCloseRequest,
    IPC_CHANNELS.live2dPet.open,
    IPC_CHANNELS.live2dPet.toggle,
    IPC_CHANNELS.live2dPet.getSettings,
    IPC_CHANNELS.live2dPet.setGravityEnabled,
    IPC_CHANNELS.live2dPet.setScale,
    IPC_CHANNELS.live2dPet.setAlwaysOnTop,
    IPC_CHANNELS.live2dPet.resetPosition,
    IPC_CHANNELS.live2dPet.getSyncSnapshot,
    IPC_CHANNELS.live2dPet.getContext,
    IPC_CHANNELS.live2dPet.getRendererPreferences,
    IPC_CHANNELS.live2dPet.setRendererPreferences,
    IPC_CHANNELS.live2dPet.command,
    IPC_CHANNELS.screenObservation.captureAllowedWindow,
    IPC_CHANNELS.screenObservation.captureAndDiff,
    IPC_CHANNELS.screenObservation.getCapturePermissionStatus,
    IPC_CHANNELS.screenObservation.listCaptureWindows,
    IPC_CHANNELS.screenObservation.getCaptureSettings,
    IPC_CHANNELS.screenObservation.setCaptureSettings,
    IPC_CHANNELS.screenObservation.clearSessionGrants,
    IPC_CHANNELS.screenObservation.reportChatActivity,
    IPC_CHANNELS.screenObservation.getPaused,
    IPC_CHANNELS.screenObservation.setPaused
  ],
  'live2d-pet': [
    IPC_CHANNELS.auth.beginRefresh,
    IPC_CHANNELS.auth.finishRefresh,
    IPC_CHANNELS.auth.notifySessionEnded,
    IPC_CHANNELS.chatStream.getStatus,
    IPC_CHANNELS.chatStream.getReadyState,
    IPC_CHANNELS.live2dPet.getSettings,
    IPC_CHANNELS.live2dPet.setGravityEnabled,
    IPC_CHANNELS.live2dPet.getSyncSnapshot,
    IPC_CHANNELS.live2dPet.getContext,
    IPC_CHANNELS.live2dPet.getRendererPreferences,
    IPC_CHANNELS.live2dPet.setRendererPreferences,
    IPC_CHANNELS.live2dPet.setIgnoreMouseEvents,
    IPC_CHANNELS.live2dPet.showContextMenu,
    IPC_CHANNELS.live2dPet.openChat,
    IPC_CHANNELS.live2dPet.dragStart,
    IPC_CHANNELS.live2dPet.dragMove,
    IPC_CHANNELS.live2dPet.dragEnd,
    IPC_CHANNELS.live2dPet.openMainChat,
    IPC_CHANNELS.screenObservation.captureAllowedWindow,
    IPC_CHANNELS.screenObservation.captureAndDiff,
    IPC_CHANNELS.screenObservation.getCapturePermissionStatus,
    IPC_CHANNELS.screenObservation.clearSessionGrants,
    IPC_CHANNELS.screenObservation.getPaused,
    IPC_CHANNELS.screenObservation.setPaused
  ]
} as const satisfies Record<WindowKind, readonly IncomingIpcChannel[]>

export type ResolveWindowKind = (sender: WebContents) => WindowKind | null

export type IpcAuthorizer = (
  sender: WebContents,
  channel: IncomingIpcChannel,
  senderFrame: WebFrameMain | null
) => void

const CAPABILITY_SETS: Record<WindowKind, ReadonlySet<IncomingIpcChannel>> = {
  startup: new Set(WINDOW_IPC_CAPABILITIES.startup),
  main: new Set(WINDOW_IPC_CAPABILITIES.main),
  'live2d-pet': new Set(WINDOW_IPC_CAPABILITIES['live2d-pet'])
}

export function isIpcChannelAllowed(kind: WindowKind, channel: IncomingIpcChannel): boolean {
  return CAPABILITY_SETS[kind].has(channel)
}

export function createIpcAuthorizer(
  resolveWindowKind: ResolveWindowKind,
  isTrustedFrameUrl: (url: string) => boolean
): IpcAuthorizer {
  return (sender, channel, senderFrame) => {
    const kind = resolveWindowKind(sender)
    if (
      !kind ||
      !senderFrame ||
      senderFrame !== sender.mainFrame ||
      !isTrustedFrameUrl(senderFrame.url) ||
      !isIpcChannelAllowed(kind, channel)
    ) {
      throw new Error(`IPC_UNAUTHORIZED:${channel}`)
    }
  }
}
