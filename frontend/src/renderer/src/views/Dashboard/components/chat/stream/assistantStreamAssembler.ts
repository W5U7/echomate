import type { ReplyEmotion } from '@renderer/types/conversationContract'
import type {
  ChatReplyChunkEventData,
  ChatReplyDoneEventData
} from '@renderer/types/chatStreamContract'

import { isLive2DEmotion } from '@shared/live2dModelContract'

import { buildAssistantStreamDisplayKey, parseStreamTimestampMs } from '../presentation'

export interface PendingAssistantDisplay {
  conversationId: number
  content: string
  emotion: ReplyEmotion | null
  createdAt: string
  sourceTimestampMs: number
  displayKey: string
}

interface PendingReplyDoneDisplay {
  payload: ChatReplyDoneEventData
}

interface AssistantStreamDisplayState {
  chunks: PendingAssistantDisplay[]
  temporaryMessageIds: number[]
  pendingDone: PendingReplyDoneDisplay | null
  processing: boolean
  lastDisplayedAtMs: number | null
  lastSourceTimestampMs: number | null
  generation: number
}

export interface AssistantStreamAssemblerOptions {
  appendChunk: (item: PendingAssistantDisplay) => number
  afterChunk: (item: PendingAssistantDisplay) => Promise<void> | void
  finalize: (payload: ChatReplyDoneEventData, temporaryMessageIds: readonly number[]) => void
  now?: () => number
  sleep?: (milliseconds: number) => Promise<void>
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds)
  })
}

export class AssistantStreamAssembler {
  private readonly states = new Map<string, AssistantStreamDisplayState>()
  private readonly now: () => number
  private readonly sleep: (milliseconds: number) => Promise<void>
  private generation = 0
  private disposed = false

  constructor(private readonly options: AssistantStreamAssemblerOptions) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? defaultSleep
  }

  enqueueChunk(payload: ChatReplyChunkEventData): void {
    if (this.disposed) return
    const state = this.getState(payload.request_id)
    state.chunks.push({
      conversationId: payload.conversation_id,
      content: payload.chunk_text,
      emotion: isLive2DEmotion(payload.emotion) ? payload.emotion : null,
      createdAt: payload.ts,
      sourceTimestampMs: parseStreamTimestampMs(payload.ts, this.now()),
      displayKey: buildAssistantStreamDisplayKey(payload.request_id, payload.chunk_index)
    })
    void this.drain(payload.request_id, state)
  }

  enqueueDone(payload: ChatReplyDoneEventData): void {
    if (this.disposed) return
    const requestId = payload.request_id
    if (!requestId) {
      this.options.finalize(payload, [])
      return
    }

    const existing = this.states.get(requestId)
    if (!existing) {
      const state = this.getState(requestId)
      state.chunks.push(...this.buildDoneItems(payload, requestId))
      state.pendingDone = { payload }
      void this.drain(requestId, state)
      return
    }

    existing.pendingDone = { payload }
    void this.drain(requestId, existing)
  }

  discardRequest(requestId: string): number[] {
    const existing = this.states.get(requestId)
    if (!existing) return []
    const temporaryIds = [...existing.temporaryMessageIds]
    this.states.delete(requestId)
    return temporaryIds
  }

  clear(): void {
    this.generation += 1
    this.states.clear()
  }

  dispose(): void {
    this.disposed = true
    this.clear()
  }

  private getState(requestId: string): AssistantStreamDisplayState {
    const existing = this.states.get(requestId)
    if (existing) return existing
    const state: AssistantStreamDisplayState = {
      chunks: [],
      temporaryMessageIds: [],
      pendingDone: null,
      processing: false,
      lastDisplayedAtMs: null,
      lastSourceTimestampMs: null,
      generation: this.generation
    }
    this.states.set(requestId, state)
    return state
  }

  private isCurrent(requestId: string, state: AssistantStreamDisplayState): boolean {
    return (
      !this.disposed && state.generation === this.generation && this.states.get(requestId) === state
    )
  }

  private resolveDelayMs(
    item: PendingAssistantDisplay,
    state: AssistantStreamDisplayState
  ): number {
    if (state.lastDisplayedAtMs === null || state.lastSourceTimestampMs === null) return 0
    const sourceDeltaMs = Math.max(0, item.sourceTimestampMs - state.lastSourceTimestampMs)
    const nextDisplayAtMs = state.lastDisplayedAtMs + sourceDeltaMs
    return Math.max(0, nextDisplayAtMs - this.now())
  }

  private async drain(requestId: string, state: AssistantStreamDisplayState): Promise<void> {
    if (state.processing) return
    state.processing = true

    try {
      while (this.isCurrent(requestId, state)) {
        const item = state.chunks.shift()
        if (!item) break

        const delayMs = this.resolveDelayMs(item, state)
        if (delayMs > 0) await this.sleep(delayMs)
        if (!this.isCurrent(requestId, state)) return

        const temporaryMessageId = this.options.appendChunk(item)
        state.temporaryMessageIds.push(temporaryMessageId)
        state.lastDisplayedAtMs = this.now()
        state.lastSourceTimestampMs = item.sourceTimestampMs
        await this.options.afterChunk(item)
      }

      if (!this.isCurrent(requestId, state) || !state.pendingDone) return
      const pendingDone = state.pendingDone
      this.states.delete(requestId)
      this.options.finalize(pendingDone.payload, state.temporaryMessageIds)
    } finally {
      if (this.isCurrent(requestId, state)) state.processing = false
    }
  }

  private buildDoneItems(
    payload: ChatReplyDoneEventData,
    requestId: string
  ): PendingAssistantDisplay[] {
    return payload.assistant_messages.map((message, index) => ({
      conversationId: payload.conversation_id,
      content: message.content,
      emotion: isLive2DEmotion(message.emotion) ? message.emotion : null,
      createdAt: message.created_at,
      sourceTimestampMs: parseStreamTimestampMs(message.created_at, this.now()),
      displayKey: buildAssistantStreamDisplayKey(requestId, index + 1)
    }))
  }
}
