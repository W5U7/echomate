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
  'show' | 'startReply' | 'appendChunk' | 'hasReplyText' | 'finishReply' | 'scheduleHide'
>

interface StreamDeliveryDependencies {
  dispatch: (event: Live2DPetStreamEvent) => Live2DPetDispatchResult
}

interface UseLive2DPetStreamDeliveryOptions {
  bubble: BubbleController
  dependencies?: Partial<StreamDeliveryDependencies>
}

const defaultDependencies: StreamDeliveryDependencies = {
  dispatch: dispatchLive2DPetEvent
}

export interface Live2DPetStreamDeliveryController {
  handleEvent: (event: ChatStreamEvent) => Live2DPetDispatchResult | null
}

export function useLive2DPetStreamDelivery(
  options: UseLive2DPetStreamDeliveryOptions
): Live2DPetStreamDeliveryController {
  const dependencies = { ...defaultDependencies, ...options.dependencies }

  function handleEvent(event: ChatStreamEvent): Live2DPetDispatchResult | null {
    if (event.event === 'connected' || event.event === 'heartbeat') return null

    if (event.event === 'processing') {
      const payload = event.data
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
      const result = dependencies.dispatch({
        type: 'reply-chunk',
        characterId: payload.character_id,
        emotion: payload.emotion
      })
      if (result === 'applied' && shouldRenderInLive2D(payload)) {
        options.bubble.appendChunk(payload.chunk_text)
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
      if (result !== 'applied' || !shouldRenderInLive2D(payload)) return result

      const lastAssistant = payload.assistant_messages.at(-1)
      if (!options.bubble.hasReplyText() && lastAssistant?.content) {
        options.bubble.show(lastAssistant.content)
      }
      options.bubble.finishReply()
      options.bubble.scheduleHide(BUBBLE_AUTO_HIDE_MS)
      return result
    }

    if (event.event === 'pet_reaction') {
      const payload = event.data
      if (!shouldRenderInLive2D(payload)) return null
      return dependencies.dispatch({
        type: 'pet-reaction',
        characterId: payload.character_id,
        emotion: payload.emotion
      })
    }

    const payload = event.data
    if (!isValidCharacterId(payload.character_id)) return null

    const result = dependencies.dispatch({
      type: 'error',
      characterId: payload.character_id
    })
    if (result !== 'applied' || !shouldRenderInLive2D(payload)) return result

    options.bubble.show(payload.message, 'error', BUBBLE_AUTO_HIDE_MS)
    options.bubble.finishReply()
    return result
  }

  return { handleEvent }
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
