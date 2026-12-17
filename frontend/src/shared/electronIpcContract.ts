import {
  isLive2DEmotion,
  isLive2DModelId,
  isLive2DPetScaleMultiplier,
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
  auth: {
    beginRefresh: 'auth:begin-refresh',
    finishRefresh: 'auth:finish-refresh',
    notifySessionEnded: 'auth:notify-session-ended',
    sessionEnded: 'auth:session-ended'
  },
  chatStream: {
    event: 'chat-stream:event',
    status: 'chat-stream:status',
    getStatus: 'chat-stream:get-status',
    reportReadyState: 'chat-stream:report-ready-state',
    getReadyState: 'chat-stream:get-ready-state'
  },
  mainWindow: {
    completeStartup: 'main-window:complete-startup',
    minimize: 'main-window:minimize',
    toggleMaximize: 'main-window:toggle-maximize',
    close: 'main-window:close',
    getState: 'main-window:get-state',
    getCloseBehavior: 'main-window:get-close-behavior',
    setCloseBehavior: 'main-window:set-close-behavior',
    resolveCloseRequest: 'main-window:resolve-close-request',
    ackCloseRequest: 'main-window:ack-close-request',
    closeRequested: 'main-window:close-requested',
    stateChanged: 'main-window:state-changed',
    navigate: 'main-window:navigate'
  },
  live2dPet: {
    open: 'live2d-pet:open',
    toggle: 'live2d-pet:toggle',
    getSettings: 'live2d-pet:get-settings',
    setGravityEnabled: 'live2d-pet:set-gravity-enabled',
    setScale: 'live2d-pet:set-scale',
    setAlwaysOnTop: 'live2d-pet:set-always-on-top',
    resetPosition: 'live2d-pet:reset-position',
    getSyncSnapshot: 'live2d-pet:get-sync-snapshot',
    getContext: 'live2d-pet:get-context',
    getRendererPreferences: 'live2d-pet:get-renderer-preferences',
    setRendererPreferences: 'live2d-pet:set-renderer-preferences',
    setIgnoreMouseEvents: 'live2d-pet:set-ignore-mouse-events',
    showContextMenu: 'live2d-pet:show-context-menu',
    openChat: 'live2d-pet:open-chat',
    dragStart: 'live2d-pet:drag-start',
    dragMove: 'live2d-pet:drag-move',
    dragEnd: 'live2d-pet:drag-end',
    command: 'live2d-pet:command',
    openMainChat: 'live2d-pet:open-main-chat',
    stateSync: 'live2d-pet:state-sync'
  },
  screenObservation: {
    captureAllowedWindow: 'screen-observation:capture-allowed-window',
    captureAndDiff: 'screen-observation:capture-and-diff',
    getCapturePermissionStatus: 'screen-observation:get-capture-permission-status',
    listCaptureWindows: 'screen-observation:list-capture-windows',
    getCaptureSettings: 'screen-observation:get-capture-settings',
    setCaptureSettings: 'screen-observation:set-capture-settings',
    clearSessionGrants: 'screen-observation:clear-session-grants',
    reportChatActivity: 'screen-observation:report-chat-activity',
    getPaused: 'screen-observation:get-paused',
    setPaused: 'screen-observation:set-paused'
  }
} as const

export const IPC_CHANNEL_GROUPS = {
  invoke: [
    IPC_CHANNELS.auth.beginRefresh,
    IPC_CHANNELS.auth.finishRefresh,
    IPC_CHANNELS.auth.notifySessionEnded,
    IPC_CHANNELS.chatStream.getStatus,
    IPC_CHANNELS.chatStream.getReadyState,
    IPC_CHANNELS.mainWindow.completeStartup,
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
    IPC_CHANNELS.screenObservation.captureAllowedWindow,
    IPC_CHANNELS.screenObservation.captureAndDiff,
    IPC_CHANNELS.screenObservation.getCapturePermissionStatus,
    IPC_CHANNELS.screenObservation.listCaptureWindows,
    IPC_CHANNELS.screenObservation.getCaptureSettings,
    IPC_CHANNELS.screenObservation.setCaptureSettings,
    IPC_CHANNELS.screenObservation.clearSessionGrants,
    IPC_CHANNELS.screenObservation.getPaused,
    IPC_CHANNELS.screenObservation.setPaused
  ],
  rendererToMain: [
    IPC_CHANNELS.chatStream.event,
    IPC_CHANNELS.chatStream.status,
    IPC_CHANNELS.chatStream.reportReadyState,
    IPC_CHANNELS.live2dPet.setIgnoreMouseEvents,
    IPC_CHANNELS.live2dPet.showContextMenu,
    IPC_CHANNELS.live2dPet.openChat,
    IPC_CHANNELS.live2dPet.dragStart,
    IPC_CHANNELS.live2dPet.dragMove,
    IPC_CHANNELS.live2dPet.dragEnd,
    IPC_CHANNELS.live2dPet.command,
    IPC_CHANNELS.live2dPet.openMainChat,
    IPC_CHANNELS.screenObservation.reportChatActivity
  ],
  mainToRenderer: [
    IPC_CHANNELS.auth.sessionEnded,
    IPC_CHANNELS.chatStream.event,
    IPC_CHANNELS.mainWindow.closeRequested,
    IPC_CHANNELS.mainWindow.stateChanged,
    IPC_CHANNELS.mainWindow.navigate,
    IPC_CHANNELS.live2dPet.command,
    IPC_CHANNELS.live2dPet.openMainChat,
    IPC_CHANNELS.live2dPet.stateSync
  ]
} as const

export type MainWindowCloseBehavior = 'ask' | 'minimize-to-tray' | 'quit'

export type MainWindowCloseDecision = 'minimize-to-tray' | 'quit' | 'cancel'

export type MainWindowNavigatePayload = {
  path: string
  characterId?: number | null
}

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

export const CHAT_STREAM_STATUSES = ['idle', 'connecting', 'open', 'retrying', 'closed'] as const

export type ChatStreamStatus = (typeof CHAT_STREAM_STATUSES)[number]

export type AuthRefreshTurnResult = {
  status: 'run' | 'already-refreshed' | 'failed'
  generation: number
  leaseId?: number
}

export type AuthRefreshFinishPayload = {
  leaseId: number
  succeeded: boolean
}

export type MainWindowState = {
  maximized: boolean
}

export type Live2DPetWindowResult = {
  visible: boolean
  alwaysOnTop: boolean
  gravityEnabled: boolean
  scaleMultiplier: Live2DPetScaleMultiplier
}

export type Live2DPetPhysicsPhase = 'fall' | 'bounce' | 'wall-bonk' | 'land'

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
  | 'observation_paused'

export type ScreenObservationCaptureSkipReason =
  | 'no_active_window'
  | 'active_window_not_allowed'
  | 'pinned_window_not_selected'
  | 'pinned_window_unavailable'
  | 'capture_settings_changed'
  | 'observation_paused'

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

export type Live2DPetSyncSnapshot = {
  visible: boolean
  alwaysOnTop: boolean
  gravityEnabled: boolean
  scaleMultiplier: Live2DPetScaleMultiplier
  context: Live2DPetCharacterContext
  rendererPreferences: PetRendererPreferences
  screenObservationPaused: boolean
}

export type Live2DPetCommand =
  | ({ type: 'select-character' } & Live2DPetCharacterContext)
  | {
      type: 'character-config-changed'
      characterId: number
      modelId: Live2DModelId
    }
  | {
      type: 'character-deleted'
      characterId: number
    }
  | {
      type: 'set-renderer-preference'
      preferences: PetRendererPreferences
    }
  | {
      type: 'set-gravity-enabled'
      enabled: boolean
    }
  | {
      type: 'system-power-state'
      paused: boolean
    }
  | {
      type: 'physics-event'
      phase: Live2DPetPhysicsPhase
      impactSpeed: number
      vx: number
      vy: number
    }
  | {
      type: 'trigger-manual-proactive'
    }
  | {
      type: 'toggle-quick-reply'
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
  [IPC_CHANNELS.auth.beginRefresh]: {
    args: [seenGeneration: number]
    result: AuthRefreshTurnResult
  }
  [IPC_CHANNELS.auth.finishRefresh]: {
    args: [payload: AuthRefreshFinishPayload]
    result: { generation: number }
  }
  [IPC_CHANNELS.auth.notifySessionEnded]: { args: []; result: void }
  [IPC_CHANNELS.chatStream.getStatus]: { args: []; result: ChatStreamStatus }
  [IPC_CHANNELS.chatStream.getReadyState]: { args: []; result: ChatStreamReadyState }
  [IPC_CHANNELS.mainWindow.completeStartup]: { args: []; result: void }
  [IPC_CHANNELS.mainWindow.minimize]: { args: []; result: MainWindowState }
  [IPC_CHANNELS.mainWindow.toggleMaximize]: { args: []; result: MainWindowState }
  [IPC_CHANNELS.mainWindow.close]: { args: []; result: void }
  [IPC_CHANNELS.mainWindow.getState]: { args: []; result: MainWindowState }
  [IPC_CHANNELS.mainWindow.getCloseBehavior]: { args: []; result: MainWindowCloseBehavior }
  [IPC_CHANNELS.mainWindow.setCloseBehavior]: {
    args: [behavior: MainWindowCloseBehavior]
    result: MainWindowCloseBehavior
  }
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
  [IPC_CHANNELS.live2dPet.setGravityEnabled]: {
    args: [enabled: boolean]
    result: Live2DPetWindowResult
  }
  [IPC_CHANNELS.live2dPet.setScale]: {
    args: [scaleMultiplier: Live2DPetScaleMultiplier]
    result: Live2DPetWindowResult
  }
  [IPC_CHANNELS.live2dPet.setAlwaysOnTop]: {
    args: [alwaysOnTop: boolean]
    result: Live2DPetWindowResult
  }
  [IPC_CHANNELS.live2dPet.resetPosition]: {
    args: []
    result: Live2DPetWindowResult
  }
  [IPC_CHANNELS.live2dPet.getSyncSnapshot]: {
    args: []
    result: Live2DPetSyncSnapshot
  }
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
  [IPC_CHANNELS.screenObservation.getPaused]: {
    args: []
    result: boolean
  }
  [IPC_CHANNELS.screenObservation.setPaused]: {
    args: [paused: boolean]
    result: boolean
  }
}

export type RendererToMainEventContract = {
  [IPC_CHANNELS.chatStream.event]: { args: [event: ChatStreamEventName, rawData: string] }
  [IPC_CHANNELS.chatStream.status]: { args: [status: ChatStreamStatus] }
  [IPC_CHANNELS.chatStream.reportReadyState]: { args: [ready: boolean] }
  [IPC_CHANNELS.live2dPet.setIgnoreMouseEvents]: { args: [ignored: boolean] }
  [IPC_CHANNELS.live2dPet.showContextMenu]: { args: [] }
  [IPC_CHANNELS.live2dPet.openChat]: { args: [] }
  [IPC_CHANNELS.live2dPet.dragStart]: { args: [point: Live2DPetDragPoint] }
  [IPC_CHANNELS.live2dPet.dragMove]: { args: [point: Live2DPetDragPoint] }
  [IPC_CHANNELS.live2dPet.dragEnd]: { args: [] }
  [IPC_CHANNELS.live2dPet.command]: { args: [command: Live2DPetCommand] }
  [IPC_CHANNELS.live2dPet.openMainChat]: { args: [anchor: ProactiveContextAnchor] }
  [IPC_CHANNELS.screenObservation.reportChatActivity]: { args: [timestampMs?: number] }
}

export type MainToRendererEventContract = {
  [IPC_CHANNELS.auth.sessionEnded]: { args: [] }
  [IPC_CHANNELS.chatStream.event]: { args: [event: ChatStreamEventName, rawData: string] }
  [IPC_CHANNELS.mainWindow.closeRequested]: { args: [payload: MainWindowCloseRequest] }
  [IPC_CHANNELS.mainWindow.stateChanged]: { args: [state: MainWindowState] }
  [IPC_CHANNELS.mainWindow.navigate]: { args: [payload: MainWindowNavigatePayload] }
  [IPC_CHANNELS.live2dPet.command]: { args: [command: Live2DPetCommand] }
  [IPC_CHANNELS.live2dPet.openMainChat]: { args: [anchor: ProactiveContextAnchor] }
  [IPC_CHANNELS.live2dPet.stateSync]: { args: [snapshot: Live2DPetSyncSnapshot] }
}

export type EchoMatePreloadApi = {
  platform: string
  auth: {
    beginRefresh: (seenGeneration: number) => Promise<AuthRefreshTurnResult>
    finishRefresh: (payload: AuthRefreshFinishPayload) => Promise<{ generation: number }>
    notifySessionEnded: () => Promise<void>
    onSessionEnded: (listener: () => void) => () => void
  }
  chatStream: {
    forward: (event: ChatStreamEventName, rawData: string) => void
    reportStatus: (status: ChatStreamStatus) => void
    getStatus: () => Promise<ChatStreamStatus>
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
    getCloseBehavior: () => Promise<MainWindowCloseBehavior>
    setCloseBehavior: (behavior: MainWindowCloseBehavior) => Promise<MainWindowCloseBehavior>
    ackCloseRequest: (requestId: number) => Promise<IpcAcceptedResult>
    resolveCloseRequest: (payload: MainWindowCloseResponse) => Promise<IpcAcceptedResult>
    onCloseRequested: (listener: (requestId: number) => void) => () => void
    onStateChanged: (listener: (state: MainWindowState) => void) => () => void
    onNavigate: (listener: (payload: MainWindowNavigatePayload) => void) => () => void
  }
  live2dPet: {
    open: (context: Live2DPetCharacterContext) => Promise<Live2DPetWindowResult>
    toggle: () => Promise<Live2DPetWindowResult>
    setIgnoreMouseEvents: (ignored: boolean) => void
    getSettings: () => Promise<Live2DPetWindowResult>
    setGravityEnabled: (enabled: boolean) => Promise<Live2DPetWindowResult>
    setScale: (scaleMultiplier: Live2DPetScaleMultiplier) => Promise<Live2DPetWindowResult>
    setAlwaysOnTop: (alwaysOnTop: boolean) => Promise<Live2DPetWindowResult>
    resetPosition: () => Promise<Live2DPetWindowResult>
    getSyncSnapshot: () => Promise<Live2DPetSyncSnapshot>
    getContext: () => Promise<Live2DPetCharacterContext>
    getRendererPreferences: () => Promise<PetRendererPreferences>
    setRendererPreferences: (patch: PetRendererPreferencesPatch) => Promise<PetRendererPreferences>
    showContextMenu: () => void
    openChat: () => void
    startDrag: (point: Live2DPetDragPoint) => void
    moveDrag: (point: Live2DPetDragPoint) => void
    endDrag: () => void
    sendCommand: (command: Live2DPetCommand) => void
    onCommand: (listener: (command: Live2DPetCommand) => void) => () => void
    openMainChat: (anchor: ProactiveContextAnchor) => void
    onOpenMainChat: (listener: (anchor: ProactiveContextAnchor) => void) => () => void
    onStateSync: (listener: (snapshot: Live2DPetSyncSnapshot) => void) => () => void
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
    getPaused: () => Promise<boolean>
    setPaused: (paused: boolean) => Promise<boolean>
  }
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

export function isChatStreamEventName(value: unknown): value is ChatStreamEventName {
  return CHAT_STREAM_EVENT_NAMES.some((event) => event === value)
}

export function isChatStreamStatus(value: unknown): value is ChatStreamStatus {
  return CHAT_STREAM_STATUSES.some((status) => status === value)
}

export function isMainWindowCloseBehavior(value: unknown): value is MainWindowCloseBehavior {
  return value === 'ask' || value === 'minimize-to-tray' || value === 'quit'
}

export function isMainWindowCloseDecision(value: unknown): value is MainWindowCloseDecision {
  return value === 'minimize-to-tray' || value === 'quit' || value === 'cancel'
}

export function isMainWindowState(value: unknown): value is MainWindowState {
  return isRecord(value) && typeof value.maximized === 'boolean'
}

export function isMainWindowNavigatePayload(value: unknown): value is MainWindowNavigatePayload {
  return (
    isRecord(value) &&
    typeof value.path === 'string' &&
    value.path.startsWith('/') &&
    (value.characterId === undefined ||
      value.characterId === null ||
      isPositiveInteger(value.characterId))
  )
}

export function isLive2DPetCharacterContext(value: unknown): value is Live2DPetCharacterContext {
  return (
    isRecord(value) &&
    (value.characterId === null || isPositiveInteger(value.characterId)) &&
    isLive2DModelId(value.modelId) &&
    isLive2DEmotion(value.emotion)
  )
}

export function isLive2DPetSyncSnapshot(value: unknown): value is Live2DPetSyncSnapshot {
  return (
    isRecord(value) &&
    typeof value.visible === 'boolean' &&
    typeof value.alwaysOnTop === 'boolean' &&
    typeof value.gravityEnabled === 'boolean' &&
    isLive2DPetScaleMultiplier(value.scaleMultiplier) &&
    isLive2DPetCharacterContext(value.context) &&
    isPetRendererPreferences(value.rendererPreferences) &&
    typeof value.screenObservationPaused === 'boolean'
  )
}

export function isLive2DPetPhysicsPhase(value: unknown): value is Live2DPetPhysicsPhase {
  return value === 'fall' || value === 'bounce' || value === 'wall-bonk' || value === 'land'
}

export function isLive2DPetCommand(value: unknown): value is Live2DPetCommand {
  if (!isRecord(value)) return false
  if (value.type === 'select-character') return isLive2DPetCharacterContext(value)
  if (value.type === 'set-renderer-preference') {
    return isPetRendererPreferences(value.preferences)
  }
  if (value.type === 'set-gravity-enabled') {
    return typeof value.enabled === 'boolean'
  }
  if (value.type === 'system-power-state') {
    return typeof value.paused === 'boolean'
  }
  if (value.type === 'physics-event') {
    return (
      isLive2DPetPhysicsPhase(value.phase) &&
      typeof value.impactSpeed === 'number' &&
      Number.isFinite(value.impactSpeed) &&
      typeof value.vx === 'number' &&
      Number.isFinite(value.vx) &&
      typeof value.vy === 'number' &&
      Number.isFinite(value.vy)
    )
  }
  if (value.type === 'trigger-manual-proactive' || value.type === 'toggle-quick-reply') {
    return true
  }
  if (value.type === 'character-deleted') {
    return isPositiveInteger(value.characterId)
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
