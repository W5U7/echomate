import { isRecord } from './guards'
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
import { normalizeServerApiOrigin } from './serverOriginContract'

export const IPC_CHANNELS = {
  auth: {
    getGeneration: 'auth:get-generation',
    beginRefresh: 'auth:begin-refresh',
    finishRefresh: 'auth:finish-refresh',
    notifySessionEnded: 'auth:notify-session-ended',
    sessionEnded: 'auth:session-ended'
  },
  serverConfig: {
    getOrigin: 'server-config:get-origin',
    setOrigin: 'server-config:set-origin',
    resetOrigin: 'server-config:reset-origin',
    testConnection: 'server-config:test-connection',
    originChanged: 'server-config:origin-changed'
  },
  chatStream: {
    event: 'chat-stream:event',
    status: 'chat-stream:status',
    getStatus: 'chat-stream:get-status'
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
    setGravityEnabled: 'live2d-pet:set-gravity-enabled',
    setWindowPerchEnabled: 'live2d-pet:set-window-perch-enabled',
    setWorkRhythmEnabled: 'live2d-pet:set-work-rhythm-enabled',
    setScale: 'live2d-pet:set-scale',
    setAlwaysOnTop: 'live2d-pet:set-always-on-top',
    resetPosition: 'live2d-pet:reset-position',
    getSyncSnapshot: 'live2d-pet:get-sync-snapshot',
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
    captureAndDiff: 'screen-observation:capture-and-diff',
    commitAnchor: 'screen-observation:commit-anchor',
    listCaptureWindows: 'screen-observation:list-capture-windows',
    getCaptureSettings: 'screen-observation:get-capture-settings',
    setCaptureSettings: 'screen-observation:set-capture-settings',
    clearSessionGrants: 'screen-observation:clear-session-grants',
    reportChatActivity: 'screen-observation:report-chat-activity',
    setPaused: 'screen-observation:set-paused'
  }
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
  expired?: boolean
}

export type AuthRefreshFinishPayload = {
  leaseId: number
  succeeded: boolean
  expired?: boolean
}

export type ServerConnectionTestResult = {
  ok: boolean
  origin: string
  status: number | null
  message: string
}

export type MainWindowState = {
  maximized: boolean
}

export type Live2DPetWindowResult = {
  visible: boolean
  alwaysOnTop: boolean
  gravityEnabled: boolean
  windowPerchEnabled: boolean
  workRhythmEnabled: boolean
  scaleMultiplier: Live2DPetScaleMultiplier
}

export type Live2DPetPhysicsPhase = 'fall' | 'bounce' | 'wall-bonk' | 'land'

export type DesktopWorkRhythmState = 'active' | 'focused' | 'idle'

export type DesktopPerchSurfaceKind =
  | 'none'
  | 'window-top'
  | 'window-side-left'
  | 'window-side-right'

export type Live2DPetViewportInsets = {
  left: number
  right: number
  top: number
  bottom: number
}

export type Live2DPetDragPoint = {
  screenX: number
  screenY: number
}

export type ScreenObservationCaptureMode = 'follow_foreground' | 'pinned_window'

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

export type CaptureWindowInfo = {
  id: string
  title: string
  appName?: string
  thumbnail?: string
}

export type ScreenObservationCaptureSettings = {
  mode: ScreenObservationCaptureMode
  foregroundScope: ScreenObservationForegroundScope
  pinnedSourceId: string | null
  allowlist: string[]
}

export type ScreenObservationCaptureSettingsInput = ScreenObservationCaptureSettings

export type CapturedRawFrame = {
  pixelFormat: 'png' | 'jpeg'
  bytes: Uint8Array
  width: number
  height: number
  capturedAt: string
}

export type LocalDiffMetrics = {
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
      diffMetrics: LocalDiffMetrics
    }

export type Live2DPetCharacterContext = {
  characterId: number | null
  modelId: Live2DModelId
  emotion: Live2DEmotion
}

export type Live2DPetSyncSnapshot = {
  visible: boolean
  alwaysOnTop: boolean
  gravityEnabled: boolean
  windowPerchEnabled: boolean
  workRhythmEnabled: boolean
  scaleMultiplier: Live2DPetScaleMultiplier
  context: Live2DPetCharacterContext
  rendererPreferences: PetRendererPreferences
  screenObservationPaused: boolean
  viewportInsets?: Live2DPetViewportInsets
}

export type Live2DPetRendererCommand =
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

export type Live2DPetMainCommand =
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
      type: 'desktop-rhythm-update'
      enabled: boolean
      state: DesktopWorkRhythmState
      idleSeconds: number
      continuousActiveMinutes: number
      windowSwitchesPerMin: number
      sedentaryReminderDue: boolean
    }
  | {
      type: 'desktop-perch-state'
      perched: boolean
      surface: DesktopPerchSurfaceKind
    }
  | {
      type: 'viewport-insets-update'
      insets: Live2DPetViewportInsets
    }
  | {
      type: 'trigger-manual-proactive'
    }
  | {
      type: 'trigger-manual-observe'
    }
  | {
      type: 'apply-style-to-profile'
      characterId: number
      modelId: Live2DModelId
    }
  | {
      type: 'toggle-quick-reply'
    }

export type Live2DPetCommand = Live2DPetRendererCommand | Live2DPetMainCommand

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
  [IPC_CHANNELS.auth.getGeneration]: {
    args: []
    result: number
  }
  [IPC_CHANNELS.auth.beginRefresh]: {
    args: [seenGeneration: number]
    result: AuthRefreshTurnResult
  }
  [IPC_CHANNELS.auth.finishRefresh]: {
    args: [payload: AuthRefreshFinishPayload]
    result: { generation: number }
  }
  [IPC_CHANNELS.auth.notifySessionEnded]: { args: []; result: void }
  [IPC_CHANNELS.serverConfig.getOrigin]: { args: []; result: string }
  [IPC_CHANNELS.serverConfig.setOrigin]: { args: [origin: string]; result: string }
  [IPC_CHANNELS.serverConfig.resetOrigin]: { args: []; result: string }
  [IPC_CHANNELS.serverConfig.testConnection]: {
    args: [origin: string]
    result: ServerConnectionTestResult
  }
  [IPC_CHANNELS.chatStream.getStatus]: { args: []; result: ChatStreamStatus }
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
  [IPC_CHANNELS.live2dPet.setGravityEnabled]: {
    args: [enabled: boolean]
    result: Live2DPetWindowResult
  }
  [IPC_CHANNELS.live2dPet.setWindowPerchEnabled]: {
    args: [enabled: boolean]
    result: Live2DPetWindowResult
  }
  [IPC_CHANNELS.live2dPet.setWorkRhythmEnabled]: {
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
  [IPC_CHANNELS.live2dPet.setRendererPreferences]: {
    args: [patch: PetRendererPreferencesPatch]
    result: PetRendererPreferences
  }
  [IPC_CHANNELS.screenObservation.captureAndDiff]: {
    args: [options?: CaptureAndDiffOptions]
    result: CaptureAndDiffResult
  }
  [IPC_CHANNELS.screenObservation.commitAnchor]: {
    args: [captureSessionId: string]
    result: void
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
  [IPC_CHANNELS.screenObservation.setPaused]: {
    args: [paused: boolean]
    result: boolean
  }
}

export type RendererToMainEventContract = {
  [IPC_CHANNELS.chatStream.event]: { args: [event: ChatStreamEventName, rawData: string] }
  [IPC_CHANNELS.chatStream.status]: { args: [status: ChatStreamStatus] }
  [IPC_CHANNELS.live2dPet.setIgnoreMouseEvents]: { args: [ignored: boolean] }
  [IPC_CHANNELS.live2dPet.showContextMenu]: { args: [] }
  [IPC_CHANNELS.live2dPet.openChat]: { args: [] }
  [IPC_CHANNELS.live2dPet.dragStart]: { args: [point: Live2DPetDragPoint] }
  [IPC_CHANNELS.live2dPet.dragMove]: { args: [point: Live2DPetDragPoint] }
  [IPC_CHANNELS.live2dPet.dragEnd]: { args: [] }
  [IPC_CHANNELS.live2dPet.command]: { args: [command: Live2DPetRendererCommand] }
  [IPC_CHANNELS.live2dPet.openMainChat]: { args: [anchor: ProactiveContextAnchor] }
  [IPC_CHANNELS.screenObservation.reportChatActivity]: { args: [timestampMs?: number] }
}

export type MainToRendererEventContract = {
  [IPC_CHANNELS.auth.sessionEnded]: { args: [] }
  [IPC_CHANNELS.serverConfig.originChanged]: { args: [origin: string] }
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
    getGeneration: () => Promise<number>
    beginRefresh: (seenGeneration: number) => Promise<AuthRefreshTurnResult>
    finishRefresh: (payload: AuthRefreshFinishPayload) => Promise<{ generation: number }>
    notifySessionEnded: () => Promise<void>
    onSessionEnded: (listener: () => void) => () => void
  }
  serverConfig: {
    getOrigin: () => Promise<string>
    setOrigin: (origin: string) => Promise<string>
    resetOrigin: () => Promise<string>
    testConnection: (origin: string) => Promise<ServerConnectionTestResult>
    onOriginChanged: (listener: (origin: string) => void) => () => void
  }
  chatStream: {
    forward: (event: ChatStreamEventName, rawData: string) => void
    reportStatus: (status: ChatStreamStatus) => void
    getStatus: () => Promise<ChatStreamStatus>
    onEvent: (listener: (event: ChatStreamEventName, rawData: string) => void) => () => void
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
    setGravityEnabled: (enabled: boolean) => Promise<Live2DPetWindowResult>
    setWindowPerchEnabled: (enabled: boolean) => Promise<Live2DPetWindowResult>
    setWorkRhythmEnabled: (enabled: boolean) => Promise<Live2DPetWindowResult>
    setScale: (scaleMultiplier: Live2DPetScaleMultiplier) => Promise<Live2DPetWindowResult>
    setAlwaysOnTop: (alwaysOnTop: boolean) => Promise<Live2DPetWindowResult>
    resetPosition: () => Promise<Live2DPetWindowResult>
    getSyncSnapshot: () => Promise<Live2DPetSyncSnapshot>
    setRendererPreferences: (patch: PetRendererPreferencesPatch) => Promise<PetRendererPreferences>
    showContextMenu: () => void
    openChat: () => void
    startDrag: (point: Live2DPetDragPoint) => void
    moveDrag: (point: Live2DPetDragPoint) => void
    endDrag: () => void
    sendCommand: (command: Live2DPetRendererCommand) => void
    onCommand: (listener: (command: Live2DPetCommand) => void) => () => void
    openMainChat: (anchor: ProactiveContextAnchor) => void
    onOpenMainChat: (listener: (anchor: ProactiveContextAnchor) => void) => () => void
    onStateSync: (listener: (snapshot: Live2DPetSyncSnapshot) => void) => () => void
  }
  screenObservation: {
    captureAndDiff: (options?: CaptureAndDiffOptions) => Promise<CaptureAndDiffResult>
    commitCapturedAnchor: (captureSessionId: string) => Promise<void>
    listCaptureWindows: () => Promise<CaptureWindowInfo[]>
    getCaptureSettings: () => Promise<ScreenObservationCaptureSettings>
    setCaptureSettings: (settings: ScreenObservationCaptureSettingsInput) => Promise<void>
    clearSessionGrants: () => Promise<void>
    reportChatActivity: (timestampMs?: number) => void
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

export function isLive2DPetViewportInsets(value: unknown): value is Live2DPetViewportInsets {
  return (
    isRecord(value) &&
    typeof value.left === 'number' &&
    Number.isFinite(value.left) &&
    value.left >= 0 &&
    typeof value.right === 'number' &&
    Number.isFinite(value.right) &&
    value.right >= 0 &&
    typeof value.top === 'number' &&
    Number.isFinite(value.top) &&
    value.top >= 0 &&
    typeof value.bottom === 'number' &&
    Number.isFinite(value.bottom) &&
    value.bottom >= 0
  )
}

export function isLive2DPetSyncSnapshot(value: unknown): value is Live2DPetSyncSnapshot {
  return (
    isRecord(value) &&
    typeof value.visible === 'boolean' &&
    typeof value.alwaysOnTop === 'boolean' &&
    typeof value.gravityEnabled === 'boolean' &&
    typeof value.windowPerchEnabled === 'boolean' &&
    typeof value.workRhythmEnabled === 'boolean' &&
    isLive2DPetScaleMultiplier(value.scaleMultiplier) &&
    isLive2DPetCharacterContext(value.context) &&
    isPetRendererPreferences(value.rendererPreferences) &&
    typeof value.screenObservationPaused === 'boolean' &&
    (value.viewportInsets === undefined || isLive2DPetViewportInsets(value.viewportInsets))
  )
}

export function isLive2DPetDragPoint(value: unknown): value is Live2DPetDragPoint {
  return (
    isRecord(value) &&
    typeof value.screenX === 'number' &&
    Number.isFinite(value.screenX) &&
    typeof value.screenY === 'number' &&
    Number.isFinite(value.screenY)
  )
}

export function isCaptureAndDiffOptions(value: unknown): value is CaptureAndDiffOptions {
  if (!isRecord(value)) return false
  const allowedKeys = new Set(['lastChatActivityAtMs'])
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false
  return (
    value.lastChatActivityAtMs === undefined ||
    value.lastChatActivityAtMs === null ||
    (typeof value.lastChatActivityAtMs === 'number' && Number.isFinite(value.lastChatActivityAtMs))
  )
}

export function isScreenObservationCaptureSettingsInput(
  value: unknown
): value is ScreenObservationCaptureSettingsInput {
  if (!isRecord(value)) return false
  const allowedKeys = new Set(['mode', 'foregroundScope', 'pinnedSourceId', 'allowlist'])
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false
  return (
    (value.mode === 'follow_foreground' || value.mode === 'pinned_window') &&
    (value.foregroundScope === 'all' || value.foregroundScope === 'allowlist') &&
    (value.pinnedSourceId === null ||
      (typeof value.pinnedSourceId === 'string' && value.pinnedSourceId.trim().length > 0)) &&
    Array.isArray(value.allowlist) &&
    value.allowlist.every((item) => typeof item === 'string' && item.trim().length > 0)
  )
}

export function isLive2DPetPhysicsPhase(value: unknown): value is Live2DPetPhysicsPhase {
  return value === 'fall' || value === 'bounce' || value === 'wall-bonk' || value === 'land'
}

export function isDesktopWorkRhythmState(value: unknown): value is DesktopWorkRhythmState {
  return value === 'active' || value === 'focused' || value === 'idle'
}

export function isDesktopPerchSurfaceKind(value: unknown): value is DesktopPerchSurfaceKind {
  return (
    value === 'none' ||
    value === 'window-top' ||
    value === 'window-side-left' ||
    value === 'window-side-right'
  )
}

export function isLive2DPetRendererCommand(value: unknown): value is Live2DPetRendererCommand {
  if (!isRecord(value)) return false
  if (value.type === 'select-character') return isLive2DPetCharacterContext(value)
  if (value.type === 'character-deleted') {
    return isPositiveInteger(value.characterId)
  }
  return (
    value.type === 'character-config-changed' &&
    isPositiveInteger(value.characterId) &&
    isLive2DModelId(value.modelId)
  )
}

export function isLive2DPetCommand(value: unknown): value is Live2DPetCommand {
  if (isLive2DPetRendererCommand(value)) return true
  if (!isRecord(value)) return false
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
  if (value.type === 'desktop-rhythm-update') {
    return (
      typeof value.enabled === 'boolean' &&
      isDesktopWorkRhythmState(value.state) &&
      typeof value.idleSeconds === 'number' &&
      Number.isFinite(value.idleSeconds) &&
      value.idleSeconds >= 0 &&
      typeof value.continuousActiveMinutes === 'number' &&
      Number.isFinite(value.continuousActiveMinutes) &&
      value.continuousActiveMinutes >= 0 &&
      typeof value.windowSwitchesPerMin === 'number' &&
      Number.isFinite(value.windowSwitchesPerMin) &&
      value.windowSwitchesPerMin >= 0 &&
      typeof value.sedentaryReminderDue === 'boolean'
    )
  }
  if (value.type === 'desktop-perch-state') {
    return typeof value.perched === 'boolean' && isDesktopPerchSurfaceKind(value.surface)
  }
  if (value.type === 'viewport-insets-update') {
    return isLive2DPetViewportInsets(value.insets)
  }
  if (value.type === 'apply-style-to-profile') {
    return isPositiveInteger(value.characterId) && isLive2DModelId(value.modelId)
  }
  return (
    value.type === 'trigger-manual-proactive' ||
    value.type === 'trigger-manual-observe' ||
    value.type === 'toggle-quick-reply'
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
    value.bubbleText.trim().length > 0 &&
    (value.topicTag === undefined ||
      value.topicTag === null ||
      typeof value.topicTag === 'string') &&
    (value.appCategory === undefined ||
      value.appCategory === null ||
      typeof value.appCategory === 'string')
  )
}

export function isValidServerApiOrigin(value: unknown): value is string {
  return normalizeServerApiOrigin(value) !== null
}
