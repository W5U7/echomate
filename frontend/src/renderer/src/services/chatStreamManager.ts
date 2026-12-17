import { openGlobalChatEventsSSE } from '@renderer/services/chatEventSource'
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
import { isLive2DEmotion } from '@shared/live2dModelContract'

type ConnectionState = 'idle' | 'connecting' | 'open' | 'retrying' | 'closed'
type EventHandler = (event: ChatStreamEvent) => void
type StateHandler = (state: ConnectionState) => void
type OpenWaiter = {
  resolve: () => void
  reject: (error: Error) => void
}

const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 30000]

export class ChatStreamManager {
  private source: EventSource | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempts = 0
  private manualClose = false
  private state: ConnectionState = 'idle'
  private listeners = new Set<EventHandler>()
  private stateListeners = new Set<StateHandler>()
  private openWaiters = new Set<OpenWaiter>()
  private lastEventId: string | null = null

  connect(): void {
    if (this.source || this.state === 'connecting') return
    this.manualClose = false
    this.clearReconnectTimer()
    this.openSource()
  }

  disconnect(): void {
    this.manualClose = true
    this.clearReconnectTimer()
    if (this.source) {
      this.source.close()
      this.source = null
    }
    this.setState('closed')
    this.lastEventId = null
    this.rejectOpenWaiters(new Error('CHAT_STREAM_CLOSED'))
  }

  async ensureConnected(): Promise<void> {
    if (this.source?.readyState === EventSource.OPEN && this.state === 'open') return

    this.connect()

    return new Promise((resolve, reject) => {
      this.openWaiters.add({ resolve, reject })
    })
  }

  subscribe(handler: EventHandler): () => void {
    this.listeners.add(handler)
    this.connect()
    return () => {
      this.listeners.delete(handler)
    }
  }

  subscribeState(handler: StateHandler): () => void {
    this.stateListeners.add(handler)
    handler(this.state)
    return () => {
      this.stateListeners.delete(handler)
    }
  }

  getState(): ConnectionState {
    return this.state
  }

  private setState(next: ConnectionState): void {
    if (this.state === next) return
    this.state = next
    for (const listener of this.stateListeners) {
      listener(next)
    }
  }

  private openSource(): void {
    this.setState(this.reconnectAttempts > 0 ? 'retrying' : 'connecting')

    const source = openGlobalChatEventsSSE(this.lastEventId)
    this.source = source

    source.onopen = () => {
      this.setState('open')
      this.reconnectAttempts = 0
      this.resolveOpenWaiters()
    }

    source.onerror = () => {
      if (this.manualClose) return
      this.setState('retrying')
      if (source.readyState === EventSource.CLOSED) {
        this.rejectOpenWaiters(new Error('CHAT_STREAM_CONNECTION_FAILED'))
        this.reconnect()
      }
    }

    for (const eventName of CHAT_STREAM_EVENT_NAMES) {
      source.addEventListener(eventName, (evt) => {
        const messageEvent = evt as MessageEvent
        if (messageEvent.lastEventId) {
          this.lastEventId = messageEvent.lastEventId
        }
        this.dispatchEvent(eventName, messageEvent.data)
      })
    }
  }

  private reconnect(): void {
    if (this.source) {
      this.source.close()
      this.source = null
    }
    this.clearReconnectTimer()

    const delay =
      RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempts, RECONNECT_DELAYS_MS.length - 1)]
    this.reconnectAttempts += 1
    this.setState('retrying')
    this.reconnectTimer = setTimeout(() => {
      if (!this.manualClose && !this.source) {
        this.openSource()
      }
    }, delay)
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private resolveOpenWaiters(): void {
    for (const waiter of this.openWaiters) {
      waiter.resolve()
    }
    this.openWaiters.clear()
  }

  private rejectOpenWaiters(error: Error): void {
    for (const waiter of this.openWaiters) {
      waiter.reject(error)
    }
    this.openWaiters.clear()
  }

  private dispatchEvent(event: ChatStreamEventName, rawData: string): void {
    const payload = parseChatStreamEvent(event, rawData)
    for (const listener of this.listeners) {
      listener(payload)
    }
  }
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
