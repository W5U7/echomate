import {
  isLive2DEmotion,
  isLive2DModelId,
  type Live2DEmotion,
  type Live2DModelId,
  type Live2DPetScaleMultiplier
} from './live2dModelContract'
import {
  isPetRendererPreferences,
  type PetRendererPreferences,
  type PetRendererPreferencesPatch
} from './petRendererContract'

export const IPC_CHANNELS = {
  chatStream: {
    event: 'chat-stream:event',
    reportReadyState: 'chat-stream:report-ready-state',
    getReadyState: 'chat-stream:get-ready-state'
  },
  mainWindow: {
    completeStartup: 'main-window:complete-startup',
    minimize: 'main-window:minimize',
    toggleMaximize: 'main-window:toggle-maximize',
    close: 'main-window:close',
    getState: 'main-window:get-state',
    resolveCloseRequest: 'main-window:resolve-close-request',
    ackCloseRequest: 'main-window:ack-close-request',
    closeRequested: 'main-window:close-requested',
    stateChanged: 'main-window:state-changed'
  },
  live2dPet: {
    open: 'live2d-pet:open',
    toggle: 'live2d-pet:toggle',
    getSettings: 'live2d-pet:get-settings',
    getContext: 'live2d-pet:get-context',
    getRendererPreferences: 'live2d-pet:get-renderer-preferences',
    setRendererPreferences: 'live2d-pet:set-renderer-preferences',
    setIgnoreMouseEvents: 'live2d-pet:set-ignore-mouse-events',
    showContextMenu: 'live2d-pet:show-context-menu',
    dragStart: 'live2d-pet:drag-start',
    dragMove: 'live2d-pet:drag-move',
    dragEnd: 'live2d-pet:drag-end',
    command: 'live2d-pet:command',
    openMainChat: 'live2d-pet:open-main-chat'
  },
  screenObservation: {
    captureAllowedWindow: 'screen-observation:capture-allowed-window',
    captureAndDiff: 'screen-observation:capture-and-diff',
    getCapturePermissionStatus: 'screen-observation:get-capture-permission-status',
    listCaptureWindows: 'screen-observation:list-capture-windows',
    getCaptureSettings: 'screen-observation:get-capture-settings',
    setCaptureSettings: 'screen-observation:set-capture-settings',
    clearSessionGrants: 'screen-observation:clear-session-grants',
    reportChatActivity: 'screen-observation:report-chat-activity'
  }
} as const

export const IPC_CHANNEL_GROUPS = {
  invoke: [
    IPC_CHANNELS.chatStream.getReadyState,
    IPC_CHANNELS.mainWindow.completeStartup,
    IPC_CHANNELS.mainWindow.minimize,
    IPC_CHANNELS.mainWindow.toggleMaximize,
    IPC_CHANNELS.mainWindow.close,
    IPC_CHANNELS.mainWindow.getState,
    IPC_CHANNELS.mainWindow.resolveCloseRequest,
    IPC_CHANNELS.mainWindow.ackCloseRequest,
    IPC_CHANNELS.live2dPet.open,
    IPC_CHANNELS.live2dPet.toggle,
    IPC_CHANNELS.live2dPet.getSettings,
    IPC_CHANNELS.live2dPet.getContext,
    IPC_CHANNELS.live2dPet.getRendererPreferences,
    IPC_CHANNELS.live2dPet.setRendererPreferences,
    IPC_CHANNELS.screenObservation.captureAllowedWindow,
    IPC_CHANNELS.screenObservation.captureAndDiff,
    IPC_CHANNELS.screenObservation.getCapturePermissionStatus,
    IPC_CHANNELS.screenObservation.listCaptureWindows,
    IPC_CHANNELS.screenObservation.getCaptureSettings,
    IPC_CHANNELS.screenObservation.setCaptureSettings,
    IPC_CHANNELS.screenObservation.clearSessionGrants
  ],
  rendererToMain: [
    IPC_CHANNELS.chatStream.event,
    IPC_CHANNELS.chatStream.reportReadyState,
    IPC_CHANNELS.live2dPet.setIgnoreMouseEvents,
    IPC_CHANNELS.live2dPet.showContextMenu,
    IPC_CHANNELS.live2dPet.dragStart,
    IPC_CHANNELS.live2dPet.dragMove,
    IPC_CHANNELS.live2dPet.dragEnd,
    IPC_CHANNELS.live2dPet.command,
    IPC_CHANNELS.live2dPet.openMainChat,
    IPC_CHANNELS.screenObservation.reportChatActivity
  ],
  mainToRenderer: [
    IPC_CHANNELS.chatStream.event,
    IPC_CHANNELS.mainWindow.closeRequested,
    IPC_CHANNELS.mainWindow.stateChanged,
    IPC_CHANNELS.live2dPet.command,
    IPC_CHANNELS.live2dPet.openMainChat
  ]
} as const

export type MainWindowCloseDecision = 'minimize-to-tray' | 'quit'

export type MainWindowCloseRequest = {
  requestId: number
}

export type MainWindowCloseResponse = {
  requestId: number
  decision: MainWindowCloseDecision
  remember: boolean
}

export type IpcAcceptedResult = {
  accepted: boolean
}

export const CHAT_STREAM_EVENT_NAMES = [
  'connected',
  'heartbeat',
  'processing',
  'reply_chunk',
  'reply_done',
  'pet_reaction',
  'error'
] as const

export type ChatStreamEventName = (typeof CHAT_STREAM_EVENT_NAMES)[number]

export type MainWindowState = {
  maximized: boolean
}

export type Live2DPetWindowResult = {
  visible: boolean
  alwaysOnTop: boolean
  scaleMultiplier: Live2DPetScaleMultiplier
}

export type Live2DPetDragPoint = {
  screenX: number
  screenY: number
}

export type WindowCaptureResult = {
  dataUrl: string
  width: number
  height: number
  sourceName: string
  capturedAt: string
}

export type ScreenObservationCaptureMode = 'follow_foreground' | 'pinned_window'

export type ScreenObservationCanonicalCaptureMode = ScreenObservationCaptureMode

export type ScreenObservationLegacyCaptureMode = 'active_window' | 'allowed_windows'

export type ScreenObservationForegroundScope = 'all' | 'allowlist'

export type ScreenCaptureSkipReason =
  | 'unchanged_frame'
  | 'dwell_too_short'
  | 'privacy_blocked'
  | 'pinned_window_not_selected'
  | 'target_window_unavailable'
  | 'os_locked_or_idle'
  | 'permission_denied'
  | 'self_window'
  | 'chat_active_suppressed'
  | 'no_active_window'
  | 'active_window_not_allowed'
  | 'capture_settings_changed'

export type ScreenObservationCaptureSkipReason =
  | 'no_active_window'
  | 'active_window_not_allowed'
  | 'pinned_window_not_selected'
  | 'pinned_window_unavailable'
  | 'capture_settings_changed'

export type ScreenObservationCaptureRule = {
  id: string
  appKey: string
  titlePattern?: string | null
  displayLabel: string
}

export type ScreenObservationPermissionStatus = {
  granted: boolean
  platform: string
  canOpenSettings: boolean
}

export type CaptureWindowInfo = {
  id: string
  title: string
  appName?: string
  thumbnail?: string
}

export type ScreenObservationCaptureSettings = {
  mode: ScreenObservationCanonicalCaptureMode
  foregroundScope: ScreenObservationForegroundScope
  pinnedSourceId: string | null
  allowlist: string[]
  allowlistRules: ScreenObservationCaptureRule[]
  denylistPatterns: string[]
  pinnedAppHint: ScreenObservationCaptureRule | null
  idlePauseSeconds: number
  dwellThresholdMs: number
}

export type PartialScreenObservationCaptureSettingsInput = {
  mode: ScreenObservationCanonicalCaptureMode
  foregroundScope: ScreenObservationForegroundScope
  pinnedSourceId: string | null
  allowlist: string[]
  allowlistRules?: ScreenObservationCaptureRule[]
  denylistPatterns?: string[]
  pinnedAppHint?: ScreenObservationCaptureRule | null
  idlePauseSeconds?: number
  dwellThresholdMs?: number
}

export type LegacyScreenObservationCaptureSettings = {
  mode: ScreenObservationLegacyCaptureMode
  allowlist: string[]
}

export type ScreenObservationCaptureSettingsInput =
  | ScreenObservationCaptureSettings
  | PartialScreenObservationCaptureSettingsInput
  | LegacyScreenObservationCaptureSettings

export type CapturedRawFrame = {
  pixelFormat: 'png'
  bytes: Uint8Array
  width: number
  height: number
  capturedAt: string
}

export type LocalDiffMetrics = {
  dhashFingerprint: string
  hashSimilarity: number | null
  changedPixelRatio: number | null
  maxBlockChangedRatio: number | null
  localChangeLevel: 'initial' | 'candidate_major' | 'anchor_refresh'
  localSuppressedCount: number
  contextSwitched: boolean
  dwellMs: number
}

export type CaptureAndDiffOptions = {
  lastChatActivityAtMs?: number | null
  forceAnchorRefresh?: boolean
}

export type CaptureAndDiffResult =
  | {
      kind: 'skipped'
      reason: ScreenCaptureSkipReason
      fallbackToTextNudge: boolean
    }
  | {
      kind: 'ready'
      captureSessionId: string
      sourceName: string
      appName: string
      currentFrame: CapturedRawFrame
      anchorFrame: CapturedRawFrame | null
      anchorObservationId: string | null
      diffMetrics: LocalDiffMetrics
    }

export type CaptureAllowedWindowResult =
  | ({ kind: 'captured'; captureSessionId: string } & WindowCaptureResult)
  | { kind: 'skipped'; reason: ScreenObservationCaptureSkipReason }

export type Live2DPetCharacterContext = {
  characterId: number | null
  modelId: Live2DModelId
  emotion: Live2DEmotion
}

export type Live2DPetCommand =
  | ({ type: 'select-character' } & Live2DPetCharacterContext)
  | {
      type: 'character-config-changed'
      characterId: number
      modelId: Live2DModelId
    }
  | {
      type: 'set-renderer-preference'
      preferences: PetRendererPreferences
    }

export type ChatStreamReadyState = {
  ready: boolean
}

export type ProactiveContextAnchor = {
  characterId: number
  proactiveMessageId: number | null
  observationId: string | null
  interactionId: string | null
  bubbleText: string
  topicTag?: string | null
  appCategory?: string | null
}

export type IpcInvokeContract = {
  [IPC_CHANNELS.chatStream.getReadyState]: { args: []; result: ChatStreamReadyState }
  [IPC_CHANNELS.mainWindow.completeStartup]: { args: []; result: void }
  [IPC_CHANNELS.mainWindow.minimize]: { args: []; result: MainWindowState }
  [IPC_CHANNELS.mainWindow.toggleMaximize]: { args: []; result: MainWindowState }
  [IPC_CHANNELS.mainWindow.close]: { args: []; result: void }
  [IPC_CHANNELS.mainWindow.getState]: { args: []; result: MainWindowState }
  [IPC_CHANNELS.mainWindow.resolveCloseRequest]: {
    args: [payload: MainWindowCloseResponse]
    result: IpcAcceptedResult
  }
  [IPC_CHANNELS.mainWindow.ackCloseRequest]: {
    args: [payload: MainWindowCloseRequest]
    result: IpcAcceptedResult
  }
  [IPC_CHANNELS.live2dPet.open]: {
    args: [context: Live2DPetCharacterContext]
    result: Live2DPetWindowResult
  }
  [IPC_CHANNELS.live2dPet.toggle]: { args: []; result: Live2DPetWindowResult }
  [IPC_CHANNELS.live2dPet.getSettings]: { args: []; result: Live2DPetWindowResult }
  [IPC_CHANNELS.live2dPet.getContext]: { args: []; result: Live2DPetCharacterContext }
  [IPC_CHANNELS.live2dPet.getRendererPreferences]: { args: []; result: PetRendererPreferences }
  [IPC_CHANNELS.live2dPet.setRendererPreferences]: {
    args: [patch: PetRendererPreferencesPatch]
    result: PetRendererPreferences
  }
  [IPC_CHANNELS.screenObservation.captureAllowedWindow]: {
    args: []
    result: CaptureAllowedWindowResult
  }
  [IPC_CHANNELS.screenObservation.captureAndDiff]: {
    args: [options?: CaptureAndDiffOptions]
    result: CaptureAndDiffResult
  }
  [IPC_CHANNELS.screenObservation.getCapturePermissionStatus]: {
    args: []
    result: ScreenObservationPermissionStatus
  }
  [IPC_CHANNELS.screenObservation.listCaptureWindows]: {
    args: []
    result: CaptureWindowInfo[]
  }
  [IPC_CHANNELS.screenObservation.getCaptureSettings]: {
    args: []
    result: ScreenObservationCaptureSettings
  }
  [IPC_CHANNELS.screenObservation.setCaptureSettings]: {
    args: [settings: ScreenObservationCaptureSettingsInput]
    result: void
  }
  [IPC_CHANNELS.screenObservation.clearSessionGrants]: {
    args: []
    result: void
  }
}

export type RendererToMainEventContract = {
  [IPC_CHANNELS.chatStream.event]: { args: [event: ChatStreamEventName, rawData: string] }
  [IPC_CHANNELS.chatStream.reportReadyState]: { args: [ready: boolean] }
  [IPC_CHANNELS.live2dPet.setIgnoreMouseEvents]: { args: [ignored: boolean] }
  [IPC_CHANNELS.live2dPet.showContextMenu]: { args: [] }
  [IPC_CHANNELS.live2dPet.dragStart]: { args: [point: Live2DPetDragPoint] }
  [IPC_CHANNELS.live2dPet.dragMove]: { args: [point: Live2DPetDragPoint] }
  [IPC_CHANNELS.live2dPet.dragEnd]: { args: [] }
  [IPC_CHANNELS.live2dPet.command]: { args: [command: Live2DPetCommand] }
  [IPC_CHANNELS.live2dPet.openMainChat]: { args: [anchor: ProactiveContextAnchor] }
  [IPC_CHANNELS.screenObservation.reportChatActivity]: { args: [timestampMs?: number] }
}

export type MainToRendererEventContract = {
  [IPC_CHANNELS.chatStream.event]: { args: [event: ChatStreamEventName, rawData: string] }
  [IPC_CHANNELS.mainWindow.closeRequested]: { args: [payload: MainWindowCloseRequest] }
  [IPC_CHANNELS.mainWindow.stateChanged]: { args: [state: MainWindowState] }
  [IPC_CHANNELS.live2dPet.command]: { args: [command: Live2DPetCommand] }
  [IPC_CHANNELS.live2dPet.openMainChat]: { args: [anchor: ProactiveContextAnchor] }
}

export type EchoMatePreloadApi = {
  platform: string
  chatStream: {
    forward: (event: ChatStreamEventName, rawData: string) => void
    onEvent: (listener: (event: ChatStreamEventName, rawData: string) => void) => () => void
    reportReadyState: (ready: boolean) => void
    getReadyState: () => Promise<ChatStreamReadyState>
  }
  mainWindow: {
    completeStartup: () => Promise<void>
    minimize: () => Promise<MainWindowState>
    toggleMaximize: () => Promise<MainWindowState>
    close: () => Promise<void>
    getState: () => Promise<MainWindowState>
    ackCloseRequest: (requestId: number) => Promise<IpcAcceptedResult>
    resolveCloseRequest: (payload: MainWindowCloseResponse) => Promise<IpcAcceptedResult>
    onCloseRequested: (listener: (requestId: number) => void) => () => void
    onStateChanged: (listener: (state: MainWindowState) => void) => () => void
  }
  live2dPet: {
    open: (context: Live2DPetCharacterContext) => Promise<Live2DPetWindowResult>
    toggle: () => Promise<Live2DPetWindowResult>
    setIgnoreMouseEvents: (ignored: boolean) => void
    getSettings: () => Promise<Live2DPetWindowResult>
    getContext: () => Promise<Live2DPetCharacterContext>
    getRendererPreferences: () => Promise<PetRendererPreferences>
    setRendererPreferences: (patch: PetRendererPreferencesPatch) => Promise<PetRendererPreferences>
    showContextMenu: () => void
    startDrag: (point: Live2DPetDragPoint) => void
    moveDrag: (point: Live2DPetDragPoint) => void
    endDrag: () => void
    sendCommand: (command: Live2DPetCommand) => void
    onCommand: (listener: (command: Live2DPetCommand) => void) => () => void
    openMainChat: (anchor: ProactiveContextAnchor) => void
    onOpenMainChat: (listener: (anchor: ProactiveContextAnchor) => void) => () => void
  }
  screenObservation: {
    captureAllowedWindow: () => Promise<CaptureAllowedWindowResult>
    captureAndDiff: (options?: CaptureAndDiffOptions) => Promise<CaptureAndDiffResult>
    getCapturePermissionStatus: () => Promise<ScreenObservationPermissionStatus>
    listCaptureWindows: () => Promise<CaptureWindowInfo[]>
    getCaptureSettings: () => Promise<ScreenObservationCaptureSettings>
    setCaptureSettings: (settings: ScreenObservationCaptureSettingsInput) => Promise<void>
    clearSessionGrants: () => Promise<void>
    reportChatActivity: (timestampMs?: number) => void
  }
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

export function isChatStreamEventName(value: unknown): value is ChatStreamEventName {
  return CHAT_STREAM_EVENT_NAMES.some((event) => event === value)
}

export function isMainWindowCloseDecision(value: unknown): value is MainWindowCloseDecision {
  return value === 'minimize-to-tray' || value === 'quit'
}

export function isMainWindowState(value: unknown): value is MainWindowState {
  return isRecord(value) && typeof value.maximized === 'boolean'
}

export function isLive2DPetCharacterContext(value: unknown): value is Live2DPetCharacterContext {
  return (
    isRecord(value) &&
    (value.characterId === null || isPositiveInteger(value.characterId)) &&
    isLive2DModelId(value.modelId) &&
    isLive2DEmotion(value.emotion)
  )
}

export function isLive2DPetCommand(value: unknown): value is Live2DPetCommand {
  if (!isRecord(value)) return false
  if (value.type === 'select-character') return isLive2DPetCharacterContext(value)
  if (value.type === 'set-renderer-preference') {
    return isPetRendererPreferences(value.preferences)
  }
  return (
    value.type === 'character-config-changed' &&
    isPositiveInteger(value.characterId) &&
    isLive2DModelId(value.modelId)
  )
}

export function isProactiveContextAnchor(value: unknown): value is ProactiveContextAnchor {
  return (
    isRecord(value) &&
    isPositiveInteger(value.characterId) &&
    (value.proactiveMessageId === null || isPositiveInteger(value.proactiveMessageId)) &&
    (value.observationId === null || typeof value.observationId === 'string') &&
    (value.interactionId === null || typeof value.interactionId === 'string') &&
    typeof value.bubbleText === 'string' &&
    value.bubbleText.trim().length > 0
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
