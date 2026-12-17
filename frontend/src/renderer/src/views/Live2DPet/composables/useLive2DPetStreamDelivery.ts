import type { ChatDeliveryMetadata } from '@renderer/types/chatDeliveryContract'
import type { ChatReplyDoneEventData, ChatStreamEvent } from '@renderer/types/chatStreamContract'
import { isLive2DEmotion, type Live2DEmotion } from '@shared/live2dModelContract'

import {
  dispatchLive2DPetEvent,
  type Live2DPetDispatchResult,
  type Live2DPetStreamEvent
} from '../live2dPetState'
import { BUBBLE_AUTO_HIDE_MS, type Live2DPetBubbleController } from './useLive2DPetBubble'

type BubbleController = Pick<
  Live2DPetBubbleController,
  | 'show'
  | 'setMetadata'
  | 'startReply'
  | 'appendChunk'
  | 'hasReplyText'
  | 'finishReply'
  | 'scheduleHide'
>

interface StreamDeliveryDependencies {
  dispatch: (event: Live2DPetStreamEvent) => Live2DPetDispatchResult
}

interface UseLive2DPetStreamDeliveryOptions {
  bubble: BubbleController
  dependencies?: Partial<StreamDeliveryDependencies>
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
  let reactionTimer: ReturnType<typeof setTimeout> | null = null

  function clearReactionTimer(): void {
    if (!reactionTimer) return
    clearTimeout(reactionTimer)
    reactionTimer = null
  }

  function handleEvent(event: ChatStreamEvent): Live2DPetDispatchResult | null {
    if (event.event === 'connected' || event.event === 'heartbeat') return null

    if (event.event === 'processing') {
      const payload = event.data
      clearReactionTimer()
      const result = dependencies.dispatch({
        type: 'processing',
        characterId: payload.character_id
      })
      if (result === 'applied' && shouldRenderInLive2D(payload)) {
        options.bubble.startReply()
      }
      return result
    }

    if (event.event === 'reply_chunk') {
      const payload = event.data
      clearReactionTimer()
      const result = dependencies.dispatch({
        type: 'reply-chunk',
        characterId: payload.character_id,
        emotion: payload.emotion
      })
      if (result === 'applied' && shouldRenderInLive2D(payload)) {
        options.bubble.appendChunk(payload.chunk_text, payload.compact_text)
      }
      return result
    }

    if (event.event === 'reply_done') {
      const payload = event.data
      clearReactionTimer()
      const result = dependencies.dispatch({
        type: 'reply-done',
        characterId: payload.character_id,
        emotion: resolveLastAssistantEmotion(payload)
      })
      if (result !== 'applied' || !shouldRenderInLive2D(payload)) return result

      const lastAssistant = payload.assistant_messages.at(-1)
      const bubbleText = (payload.bubble_text || lastAssistant?.content || '').trim()
      const compactText = payload.compact_text?.trim() || null
      const proactiveMessageId = payload.assistant_message_ids.at(-1) ?? lastAssistant?.id ?? null

      if (
        payload.interaction_id ||
        payload.observation_id ||
        payload.source === 'proactive_screen_observation'
      ) {
        options.bubble.setMetadata({
          characterId: payload.character_id,
          interactionId: payload.interaction_id ?? null,
          observationId: payload.observation_id ?? null,
          proactiveMessageId,
          bubbleText,
          compactText,
          topicTag: payload.topic_tag ?? null,
          appCategory: payload.app_category ?? null
        })
      }

      if (bubbleText && (!options.bubble.hasReplyText() || Boolean(payload.bubble_text))) {
        options.bubble.show(bubbleText, 'normal', 0, compactText)
      } else if (!options.bubble.hasReplyText() && lastAssistant?.content) {
        options.bubble.show(lastAssistant.content, 'normal', 0, compactText)
      }
      options.bubble.finishReply()
      options.bubble.scheduleHide(BUBBLE_AUTO_HIDE_MS)
      return result
    }

    if (event.event === 'pet_reaction') {
      const payload = event.data
      if (!shouldRenderInLive2D(payload)) return null
      clearReactionTimer()
      const result = dependencies.dispatch({
        type: 'pet-reaction',
        characterId: payload.character_id,
        emotion: payload.emotion,
        microAction: payload.micro_action
      })
      if (result === 'applied') {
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

    clearReactionTimer()
    const result = dependencies.dispatch({
      type: 'error',
      characterId: payload.character_id
    })
    if (result !== 'applied' || !shouldRenderInLive2D(payload)) return result

    options.bubble.show(payload.message, 'error', BUBBLE_AUTO_HIDE_MS)
    options.bubble.finishReply()
    return result
  }

  return {
    handleEvent,
    dispose: clearReactionTimer
  }
}

export function shouldRenderInLive2D(payload: ChatDeliveryMetadata): boolean {
  return payload.display_target === 'live2d'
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
