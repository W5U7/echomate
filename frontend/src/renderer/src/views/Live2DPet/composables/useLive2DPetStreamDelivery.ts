import type { ChatDeliveryMetadata } from '@renderer/types/chatDeliveryContract'
import type { ChatReplyDoneEventData, ChatStreamEvent } from '@renderer/types/chatStreamContract'
import { isLive2DEmotion, type Live2DEmotion } from '@shared/live2dModelContract'

import {
  dispatchLive2DPetEvent,
  type Live2DPetDispatchResult,
  type Live2DPetStreamEvent
} from '../live2dPetState'
import { BUBBLE_AUTO_HIDE_MS, type Live2DPetBubbleController } from './useLive2DPetBubble'

export const PET_THINKING_WATCHDOG_MS = 45_000
export const REPLY_DONE_MICRO_ACTION_DURATION_MS = 1800

type BubbleController = Pick<
  Live2DPetBubbleController,
  | 'text'
  | 'show'
  | 'setMetadata'
  | 'startReply'
  | 'appendChunk'
  | 'hasReplyText'
  | 'finishReply'
  | 'scheduleHide'
  | 'reset'
>

interface StreamDeliveryDependencies {
  dispatch: (event: Live2DPetStreamEvent) => Live2DPetDispatchResult
}

interface UseLive2DPetStreamDeliveryOptions {
  bubble: BubbleController
  dependencies?: Partial<StreamDeliveryDependencies>
  thinkingWatchdogMs?: number
  errorResetDelayMs?: number
}

const DEFAULT_REACTION_DURATION_MS = 2400
const MIN_REACTION_DURATION_MS = 400

const defaultDependencies: StreamDeliveryDependencies = {
  dispatch: dispatchLive2DPetEvent
}

export interface Live2DPetStreamDeliveryController {
  handleEvent: (event: ChatStreamEvent) => Live2DPetDispatchResult | null
  reset: () => void
  dispose: () => void
}

export function useLive2DPetStreamDelivery(
  options: UseLive2DPetStreamDeliveryOptions
): Live2DPetStreamDeliveryController {
  const dependencies = { ...defaultDependencies, ...options.dependencies }
  const thinkingWatchdogMs = options.thinkingWatchdogMs ?? PET_THINKING_WATCHDOG_MS
  const errorResetDelayMs = options.errorResetDelayMs ?? BUBBLE_AUTO_HIDE_MS
  let reactionTimer: ReturnType<typeof setTimeout> | null = null
  let thinkingWatchdogTimer: ReturnType<typeof setTimeout> | null = null
  let errorResetTimer: ReturnType<typeof setTimeout> | null = null
  let activeStreamTarget: 'live2d' | 'chat' | null = null
  let activeStreamCharacterId: number | null = null

  function clearActiveStream(): void {
    activeStreamTarget = null
    activeStreamCharacterId = null
  }

  function isLive2DStreamInFlight(characterId: number): boolean {
    return activeStreamTarget === 'live2d' && activeStreamCharacterId === characterId
  }

  function clearReactionTimer(): void {
    if (!reactionTimer) return
    clearTimeout(reactionTimer)
    reactionTimer = null
  }

  function clearThinkingWatchdog(): void {
    if (!thinkingWatchdogTimer) return
    clearTimeout(thinkingWatchdogTimer)
    thinkingWatchdogTimer = null
  }

  function clearErrorResetTimer(): void {
    if (!errorResetTimer) return
    clearTimeout(errorResetTimer)
    errorResetTimer = null
  }

  function scheduleThinkingWatchdog(characterId: number, resetBubble: boolean): void {
    clearThinkingWatchdog()
    thinkingWatchdogTimer = setTimeout(() => {
      thinkingWatchdogTimer = null
      clearActiveStream()
      dependencies.dispatch({ type: 'reset-phase', characterId })
      if (resetBubble && !options.bubble.hasReplyText() && options.bubble.text.value === '...') {
        options.bubble.reset()
      }
    }, thinkingWatchdogMs)
  }

  function scheduleErrorReset(characterId: number): void {
    clearErrorResetTimer()
    errorResetTimer = setTimeout(() => {
      errorResetTimer = null
      dependencies.dispatch({ type: 'reset-phase', characterId })
    }, errorResetDelayMs)
  }

  function handleEvent(event: ChatStreamEvent): Live2DPetDispatchResult | null {
    if (event.event === 'connected' || event.event === 'heartbeat') return null

    if (event.event === 'processing') {
      const payload = event.data
      if (isScreenObservationEvent(payload)) {
        return 'ignored'
      }
      const forLive2D = shouldRenderInLive2D(payload)
      if (!forLive2D && isLive2DStreamInFlight(payload.character_id)) {
        return 'ignored'
      }
      const result = dependencies.dispatch({
        type: 'processing',
        characterId: payload.character_id
      })
      if (result === 'applied') {
        activeStreamTarget = forLive2D ? 'live2d' : 'chat'
        activeStreamCharacterId = payload.character_id
        clearReactionTimer()
        clearErrorResetTimer()
        if (forLive2D) {
          options.bubble.startReply()
        }
        scheduleThinkingWatchdog(payload.character_id, forLive2D)
      }
      return result
    }

    if (event.event === 'reply_chunk') {
      const payload = event.data
      const forLive2D = shouldRenderInLive2D(payload)
      if (!forLive2D && isLive2DStreamInFlight(payload.character_id)) {
        return dependencies.dispatch({
          type: 'chat-emotion-sync',
          characterId: payload.character_id,
          emotion: payload.emotion,
          clearPhase: false
        })
      }
      const result = dependencies.dispatch({
        type: 'reply-chunk',
        characterId: payload.character_id,
        emotion: payload.emotion
      })
      if (result !== 'applied') return result

      activeStreamTarget = forLive2D ? 'live2d' : 'chat'
      activeStreamCharacterId = payload.character_id
      clearReactionTimer()
      clearErrorResetTimer()
      if (forLive2D) {
        const isFirstChunk = !options.bubble.hasReplyText()
        if (isFirstChunk) {
          options.bubble.setMetadata(null)
        }
        const compactValue =
          payload.compact_text !== undefined
            ? payload.compact_text
            : isFirstChunk
              ? null
              : undefined
        options.bubble.appendChunk(payload.chunk_text, compactValue)
        if (options.bubble.hasReplyText()) {
          clearThinkingWatchdog()
        }
      } else {
        clearThinkingWatchdog()
      }
      return result
    }

    if (event.event === 'reply_done') {
      const payload = event.data
      const forLive2D = shouldRenderInLive2D(payload)
      const resolvedEmotion = resolveLastAssistantEmotion(payload)

      // Lightweight main-chat bypass: sync emotion & clear chat thinking/talking phase
      // without hijacking live2d bubbles, cancelling an in-flight live2d stream, or clearing active micro_action timers.
      if (!forLive2D) {
        const live2dInFlight = isLive2DStreamInFlight(payload.character_id)
        const result = dependencies.dispatch({
          type: 'chat-emotion-sync',
          characterId: payload.character_id,
          emotion: resolvedEmotion,
          clearPhase: !live2dInFlight
        })
        if (result === 'applied' && !live2dInFlight) {
          clearActiveStream()
          clearThinkingWatchdog()
          clearErrorResetTimer()
        }
        return result
      }

      const replyMicroAction = normalizeReplyMicroAction(payload.micro_action)
      const result = dependencies.dispatch({
        type: 'reply-done',
        characterId: payload.character_id,
        emotion: resolvedEmotion,
        ...(replyMicroAction ? { microAction: replyMicroAction } : {})
      })
      if (result !== 'applied') return result

      clearActiveStream()
      clearReactionTimer()
      clearThinkingWatchdog()
      clearErrorResetTimer()
      if (replyMicroAction) {
        reactionTimer = setTimeout(() => {
          reactionTimer = null
          dependencies.dispatch({
            type: 'pet-reaction-end',
            characterId: payload.character_id
          })
        }, REPLY_DONE_MICRO_ACTION_DURATION_MS)
      }

      const lastAssistant = payload.assistant_messages.at(-1)
      const bubbleText = (payload.bubble_text || lastAssistant?.content || '').trim()
      const compactText = payload.compact_text?.trim() || null
      const proactiveMessageId = payload.assistant_message_ids.at(-1) ?? lastAssistant?.id ?? null
      const nextMetadata =
        payload.interaction_id ||
        payload.observation_id ||
        payload.source === 'proactive_screen_observation' ||
        payload.companion_mode === true
          ? {
              characterId: payload.character_id,
              interactionId: payload.interaction_id ?? null,
              observationId: payload.observation_id ?? null,
              proactiveMessageId,
              bubbleText,
              compactText,
              topicTag: payload.topic_tag ?? null,
              appCategory: payload.app_category ?? null
            }
          : null

      if (bubbleText && (!options.bubble.hasReplyText() || Boolean(payload.bubble_text))) {
        options.bubble.show(bubbleText, 'normal', 0, compactText, nextMetadata)
      } else {
        options.bubble.setMetadata(nextMetadata)
      }
      options.bubble.finishReply()
      options.bubble.scheduleHide(BUBBLE_AUTO_HIDE_MS)
      return result
    }

    if (event.event === 'pet_reaction') {
      const payload = event.data
      if (!shouldRenderInLive2D(payload)) return null
      const live2dInFlight = isLive2DStreamInFlight(payload.character_id)
      const result = dependencies.dispatch({
        type: 'pet-reaction',
        characterId: payload.character_id,
        emotion: payload.emotion,
        microAction: payload.micro_action,
        ...(payload.activity ? { activity: payload.activity } : {}),
        ...(payload.app_category ? { appCategory: payload.app_category } : {})
      })
      if (result === 'applied') {
        clearActiveStream()
        clearReactionTimer()
        clearThinkingWatchdog()
        clearErrorResetTimer()
        if (live2dInFlight) {
          if (!options.bubble.hasReplyText()) {
            if (options.bubble.text.value === '...') {
              options.bubble.reset()
            }
          } else {
            options.bubble.finishReply()
            options.bubble.scheduleHide(BUBBLE_AUTO_HIDE_MS)
          }
        }
        const durationMs = Math.max(
          MIN_REACTION_DURATION_MS,
          payload.duration_ms || DEFAULT_REACTION_DURATION_MS
        )
        reactionTimer = setTimeout(() => {
          reactionTimer = null
          dependencies.dispatch({
            type: 'pet-reaction-end',
            characterId: payload.character_id
          })
        }, durationMs)
      }
      return result
    }

    const payload = event.data
    if (!isValidCharacterId(payload.character_id)) return null

    if (!shouldRenderInLive2D(payload)) {
      if (isLive2DStreamInFlight(payload.character_id) || errorResetTimer !== null) {
        return 'ignored'
      }
      const resetResult = dependencies.dispatch({
        type: 'reset-phase',
        characterId: payload.character_id,
        preserveMicroAction: true
      })
      if (resetResult === 'applied') {
        clearActiveStream()
        clearThinkingWatchdog()
      }
      return 'ignored'
    }

    const result = dependencies.dispatch({
      type: 'error',
      characterId: payload.character_id
    })
    if (result !== 'applied') return result

    clearActiveStream()
    clearThinkingWatchdog()
    clearReactionTimer()
    options.bubble.show(payload.message, 'error', errorResetDelayMs)
    options.bubble.finishReply()
    scheduleErrorReset(payload.character_id)
    return result
  }

  function reset(): void {
    clearActiveStream()
    clearReactionTimer()
    clearThinkingWatchdog()
    clearErrorResetTimer()
  }

  function dispose(): void {
    reset()
  }

  return { handleEvent, reset, dispose }
}

export function shouldRenderInLive2D(payload: ChatDeliveryMetadata): boolean {
  return payload.display_target === 'live2d'
}

function isScreenObservationEvent(payload: ChatDeliveryMetadata): boolean {
  return payload.source === 'proactive_screen_observation' || payload.trigger_type === 'screen'
}

function resolveLastAssistantEmotion(payload: ChatReplyDoneEventData): Live2DEmotion | null {
  for (let index = payload.assistant_messages.length - 1; index >= 0; index -= 1) {
    const emotion = payload.assistant_messages[index].emotion
    if (isLive2DEmotion(emotion)) return emotion
  }
  return null
}

function normalizeReplyMicroAction(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const normalized = raw.trim().toLowerCase()
  if (!normalized || normalized === 'none') return null
  return normalized
}

function isValidCharacterId(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
