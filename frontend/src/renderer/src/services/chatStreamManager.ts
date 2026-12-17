import { openGlobalChatEventsSSE } from '@renderer/services/chatEventSource'
import { ApiAuthenticationExpiredError } from '@renderer/types/common'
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
import { isLive2DEmotion } from '@shared/live2dModelContract'

export type ChatStreamConnectionState = ChatStreamStatus
export type ChatStreamAuthRecoveryResult = 'recovered' | 'expired' | 'transient'
export type ChatStreamAuthRecoveryHandler = () => Promise<ChatStreamAuthRecoveryResult>

type EventHandler = (event: ChatStreamEvent) => void
type StateChangeHandler = (state: ChatStreamConnectionState) => void
type OpenWaiter = {
  resolve: () => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export interface ChatStreamEventSourceLike {
  readonly readyState: number
  onopen: ((ev: Event) => unknown) | null
  onerror: ((ev: Event) => unknown) | null
  addEventListener: (type: string, listener: (ev: Event) => void) => void
  close: () => void
}

export interface ChatStreamManagerOptions {
  openSource?: (lastEventId?: string | null) => ChatStreamEventSourceLike
  openEventSource?: (lastEventId?: string | null) => ChatStreamEventSourceLike
  reconnectDelaysMs?: readonly number[]
  ensureConnectTimeoutMs?: number
  authRecoveryHandler?: ChatStreamAuthRecoveryHandler | null
  refreshAuth?: () => Promise<void>
  onAuthExpired?: () => Promise<void> | void
}

const DEFAULT_RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 30000] as const
const DEFAULT_ENSURE_CONNECT_TIMEOUT_MS = 8000
const MAX_SEEN_EVENT_IDS = 500
const EVENT_SOURCE_OPEN = 1

export class ChatStreamManager {
  private source: ChatStreamEventSourceLike | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempts = 0
  private manualClose = false
  private recoveringAuth = false
  private state: ChatStreamConnectionState = 'idle'
  private listeners = new Set<EventHandler>()
  private stateListeners = new Set<StateChangeHandler>()
  private openWaiters = new Set<OpenWaiter>()
  private seenEventIds = new Set<string>()
  private lastEventId: string | null = null
  private readonly openEventSource: (lastEventId?: string | null) => ChatStreamEventSourceLike
  private readonly reconnectDelaysMs: readonly number[]
  private readonly ensureConnectTimeoutMs: number
  private authRecoveryHandler: ChatStreamAuthRecoveryHandler | null

  constructor(options: ChatStreamManagerOptions = {}) {
    this.openEventSource = options.openEventSource ?? options.openSource ?? openGlobalChatEventsSSE
    this.reconnectDelaysMs = options.reconnectDelaysMs ?? DEFAULT_RECONNECT_DELAYS_MS
    this.ensureConnectTimeoutMs =
      options.ensureConnectTimeoutMs ?? DEFAULT_ENSURE_CONNECT_TIMEOUT_MS
    if (options.authRecoveryHandler !== undefined) {
      this.authRecoveryHandler = options.authRecoveryHandler
    } else if (options.refreshAuth) {
      const refreshAuth = options.refreshAuth
      const onAuthExpired = options.onAuthExpired
      this.authRecoveryHandler = async () => {
        try {
          await refreshAuth()
          return 'recovered'
        } catch (error) {
          if (error instanceof ApiAuthenticationExpiredError) {
            await onAuthExpired?.()
            return 'expired'
          }
          return 'transient'
        }
      }
    } else {
      this.authRecoveryHandler = null
    }
  }

  setAuthRecoveryHandler(handler: ChatStreamAuthRecoveryHandler | null): void {
    this.authRecoveryHandler = handler
  }

  connect(): void {
    if (this.source || this.state === 'connecting' || this.recoveringAuth) return
    this.manualClose = false
    this.clearReconnectTimer()
    this.openSource()
  }

  disconnect(): void {
    this.manualClose = true
    this.recoveringAuth = false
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
    this.rejectOpenWaiters(new Error('实时消息通道已断开'))
  }

  async ensureConnected(timeoutMs = this.ensureConnectTimeoutMs): Promise<void> {
    if (this.source?.readyState === EVENT_SOURCE_OPEN && this.state === 'open') return

    this.connect()

    return new Promise((resolve, reject) => {
      const waiter: OpenWaiter = {
        resolve: () => {
          clearTimeout(waiter.timer)
          resolve()
        },
        reject: (error) => {
          clearTimeout(waiter.timer)
          reject(error)
        },
        timer: setTimeout(() => {
          this.openWaiters.delete(waiter)
          reject(new Error('实时消息通道连接超时，请稍后重试'))
        }, timeoutMs)
      }
      this.openWaiters.add(waiter)
    })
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

  subscribeState(handler: StateChangeHandler): () => void {
    const unsubscribe = this.onStateChange(handler)
    handler(this.state)
    return unsubscribe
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
      this.resolveOpenWaiters()
    }

    source.onerror = () => {
      if (this.source !== source || this.manualClose) return
      this.setState('retrying')
      this.rejectOpenWaiters(new Error('实时消息通道连接中断，正在尝试重连'))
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
    this.recoveringAuth = true
    try {
      const outcome = await this.authRecoveryHandler?.()
      if (this.manualClose) return

      if (outcome === 'expired') {
        this.setState('closed')
        this.rejectOpenWaiters(new Error('登录状态已过期，请重新登录'))
        return
      }

      if (outcome === 'recovered') {
        this.reconnectAttempts = 0
        if (!this.source) {
          this.openSource()
        }
        return
      }
    } catch (error) {
      console.warn('[ChatStream] auth recovery failed', error)
    } finally {
      this.recoveringAuth = false
    }

    if (!this.manualClose && !this.source) {
      this.scheduleReconnect()
    }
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

  private resolveOpenWaiters(): void {
    const waiters = [...this.openWaiters]
    this.openWaiters.clear()
    for (const waiter of waiters) {
      waiter.resolve()
    }
  }

  private rejectOpenWaiters(error: Error): void {
    const waiters = [...this.openWaiters]
    this.openWaiters.clear()
    for (const waiter of waiters) {
      waiter.reject(error)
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

  if (!isPlainObject(data)) {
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
  if (!isPlainObject(data)) return false
  return (
    isNonEmptyString(data.event_id) && isNonEmptyString(data.ts) && isNonEmptyString(data.message)
  )
}

function isHeartbeatData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'heartbeat' }>['data'] {
  if (!isPlainObject(data)) return false
  return isNonEmptyString(data.event_id) && isNonEmptyString(data.ts)
}

function isProcessingData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'processing' }>['data'] {
  if (!isPlainObject(data)) return false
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
  if (!isPlainObject(data)) return false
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
  if (!isPlainObject(data)) return false
  return (
    isNonEmptyString(data.event_id) &&
    isNonEmptyString(data.ts) &&
    isFiniteNumber(data.character_id) &&
    isFiniteNumber(data.conversation_id) &&
    isFiniteNumber(data.merge_history_id) &&
    isStringOrMissing(data.request_id) &&
    isStringArrayOrMissing(data.request_ids) &&
    isNumberArray(data.assistant_message_ids) &&
    Array.isArray(data.assistant_messages) &&
    hasValidDeliveryMetadata(data)
  )
}

function isPetReactionData(
  data: unknown
): data is Extract<ChatStreamEvent, { event: 'pet_reaction' }>['data'] {
  if (!isPlainObject(data)) return false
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
  if (!isPlainObject(data)) return false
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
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

function isNullableReplyEmotionOrMissing(value: unknown): boolean {
  return value === undefined || value === null || isLive2DEmotion(value)
}

function isChatEventSourceOrMissing(value: unknown): value is ChatEventSource | undefined {
  return (
    value === undefined ||
    value === 'user_message' ||
    value === 'proactive_idle' ||
    value === 'screen_observation' ||
    value === 'proactive_screen_observation' ||
    value === 'system_nudge'
  )
}

function isChatDisplayTargetOrMissing(value: unknown): value is ChatDisplayTarget | undefined {
  return value === undefined || value === 'chat' || value === 'live2d'
}

function isChatTriggerTypeOrMissing(value: unknown): value is ChatTriggerType | undefined {
  return (
    value === undefined ||
    value === 'manual' ||
    value === 'idle' ||
    value === 'screen' ||
    value === 'schedule'
  )
}

export const chatStreamManager = new ChatStreamManager()
