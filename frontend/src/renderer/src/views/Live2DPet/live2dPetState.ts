import { reactive, readonly } from 'vue'

import type { Live2DPetCommand } from '@shared/electronIpcContract'
import {
  DEFAULT_LIVE2D_MODEL_ID,
  isLive2DEmotion,
  type Live2DActivity,
  type Live2DEmotion,
  type Live2DModelId
} from '@shared/live2dModelContract'
import {
  DEFAULT_PET_RENDERER_PREFERENCES,
  normalizePetRendererPreferences,
  type PetRendererPreferences
} from '@shared/petRendererContract'

export type Live2DPetPhase = Live2DActivity

export interface Live2DPetState {
  characterId: number | null
  modelId: Live2DModelId
  emotion: Live2DEmotion
  phase: Live2DPetPhase
  talkingSequence: number
  observing: boolean
  microAction: string | null
  reactionSequence: number
  rendererPreferences: PetRendererPreferences
}

export type Live2DPetStreamEvent =
  | { type: 'observing'; characterId: number }
  | { type: 'processing'; characterId: number }
  | { type: 'reply-chunk'; characterId: number; emotion?: Live2DEmotion | null }
  | { type: 'reply-done'; characterId: number; emotion?: Live2DEmotion | null }
  | {
      type: 'pet-reaction'
      characterId: number
      emotion: Live2DEmotion
      microAction?: string | null
    }
  | { type: 'pet-reaction-end'; characterId: number }
  | { type: 'error'; characterId: number }
  | { type: 'reset-phase'; characterId: number }

export type Live2DPetEvent =
  | Live2DPetCommand
  | Live2DPetStreamEvent
  | { type: 'hydrate-emotion'; characterId: number; emotion: Live2DEmotion }

export type Live2DPetDispatchResult = 'applied' | 'ignored'

export interface Live2DPetStateMachine {
  state: Readonly<Live2DPetState>
  dispatch: (event: Live2DPetEvent) => Live2DPetDispatchResult
}

export function createLive2DPetStateMachine(): Live2DPetStateMachine {
  const mutableState = reactive<Live2DPetState>({
    characterId: null,
    modelId: DEFAULT_LIVE2D_MODEL_ID,
    emotion: 'calm',
    phase: 'idle',
    talkingSequence: 0,
    observing: false,
    microAction: null,
    reactionSequence: 0,
    rendererPreferences: { ...DEFAULT_PET_RENDERER_PREFERENCES }
  })

  function dispatch(event: Live2DPetEvent): Live2DPetDispatchResult {
    if (event.type === 'select-character') {
      const characterChanged = mutableState.characterId !== event.characterId
      mutableState.modelId = event.modelId
      if (!characterChanged) return 'applied'

      mutableState.characterId = event.characterId
      mutableState.emotion = event.emotion
      mutableState.phase = 'idle'
      mutableState.talkingSequence = 0
      mutableState.observing = false
      mutableState.microAction = null
      mutableState.reactionSequence = 0
      return 'applied'
    }

    if (event.type === 'character-config-changed') {
      if (mutableState.characterId !== event.characterId) return 'ignored'
      mutableState.modelId = event.modelId
      return 'applied'
    }

    if (event.type === 'character-deleted') {
      if (mutableState.characterId !== event.characterId) return 'ignored'
      mutableState.characterId = null
      mutableState.modelId = DEFAULT_LIVE2D_MODEL_ID
      mutableState.emotion = 'calm'
      mutableState.phase = 'idle'
      mutableState.talkingSequence = 0
      mutableState.observing = false
      mutableState.microAction = null
      mutableState.reactionSequence = 0
      return 'applied'
    }

    if (event.type === 'set-renderer-preference') {
      mutableState.rendererPreferences = normalizePetRendererPreferences(event.preferences)
      return 'applied'
    }

    if (
      event.type === 'set-gravity-enabled' ||
      event.type === 'physics-event' ||
      event.type === 'system-power-state' ||
      event.type === 'trigger-manual-proactive' ||
      event.type === 'toggle-quick-reply'
    ) {
      return 'ignored'
    }

    if (mutableState.characterId === null || mutableState.characterId !== event.characterId) {
      return 'ignored'
    }

    if (event.type === 'hydrate-emotion') {
      mutableState.emotion = event.emotion
      return 'applied'
    }

    if (event.type === 'observing') {
      mutableState.observing = true
      return 'applied'
    }

    if (event.type === 'pet-reaction') {
      mutableState.observing = false
      mutableState.emotion = event.emotion
      mutableState.microAction = event.microAction ?? 'nod'
      mutableState.reactionSequence += 1
      mutableState.phase = 'idle'
      return 'applied'
    }

    if (event.type === 'pet-reaction-end') {
      mutableState.microAction = null
      mutableState.phase = 'idle'
      return 'applied'
    }

    if (event.type === 'processing') {
      mutableState.observing = false
      mutableState.phase = 'thinking'
      return 'applied'
    }

    if (event.type === 'reply-chunk') {
      mutableState.observing = false
      applyEmotion(event.emotion)
      mutableState.phase = 'talking'
      mutableState.talkingSequence += 1
      return 'applied'
    }

    if (event.type === 'reply-done') {
      mutableState.observing = false
      applyEmotion(event.emotion)
      mutableState.phase = 'idle'
      return 'applied'
    }

    mutableState.observing = false
    if (event.type === 'reset-phase') {
      mutableState.phase = 'idle'
      return 'applied'
    }

    mutableState.phase = 'error'
    return 'applied'
  }

  function applyEmotion(emotion: Live2DEmotion | null | undefined): void {
    if (isLive2DEmotion(emotion)) mutableState.emotion = emotion
  }

  return {
    state: readonly(mutableState),
    dispatch
  }
}

const live2DPetStateMachine = createLive2DPetStateMachine()

export const live2DPetState = live2DPetStateMachine.state
export const dispatchLive2DPetEvent = live2DPetStateMachine.dispatch
