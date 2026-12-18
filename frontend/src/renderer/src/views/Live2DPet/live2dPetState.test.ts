import { describe, expect, it } from 'vitest'

import { DEFAULT_PET_RENDERER_PREFERENCES } from '@shared/petRendererContract'

import { createLive2DPetStateMachine } from './live2dPetState'

describe('live2dPetState', () => {
  it('initializes with default pixel renderer preferences and zero talking sequence', () => {
    const machine = createLive2DPetStateMachine()
    expect(machine.state.characterId).toBeNull()
    expect(machine.state.modelId).toBe('default')
    expect(machine.state.emotion).toBe('calm')
    expect(machine.state.phase).toBe('idle')
    expect(machine.state.talkingSequence).toBe(0)
    expect(machine.state.rendererPreferences).toEqual(DEFAULT_PET_RENDERER_PREFERENCES)
  })

  it('tracks talkingSequence on reply-chunk and resets it when switching characters', () => {
    const machine = createLive2DPetStateMachine()

    expect(
      machine.dispatch({
        type: 'select-character',
        characterId: 7,
        modelId: 'pixel-cat',
        emotion: 'calm'
      })
    ).toBe('applied')

    expect(machine.dispatch({ type: 'processing', characterId: 7 })).toBe('applied')
    expect(machine.state.phase).toBe('thinking')

    expect(machine.dispatch({ type: 'reply-chunk', characterId: 7, emotion: 'happy' })).toBe(
      'applied'
    )
    expect(machine.state.phase).toBe('talking')
    expect(machine.state.emotion).toBe('happy')
    expect(machine.state.talkingSequence).toBe(1)

    expect(machine.dispatch({ type: 'reply-chunk', characterId: 7 })).toBe('applied')
    expect(machine.state.talkingSequence).toBe(2)

    expect(machine.dispatch({ type: 'reply-done', characterId: 7, emotion: 'calm' })).toBe(
      'applied'
    )
    expect(machine.state.phase).toBe('idle')
    expect(machine.state.emotion).toBe('calm')

    expect(
      machine.dispatch({
        type: 'select-character',
        characterId: 8,
        modelId: 'pixel-dog',
        emotion: 'sad'
      })
    ).toBe('applied')
    expect(machine.state.characterId).toBe(8)
    expect(machine.state.emotion).toBe('sad')
    expect(machine.state.talkingSequence).toBe(0)
  })

  it('handles character-config-changed, hydrate-emotion, set-renderer-preference, and error', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 12,
      modelId: 'default',
      emotion: 'calm'
    })

    expect(
      machine.dispatch({
        type: 'character-config-changed',
        characterId: 99,
        modelId: 'pixel-slime'
      })
    ).toBe('ignored')
    expect(machine.state.modelId).toBe('default')

    expect(
      machine.dispatch({
        type: 'character-config-changed',
        characterId: 12,
        modelId: 'pixel-slime'
      })
    ).toBe('applied')
    expect(machine.state.modelId).toBe('pixel-slime')

    expect(
      machine.dispatch({
        type: 'hydrate-emotion',
        characterId: 12,
        emotion: 'disappointed'
      })
    ).toBe('applied')
    expect(machine.state.emotion).toBe('disappointed')

    expect(
      machine.dispatch({
        type: 'set-renderer-preference',
        preferences: {
          rendererMode: 'pixel',
          defaultPixelStyle: 'dog',
          pixelStyleOverride: 'dog'
        }
      })
    ).toBe('applied')
    expect(machine.state.rendererPreferences.defaultPixelStyle).toBe('dog')
    expect(machine.state.rendererPreferences.pixelStyleOverride).toBe('dog')

    expect(machine.dispatch({ type: 'error', characterId: 12 })).toBe('applied')
    expect(machine.state.phase).toBe('error')

    expect(machine.dispatch({ type: 'processing', characterId: 999 })).toBe('ignored')
  })

  it('tracks pet-reaction microAction lifecycle and all 5 emotions cleanly', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 5,
      modelId: 'default',
      emotion: 'calm'
    })

    expect(
      machine.dispatch({
        type: 'pet-reaction',
        characterId: 5,
        emotion: 'happy',
        microAction: 'nod'
      })
    ).toBe('applied')
    expect(machine.state.emotion).toBe('happy')
    expect(machine.state.microAction).toBe('nod')
    expect(machine.state.reactionSequence).toBe(1)
    expect(machine.state.phase).toBe('idle')

    expect(machine.dispatch({ type: 'pet-reaction-end', characterId: 5 })).toBe('applied')
    expect(machine.state.microAction).toBeNull()
    expect(machine.state.phase).toBe('idle')

    for (const emotion of ['calm', 'happy', 'sad', 'angry', 'disappointed'] as const) {
      expect(machine.dispatch({ type: 'reply-chunk', characterId: 5, emotion })).toBe('applied')
      expect(machine.state.emotion).toBe(emotion)
      expect(machine.state.phase).toBe('talking')
    }
    expect(machine.dispatch({ type: 'reply-done', characterId: 5, emotion: 'calm' })).toBe(
      'applied'
    )
    expect(machine.state.phase).toBe('idle')

    // Chat activity/error supersedes an in-flight pet_reaction so microAction never leaks after reply_done
    machine.dispatch({
      type: 'pet-reaction',
      characterId: 5,
      emotion: 'happy',
      microAction: 'cheer'
    })
    expect(machine.state.microAction).toBe('cheer')
    machine.dispatch({ type: 'processing', characterId: 5 })
    expect(machine.state.phase).toBe('thinking')
    expect(machine.state.microAction).toBeNull()

    machine.dispatch({
      type: 'pet-reaction',
      characterId: 5,
      emotion: 'happy',
      microAction: 'peek'
    })
    machine.dispatch({ type: 'error', characterId: 5 })
    expect(machine.state.phase).toBe('error')
    expect(machine.state.microAction).toBeNull()
  })
})
