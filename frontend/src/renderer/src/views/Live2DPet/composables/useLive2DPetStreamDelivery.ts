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

type BubbleController = Pick<
  Live2DPetBubbleController,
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
      dependencies.dispatch({ type: 'reset-phase', characterId })
      if (resetBubble && !options.bubble.hasReplyText()) {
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
      const result = dependencies.dispatch({
        type: 'processing',
        characterId: payload.character_id
      })
      if (result === 'applied') {
        clearReactionTimer()
        clearErrorResetTimer()
        const forLive2D = shouldRenderInLive2D(payload)
        if (forLive2D) {
          options.bubble.startReply()
        }
        scheduleThinkingWatchdog(payload.character_id, forLive2D)
      }
      return result
    }

    if (event.event === 'reply_chunk') {
      const payload = event.data
      const result = dependencies.dispatch({
        type: 'reply-chunk',
        characterId: payload.character_id,
        emotion: payload.emotion
      })
      if (result !== 'applied') return result

      clearReactionTimer()
      clearThinkingWatchdog()
      clearErrorResetTimer()
      if (shouldRenderInLive2D(payload)) {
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
      }
      return result
    }

    if (event.event === 'reply_done') {
      const payload = event.data
      const result = dependencies.dispatch({
        type: 'reply-done',
        characterId: payload.character_id,
        emotion: resolveLastAssistantEmotion(payload)
      })
      if (result !== 'applied') return result

      clearReactionTimer()
      clearThinkingWatchdog()
      clearErrorResetTimer()
      if (!shouldRenderInLive2D(payload)) return result

      const lastAssistant = payload.assistant_messages.at(-1)
      const bubbleText = (payload.bubble_text || lastAssistant?.content || '').trim()
      const compactText = payload.compact_text?.trim() || null
      const proactiveMessageId = payload.assistant_message_ids.at(-1) ?? lastAssistant?.id ?? null
      const nextMetadata =
        payload.interaction_id ||
        payload.observation_id ||
        payload.source === 'proactive_screen_observation'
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
      const result = dependencies.dispatch({
        type: 'pet-reaction',
        characterId: payload.character_id,
        emotion: payload.emotion,
        microAction: payload.micro_action
      })
      if (result === 'applied') {
        clearReactionTimer()
        clearThinkingWatchdog()
        clearErrorResetTimer()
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
      const resetResult = dependencies.dispatch({
        type: 'reset-phase',
        characterId: payload.character_id
      })
      if (resetResult === 'applied') {
        clearThinkingWatchdog()
      }
      return 'ignored'
    }

    const result = dependencies.dispatch({
      type: 'error',
      characterId: payload.character_id
    })
    if (result !== 'applied') return result

    clearThinkingWatchdog()
    clearReactionTimer()
    options.bubble.show(payload.message, 'error', errorResetDelayMs)
    options.bubble.finishReply()
    scheduleErrorReset(payload.character_id)
    return result
  }

  function dispose(): void {
    clearReactionTimer()
    clearThinkingWatchdog()
    clearErrorResetTimer()
  }

  return { handleEvent, dispose }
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

function isValidCharacterId(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
