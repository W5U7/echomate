import { isDesktopApiProtocolActive, resolveApiUrl } from '@renderer/config/runtime'
import type {
  ChatDisplayTarget,
  ChatEventSource,
  ChatTriggerType
} from '@renderer/types/chatDeliveryContract'
import {
  CHAT_STREAM_EVENT_NAMES,
  type ChatErrorEventData,
  type ChatStreamEvent,
  type ChatStreamEventName
} from '@renderer/types/chatStreamContract'
import type { ChatStreamStatus } from '@shared/electronIpcContract'
import { isRecord } from '@shared/guards'
import { isLive2DEmotion } from '@shared/live2dModelContract'

export type ChatStreamConnectionState = ChatStreamStatus
export type ChatStreamAuthRecoveryResult = 'recovered' | 'expired' | 'transient'
export type ChatStreamAuthRecoveryHandler = () => Promise<ChatStreamAuthRecoveryResult>

type EventHandler = (event: ChatStreamEvent) => void
type StateChangeHandler = (state: ChatStreamConnectionState) => void

export interface ChatStreamEventSourceLike {
  readonly readyState: number
  onopen: ((ev: Event) => unknown) | null
  onerror: ((ev: Event) => unknown) | null
  addEventListener: (type: string, listener: (ev: Event) => void) => void
  close: () => void
}

export function openGlobalChatEventsSSE(lastEventId?: string | null): ChatStreamEventSourceLike {
  const url = new URL(resolveApiUrl('/aichat/events/stream'))
  if (lastEventId) url.searchParams.set('last_event_id', lastEventId)
  return new EventSource(url.toString(), {
    withCredentials: !isDesktopApiProtocolActive()
  })
}

export interface ChatStreamManagerOptions {
  openEventSource?: (lastEventId?: string | null) => ChatStreamEventSourceLike
  reconnectDelaysMs?: readonly number[]
  authRecoveryHandler?: ChatStreamAuthRecoveryHandler | null
}

const DEFAULT_RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 30000] as const
const MAX_SEEN_EVENT_IDS = 500

export class ChatStreamManager {
  private source: ChatStreamEventSourceLike | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempts = 0
  private manualClose = false
  private recoveringAuth = false
  private recoveryEpoch = 0
  private pendingConnectAfterRecovery = false
  private state: ChatStreamConnectionState = 'idle'
  private listeners = new Set<EventHandler>()
  private stateListeners = new Set<StateChangeHandler>()
  private seenEventIds = new Set<string>()
  private lastEventId: string | null = null
  private readonly openEventSource: (lastEventId?: string | null) => ChatStreamEventSourceLike
  private readonly reconnectDelaysMs: readonly number[]
  private authRecoveryHandler: ChatStreamAuthRecoveryHandler | null

  constructor(options: ChatStreamManagerOptions = {}) {
    this.openEventSource = options.openEventSource ?? openGlobalChatEventsSSE
    this.reconnectDelaysMs = options.reconnectDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS
    this.authRecoveryHandler = options.authRecoveryHandler ?? null
  }

  setAuthRecoveryHandler(handler: ChatStreamAuthRecoveryHandler | null): void {
    this.authRecoveryHandler = handler
  }

  connect(): void {
    this.manualClose = false
    if (this.source || this.state === 'connecting') return
    if (this.recoveringAuth) {
      this.pendingConnectAfterRecovery = true
      return
    }
    this.clearReconnectTimer()
    this.openSource()
  }

  disconnect(): void {
    this.manualClose = true
    this.recoveryEpoch += 1
    this.recoveringAuth = false
    this.pendingConnectAfterRecovery = false
    this.reconnectAttempts = 0
    this.clearReconnectTimer()
    if (this.source) {
      const current = this.source
      this.source = null
      current.close()
    }
    this.lastEventId = null
    this.seenEventIds.clear()
    this.setState('closed')
  }

  subscribe(handler: EventHandler): () => void {
    this.listeners.add(handler)
    this.connect()
    return () => {
      this.listeners.delete(handler)
    }
  }

  onStateChange(handler: StateChangeHandler): () => void {
    this.stateListeners.add(handler)
    return () => {
      this.stateListeners.delete(handler)
    }
  }

  getState(): ChatStreamConnectionState {
    return this.state
  }

  private setState(nextState: ChatStreamConnectionState): void {
    if (this.state === nextState) return
    this.state = nextState
    for (const listener of this.stateListeners) {
      try {
        listener(nextState)
      } catch (error) {
        console.error('[ChatStream] state listener failed', error)
      }
    }
  }

  private openSource(): void {
    this.setState(this.reconnectAttempts > 0 ? 'retrying' : 'connecting')

    const source = this.openEventSource(this.lastEventId)
    this.source = source

    source.onopen = () => {
      if (this.source !== source) return
      this.reconnectAttempts = 0
      this.setState('open')
    }

    source.onerror = () => {
      if (this.source !== source || this.manualClose) return
      this.setState('retrying')
      this.handleConnectionError(source)
    }

    for (const eventName of CHAT_STREAM_EVENT_NAMES) {
      source.addEventListener(eventName, (evt) => {
        if (this.source !== source) return
        if (!isMessageEventWithStringData(evt)) return
        if (evt.lastEventId) {
          this.lastEventId = evt.lastEventId
        }
        this.dispatchEvent(eventName, evt.data)
      })
    }
  }

  private handleConnectionError(failedSource: ChatStreamEventSourceLike): void {
    if (this.source === failedSource) {
      this.source = null
      failedSource.close()
    }
    this.clearReconnectTimer()

    if (this.manualClose) return
    this.scheduleReconnect()
  }

  private async recoverAndReconnect(): Promise<void> {
    if (this.recoveringAuth) return
    const epoch = ++this.recoveryEpoch
    this.recoveringAuth = true
    let action: 'none' | 'open' | 'schedule' | 'close' = 'schedule'
    try {
      const outcome = await this.authRecoveryHandler?.()
      if (epoch !== this.recoveryEpoch || this.manualClose) {
        action = 'none'
      } else if (outcome === 'expired') {
        this.pendingConnectAfterRecovery = false
        action = 'close'
      } else if (outcome === 'recovered') {
        this.pendingConnectAfterRecovery = false
        action = 'open'
      }
    } catch (error) {
      if (epoch !== this.recoveryEpoch) {
        action = 'none'
      } else {
        console.warn('[ChatStream] auth recovery failed', error)
      }
    } finally {
      if (epoch === this.recoveryEpoch) {
        this.recoveringAuth = false
      }
    }

    if (epoch !== this.recoveryEpoch || this.manualClose || action === 'none') return
    if (action === 'close') {
      this.setState('closed')
      return
    }
    if (this.source) return
    if (action === 'open' || this.pendingConnectAfterRecovery) {
      this.pendingConnectAfterRecovery = false
      this.openSource()
      return
    }
    this.scheduleReconnect()
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.source) return
    this.clearReconnectTimer()

    const delayIndex = Math.min(this.reconnectAttempts, this.reconnectDelaysMs.length - 1)
    const delay = this.reconnectDelaysMs[delayIndex] ?? 1000
    this.reconnectAttempts += 1
    this.setState('retrying')
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.manualClose || this.source || this.recoveringAuth) return
      if (this.authRecoveryHandler) {
        void this.recoverAndReconnect()
        return
      }
      this.openSource()
    }, delay)
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private recordEventId(eventId: string): boolean {
    if (this.seenEventIds.has(eventId)) return false
    this.seenEventIds.add(eventId)
    if (this.seenEventIds.size > MAX_SEEN_EVENT_IDS) {
      const oldest = this.seenEventIds.values().next().value
      if (typeof oldest === 'string') {
        this.seenEventIds.delete(oldest)
      }
    }
    return true
  }

  private dispatchEvent(event: ChatStreamEventName, rawData: string): void {
    const payload = parseChatStreamEvent(event, rawData)
    if (
      payload.event !== 'heartbeat' &&
      payload.event !== 'connected' &&
      !this.recordEventId(payload.data.event_id)
    ) {
      return
    }

    for (const listener of this.listeners) {
      try {
        listener(payload)
      } catch (error) {
        console.error('[ChatStream] event listener failed', error)
      }
    }
  }
}

function isMessageEventWithStringData(
  evt: Event
): evt is MessageEvent & { data: string; lastEventId?: string } {
  return typeof (evt as { data?: unknown }).data === 'string'
}

export function parseChatStreamEvent(event: ChatStreamEventName, rawData: string): ChatStreamEvent {
  let data: unknown
  try {
    data = JSON.parse(rawData)
  } catch {
    return buildClientErrorEvent(
      event,
      'CLIENT_INVALID_SSE_JSON',
      'SSE event payload is invalid JSON'
    )
  }

  if (!isRecord(data)) {
    return buildClientErrorEvent(
      event,
      'CLIENT_INVALID_SSE_PAYLOAD',
      'SSE event payload must be an object'
    )
  }

  if (event === 'connected' && isConnectedData(data)) return { event, data }
  if (event === 'heartbeat' && isHeartbeatData(data)) return { event, data }
  if (event === 'processing' && isProcessingData(data)) return { event, data }
  if (event === 'reply_chunk' && isReplyChunkData(data)) return { event, data }
  if (event === 'reply_done' && isReplyDoneData(data)) return { event, data }
  if (event === 'pet_reaction' && isPetReactionData(data)) return { event, data }
  if (event === 'error' && isErrorData(data)) return { event, data }
  return buildClientErrorEvent(
    event,
    'CLIENT_INVALID_SSE_PAYLOAD',
    'SSE event payload shape is invalid'
  )
}

function buildClientErrorEvent(
  rawEvent: string,
  code: string,
  message: string
): { event: 'error'; data: ChatErrorEventData } {
  return {
    event: 'error',
    data: {
      event_id: `evt_client_${Date.now()}`,
      ts: new Date().toISOString(),
      message,
      code,
      raw_event: rawEvent
    }
  }
}

function isConnectedData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'connected' }>['data'] {
  if (!isRecord(data)) return false
  return (
    isNonEmptyString(data.event_id) && isNonEmptyString(data.ts) && isNonEmptyString(data.message)
  )
}

function isHeartbeatData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'heartbeat' }>['data'] {
  if (!isRecord(data)) return false
  return isNonEmptyString(data.event_id) && isNonEmptyString(data.ts)
}

function isProcessingData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'processing' }>['data'] {
  if (!isRecord(data)) return false
  return (
    hasBaseReplyFields(data) &&
    isNonEmptyString(data.request_id) &&
    isStringArrayOrMissing(data.request_ids) &&
    isFiniteNumber(data.batch_count) &&
    isNullableStringOrMissing(data.trace_id) &&
    hasValidDeliveryMetadata(data)
  )
}

function isReplyChunkData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'reply_chunk' }>['data'] {
  if (!isRecord(data)) return false
  return (
    hasBaseReplyFields(data) &&
    isNonEmptyString(data.request_id) &&
    isStringArrayOrMissing(data.request_ids) &&
    isFiniteNumber(data.chunk_index) &&
    isFiniteNumber(data.chunk_total) &&
    typeof data.chunk_text === 'string' &&
    isNullableReplyEmotionOrMissing(data.emotion) &&
    hasValidDeliveryMetadata(data)
  )
}

function isReplyDoneData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'reply_done' }>['data'] {
  if (!isRecord(data)) return false
  return (
    isNonEmptyString(data.event_id) &&
    isNonEmptyString(data.ts) &&
    isFiniteNumber(data.character_id) &&
    isFiniteNumber(data.conversation_id) &&
    isFiniteNumber(data.merge_history_id) &&
    isStringOrMissing(data.request_id) &&
    isStringArrayOrMissing(data.request_ids) &&
    isNumberArray(data.assistant_message_ids) &&
    isConversationMessageArray(data.assistant_messages) &&
    hasValidDeliveryMetadata(data)
  )
}

function isPetReactionData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'pet_reaction' }>['data'] {
  if (!isRecord(data)) return false
  return (
    isNonEmptyString(data.event_id) &&
    isNonEmptyString(data.ts) &&
    isFiniteNumber(data.character_id) &&
    isFiniteNumberOrNullOrMissing(data.conversation_id) &&
    isNonEmptyString(data.interaction_id) &&
    isLive2DEmotion(data.emotion) &&
    isNonEmptyString(data.micro_action) &&
    isFiniteNumber(data.duration_ms) &&
    hasValidDeliveryMetadata(data)
  )
}

function isErrorData(data: unknown): data is ChatErrorEventData {
  if (!isRecord(data)) return false
  return (
    isNonEmptyString(data.event_id) &&
    isNonEmptyString(data.ts) &&
    isNonEmptyString(data.message) &&
    isFiniteNumberOrMissing(data.character_id) &&
    isFiniteNumberOrNullOrMissing(data.conversation_id) &&
    isStringOrMissing(data.request_id) &&
    isStringArrayOrMissing(data.request_ids) &&
    isNullableStringOrMissing(data.trace_id) &&
    isStringOrMissing(data.code) &&
    isStringOrMissing(data.raw_event) &&
    hasValidDeliveryMetadata(data)
  )
}

function hasBaseReplyFields(data: Record<string, unknown>): boolean {
  return (
    isNonEmptyString(data.event_id) &&
    isNonEmptyString(data.ts) &&
    isFiniteNumber(data.character_id) &&
    isFiniteNumber(data.conversation_id)
  )
}

function hasValidDeliveryMetadata(data: Record<string, unknown>): boolean {
  return (
    isChatEventSourceOrMissing(data.source) &&
    isChatDisplayTargetOrMissing(data.display_target) &&
    isChatTriggerTypeOrMissing(data.trigger_type) &&
    isNullableStringOrMissing(data.observation_id) &&
    isBooleanOrMissing(data.companion_mode)
  )
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isStringOrMissing(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string'
}

function isNullableStringOrMissing(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === 'string'
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isFiniteNumberOrMissing(value: unknown): value is number | undefined {
  return value === undefined || isFiniteNumber(value)
}

function isFiniteNumberOrNullOrMissing(value: unknown): value is number | null | undefined {
  return value === undefined || value === null || isFiniteNumber(value)
}

function isBooleanOrMissing(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === 'boolean'
}

function isStringArrayOrMissing(value: unknown): value is string[] | undefined {
  return (
    value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string'))
  )
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isFiniteNumber)
}

function isConversationMessage(value: unknown): boolean {
  if (!isRecord(value)) return false
  return (
    isFiniteNumber(value.id) &&
    isFiniteNumber(value.conversation_id) &&
    (value.sender_type === 1 || value.sender_type === 2) &&
    typeof value.content === 'string' &&
    isNullableStringOrMissing(value.emotion) &&
    isFiniteNumberOrNullOrMissing(value.merge_history_id) &&
    typeof value.created_at === 'string'
  )
}

function isConversationMessageArray(value: unknown): boolean {
  return Array.isArray(value) && value.every(isConversationMessage)
}

function isNullableReplyEmotionOrMissing(value: unknown): boolean {
  return value === undefined || value === null || isLive2DEmotion(value)
}

function isChatEventSourceOrMissing(value: unknown): value is ChatEventSource | undefined {
  return (
    value === undefined ||
    value === 'user_message' ||
    value === 'proactive_screen_observation' ||
    value === 'system_nudge'
  )
}

function isChatDisplayTargetOrMissing(value: unknown): value is ChatDisplayTarget | undefined {
  return value === undefined || value === 'chat' || value === 'live2d'
}

function isChatTriggerTypeOrMissing(value: unknown): value is ChatTriggerType | undefined {
  return value === undefined || value === 'manual' || value === 'screen' || value === 'schedule'
}

export const chatStreamManager = new ChatStreamManager()
