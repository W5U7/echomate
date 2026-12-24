import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  isCaptureAndDiffOptions,
  isChatStreamEventName,
  isChatStreamStatus,
  isLive2DPetCharacterContext,
  isLive2DPetCommand,
  isLive2DPetDragPoint,
  isLive2DPetRendererCommand,
  isLive2DPetSyncSnapshot,
  isMainWindowCloseBehavior,
  isMainWindowCloseDecision,
  isMainWindowNavigatePayload,
  isMainWindowState,
  isPositiveInteger,
  isProactiveContextAnchor,
  isScreenObservationCaptureSettingsInput,
  isValidServerApiOrigin,
  type AuthRefreshFinishPayload,
  type CaptureAndDiffOptions,
  type EchoMatePreloadApi,
  type ChatStreamEventName,
  type ChatStreamStatus,
  type IpcInvokeContract,
  type Live2DPetCharacterContext,
  type Live2DPetCommand,
  type Live2DPetDragPoint,
  type Live2DPetRendererCommand,
  type Live2DPetSyncSnapshot,
  type MainToRendererEventContract,
  type MainWindowCloseBehavior,
  type MainWindowCloseResponse,
  type MainWindowNavigatePayload,
  type MainWindowState,
  type ProactiveContextAnchor,
  type RendererToMainEventContract,
  type ScreenObservationCaptureSettingsInput
} from '../shared/electronIpcContract'
import { isRecord } from '../shared/guards'
import {
  isLive2DPetScaleMultiplier,
  type Live2DPetScaleMultiplier
} from '../shared/live2dModelContract'
import {
  isPetRendererPreferencesPatch,
  type PetRendererPreferencesPatch
} from '../shared/petRendererContract'

function invokeMain<TChannel extends keyof IpcInvokeContract>(
  channel: TChannel,
  ...args: IpcInvokeContract[TChannel]['args']
): Promise<IpcInvokeContract[TChannel]['result']> {
  return ipcRenderer.invoke(channel, ...args)
}

function sendToMain<TChannel extends keyof RendererToMainEventContract>(
  channel: TChannel,
  ...args: RendererToMainEventContract[TChannel]['args']
): void {
  ipcRenderer.send(channel, ...args)
}

function subscribeToMain<TChannel extends keyof MainToRendererEventContract>(
  channel: TChannel,
  listener: (...args: MainToRendererEventContract[TChannel]['args']) => void
): () => void {
  const handler = (_event: Electron.IpcRendererEvent, ...args: unknown[]): void => {
    listener(...(args as unknown as MainToRendererEventContract[TChannel]['args']))
  }

  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

// Custom APIs for renderer
const api = {
  platform: process.platform,
  auth: {
    getGeneration: () => invokeMain(IPC_CHANNELS.auth.getGeneration),
    beginRefresh: (seenGeneration: number) => {
      if (
        typeof seenGeneration !== 'number' ||
        !Number.isInteger(seenGeneration) ||
        seenGeneration < 0
      ) {
        throw new Error('INVALID_AUTH_REFRESH_GENERATION')
      }
      return invokeMain(IPC_CHANNELS.auth.beginRefresh, seenGeneration)
    },
    finishRefresh: (payload: AuthRefreshFinishPayload) => {
      if (
        !isRecord(payload) ||
        !isPositiveInteger(payload.leaseId) ||
        typeof payload.succeeded !== 'boolean' ||
        (payload.expired !== undefined && typeof payload.expired !== 'boolean')
      ) {
        throw new Error('INVALID_AUTH_REFRESH_FINISH')
      }
      return invokeMain(IPC_CHANNELS.auth.finishRefresh, payload)
    },
    notifySessionEnded: () => invokeMain(IPC_CHANNELS.auth.notifySessionEnded),
    onSessionEnded: (listener: () => void) =>
      subscribeToMain(IPC_CHANNELS.auth.sessionEnded, () => {
        listener()
      })
  },
  serverConfig: {
    getOrigin: () => invokeMain(IPC_CHANNELS.serverConfig.getOrigin),
    setOrigin: (origin: string) => {
      if (!isValidServerApiOrigin(origin)) {
        throw new Error('INVALID_SERVER_API_ORIGIN')
      }
      return invokeMain(IPC_CHANNELS.serverConfig.setOrigin, origin)
    },
    resetOrigin: () => invokeMain(IPC_CHANNELS.serverConfig.resetOrigin),
    testConnection: (origin: string) => {
      if (typeof origin !== 'string') {
        throw new Error('INVALID_SERVER_API_ORIGIN')
      }
      return invokeMain(IPC_CHANNELS.serverConfig.testConnection, origin)
    },
    onOriginChanged: (listener: (origin: string) => void) =>
      subscribeToMain(IPC_CHANNELS.serverConfig.originChanged, (origin) => {
        if (typeof origin === 'string') {
          listener(origin)
        }
      })
  },
  chatStream: {
    forward: (event: ChatStreamEventName, rawData: string) => {
      if (!isChatStreamEventName(event) || typeof rawData !== 'string') {
        throw new Error('INVALID_CHAT_STREAM_EVENT')
      }
      sendToMain(IPC_CHANNELS.chatStream.event, event, rawData)
    },
    reportStatus: (status: ChatStreamStatus) => {
      if (!isChatStreamStatus(status)) {
        throw new Error('INVALID_CHAT_STREAM_STATUS')
      }
      sendToMain(IPC_CHANNELS.chatStream.status, status)
    },
    getStatus: () => invokeMain(IPC_CHANNELS.chatStream.getStatus),
    onEvent: (listener: (event: ChatStreamEventName, rawData: string) => void) => {
      return subscribeToMain(IPC_CHANNELS.chatStream.event, (event, rawData) => {
        if (!isChatStreamEventName(event) || typeof rawData !== 'string') return
        listener(event, rawData)
      })
    }
  },
  mainWindow: {
    completeStartup: async () => {
      await invokeMain(IPC_CHANNELS.mainWindow.completeStartup)
    },
    minimize: () => invokeMain(IPC_CHANNELS.mainWindow.minimize),
    toggleMaximize: () => invokeMain(IPC_CHANNELS.mainWindow.toggleMaximize),
    close: () => invokeMain(IPC_CHANNELS.mainWindow.close),
    getState: () => invokeMain(IPC_CHANNELS.mainWindow.getState),
    getCloseBehavior: () => invokeMain(IPC_CHANNELS.mainWindow.getCloseBehavior),
    setCloseBehavior: (behavior: MainWindowCloseBehavior) => {
      if (!isMainWindowCloseBehavior(behavior)) {
        throw new Error('INVALID_MAIN_WINDOW_CLOSE_BEHAVIOR')
      }
      return invokeMain(IPC_CHANNELS.mainWindow.setCloseBehavior, behavior)
    },
    ackCloseRequest: (requestId: number) => {
      if (!isPositiveInteger(requestId)) {
        throw new Error('INVALID_MAIN_WINDOW_CLOSE_REQUEST_ID')
      }
      return invokeMain(IPC_CHANNELS.mainWindow.ackCloseRequest, { requestId })
    },
    resolveCloseRequest: (payload: MainWindowCloseResponse) => {
      if (
        !isRecord(payload) ||
        !isPositiveInteger(payload.requestId) ||
        !isMainWindowCloseDecision(payload.decision) ||
        typeof payload.remember !== 'boolean'
      ) {
        throw new Error('INVALID_MAIN_WINDOW_CLOSE_RESPONSE')
      }
      return invokeMain(IPC_CHANNELS.mainWindow.resolveCloseRequest, payload)
    },
    onCloseRequested: (listener: (requestId: number) => void) => {
      return subscribeToMain(IPC_CHANNELS.mainWindow.closeRequested, (payload) => {
        if (!isRecord(payload) || !isPositiveInteger(payload.requestId)) {
          console.error('[Main window preload] invalid close request payload', payload)
          return
        }
        listener(payload.requestId)
      })
    },
    onStateChanged: (listener: (state: MainWindowState) => void) => {
      return subscribeToMain(IPC_CHANNELS.mainWindow.stateChanged, (payload) => {
        if (!isMainWindowState(payload)) {
          console.error('[Main window preload] invalid state payload', payload)
          return
        }
        listener(payload)
      })
    },
    onNavigate: (listener: (payload: MainWindowNavigatePayload) => void) => {
      return subscribeToMain(IPC_CHANNELS.mainWindow.navigate, (payload) => {
        if (!isMainWindowNavigatePayload(payload)) {
          console.error('[Main window preload] invalid navigate payload', payload)
          return
        }
        listener(payload)
      })
    }
  },
  live2dPet: {
    open: (context: Live2DPetCharacterContext) => {
      if (!isLive2DPetCharacterContext(context)) {
        throw new Error('INVALID_LIVE2D_PET_CHARACTER_CONTEXT')
      }
      return invokeMain(IPC_CHANNELS.live2dPet.open, context)
    },
    toggle: () => invokeMain(IPC_CHANNELS.live2dPet.toggle),
    setIgnoreMouseEvents: (ignored: boolean) => {
      if (typeof ignored !== 'boolean') {
        throw new Error('INVALID_LIVE2D_PET_IGNORE_MOUSE_EVENTS')
      }
      sendToMain(IPC_CHANNELS.live2dPet.setIgnoreMouseEvents, ignored)
    },
    setGravityEnabled: (enabled: boolean) => {
      if (typeof enabled !== 'boolean') {
        throw new Error('INVALID_LIVE2D_PET_GRAVITY_ENABLED')
      }
      return invokeMain(IPC_CHANNELS.live2dPet.setGravityEnabled, enabled)
    },
    setWindowPerchEnabled: (enabled: boolean) => {
      if (typeof enabled !== 'boolean') {
        throw new Error('INVALID_LIVE2D_PET_WINDOW_PERCH_ENABLED')
      }
      return invokeMain(IPC_CHANNELS.live2dPet.setWindowPerchEnabled, enabled)
    },
    setWorkRhythmEnabled: (enabled: boolean) => {
      if (typeof enabled !== 'boolean') {
        throw new Error('INVALID_LIVE2D_PET_WORK_RHYTHM_ENABLED')
      }
      return invokeMain(IPC_CHANNELS.live2dPet.setWorkRhythmEnabled, enabled)
    },
    setScale: (scaleMultiplier: Live2DPetScaleMultiplier) => {
      if (!isLive2DPetScaleMultiplier(scaleMultiplier)) {
        throw new Error('INVALID_LIVE2D_PET_SCALE')
      }
      return invokeMain(IPC_CHANNELS.live2dPet.setScale, scaleMultiplier)
    },
    setAlwaysOnTop: (alwaysOnTop: boolean) => {
      if (typeof alwaysOnTop !== 'boolean') {
        throw new Error('INVALID_LIVE2D_PET_ALWAYS_ON_TOP')
      }
      return invokeMain(IPC_CHANNELS.live2dPet.setAlwaysOnTop, alwaysOnTop)
    },
    resetPosition: () => invokeMain(IPC_CHANNELS.live2dPet.resetPosition),
    getSyncSnapshot: () => invokeMain(IPC_CHANNELS.live2dPet.getSyncSnapshot),
    setRendererPreferences: (patch: PetRendererPreferencesPatch) => {
      if (!isPetRendererPreferencesPatch(patch)) {
        throw new Error('INVALID_PET_RENDERER_PREFERENCES')
      }
      return invokeMain(IPC_CHANNELS.live2dPet.setRendererPreferences, patch)
    },
    showContextMenu: () => sendToMain(IPC_CHANNELS.live2dPet.showContextMenu),
    openChat: () => sendToMain(IPC_CHANNELS.live2dPet.openChat),
    startDrag: (point: Live2DPetDragPoint) => {
      if (!isLive2DPetDragPoint(point)) {
        throw new Error('INVALID_LIVE2D_PET_DRAG_POINT')
      }
      sendToMain(IPC_CHANNELS.live2dPet.dragStart, point)
    },
    moveDrag: (point: Live2DPetDragPoint) => {
      if (!isLive2DPetDragPoint(point)) {
        throw new Error('INVALID_LIVE2D_PET_DRAG_POINT')
      }
      sendToMain(IPC_CHANNELS.live2dPet.dragMove, point)
    },
    endDrag: () => sendToMain(IPC_CHANNELS.live2dPet.dragEnd),
    sendCommand: (command: Live2DPetRendererCommand) => {
      if (!isLive2DPetRendererCommand(command)) {
        throw new Error('INVALID_LIVE2D_PET_COMMAND')
      }
      sendToMain(IPC_CHANNELS.live2dPet.command, command)
    },
    onCommand: (listener: (command: Live2DPetCommand) => void) => {
      return subscribeToMain(IPC_CHANNELS.live2dPet.command, (command) => {
        if (isLive2DPetCommand(command)) {
          listener(command)
          return
        }
        console.error('[Live2D pet preload] invalid command payload', command)
      })
    },
    openMainChat: (anchor: ProactiveContextAnchor) => {
      if (!isProactiveContextAnchor(anchor)) {
        throw new Error('INVALID_PROACTIVE_CONTEXT_ANCHOR')
      }
      sendToMain(IPC_CHANNELS.live2dPet.openMainChat, anchor)
    },
    onOpenMainChat: (listener: (anchor: ProactiveContextAnchor) => void) => {
      return subscribeToMain(IPC_CHANNELS.live2dPet.openMainChat, (anchor) => {
        if (isProactiveContextAnchor(anchor)) {
          listener(anchor)
          return
        }
        console.error('[Live2D pet preload] invalid openMainChat payload', anchor)
      })
    },
    onStateSync: (listener: (snapshot: Live2DPetSyncSnapshot) => void) => {
      return subscribeToMain(IPC_CHANNELS.live2dPet.stateSync, (snapshot) => {
        if (isLive2DPetSyncSnapshot(snapshot)) {
          listener(snapshot)
          return
        }
        console.error('[Live2D pet preload] invalid state sync payload', snapshot)
      })
    }
  },
  screenObservation: {
    captureAndDiff: (options?: CaptureAndDiffOptions) => {
      if (options !== undefined && !isCaptureAndDiffOptions(options)) {
        throw new Error('INVALID_CAPTURE_AND_DIFF_OPTIONS')
      }
      return invokeMain(IPC_CHANNELS.screenObservation.captureAndDiff, options)
    },
    commitCapturedAnchor: (captureSessionId: string) => {
      if (typeof captureSessionId !== 'string' || !captureSessionId.trim()) {
        throw new Error('INVALID_CAPTURE_SESSION_ID')
      }
      return invokeMain(IPC_CHANNELS.screenObservation.commitAnchor, captureSessionId)
    },
    listCaptureWindows: () => invokeMain(IPC_CHANNELS.screenObservation.listCaptureWindows),
    getCaptureSettings: () => invokeMain(IPC_CHANNELS.screenObservation.getCaptureSettings),
    setCaptureSettings: (settings: ScreenObservationCaptureSettingsInput) => {
      if (!isScreenObservationCaptureSettingsInput(settings)) {
        throw new Error('INVALID_SCREEN_OBSERVATION_CAPTURE_SETTINGS')
      }
      return invokeMain(IPC_CHANNELS.screenObservation.setCaptureSettings, settings)
    },
    clearSessionGrants: () => invokeMain(IPC_CHANNELS.screenObservation.clearSessionGrants),
    reportChatActivity: (timestampMs?: number) => {
      if (
        timestampMs !== undefined &&
        (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs))
      ) {
        throw new Error('INVALID_CHAT_ACTIVITY_TIMESTAMP')
      }
      sendToMain(IPC_CHANNELS.screenObservation.reportChatActivity, timestampMs)
    },
    setPaused: (paused: boolean) => {
      if (typeof paused !== 'boolean') {
        throw new Error('INVALID_SCREEN_OBSERVATION_PAUSED')
      }
      return invokeMain(IPC_CHANNELS.screenObservation.setPaused, paused)
    }
  }
} satisfies EchoMatePreloadApi

contextBridge.exposeInMainWorld('api', api)
