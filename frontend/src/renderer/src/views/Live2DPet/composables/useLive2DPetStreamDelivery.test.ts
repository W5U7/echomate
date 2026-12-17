import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createLive2DPetStateMachine } from '../live2dPetState'
import { useLive2DPetBubble } from './useLive2DPetBubble'
import { useLive2DPetStreamDelivery } from './useLive2DPetStreamDelivery'

describe('useLive2DPetStreamDelivery resilience', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ignores chat-targeted errors instead of locking pet in error phase', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 7,
      modelId: 'default',
      emotion: 'calm'
    })
    const bubble = useLive2DPetBubble()
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      dependencies: { dispatch: machine.dispatch }
    })

    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-p1',
        ts: '2026-01-01T00:00:00Z',
        batch_count: 1,
        conversation_id: 1,
        character_id: 7,
        request_id: 'req-1',
        display_target: 'chat'
      }
    })
    expect(machine.state.phase).toBe('thinking')

    const result = delivery.handleEvent({
      event: 'error',
      data: {
        event_id: 'evt-e1',
        ts: '2026-01-01T00:00:01Z',
        character_id: 7,
        display_target: 'chat',
        code: 'LLM_ERROR',
        message: 'chat failed'
      }
    })
    expect(result).toBe('ignored')
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)
    delivery.dispose()
  })

  it('auto-resets live2d error phase back to idle after auto-hide delay', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 7,
      modelId: 'default',
      emotion: 'calm'
    })
    const bubble = useLive2DPetBubble()
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      errorResetDelayMs: 3000,
      dependencies: { dispatch: machine.dispatch }
    })

    delivery.handleEvent({
      event: 'error',
      data: {
        event_id: 'evt-e2',
        ts: '2026-01-01T00:00:02Z',
        character_id: 7,
        display_target: 'live2d',
        code: 'PROACTIVE_ERROR',
        message: '桌宠发言失败'
      }
    })
    expect(machine.state.phase).toBe('error')
    expect(bubble.visible.value).toBe(true)

    vi.advanceTimersByTime(3000)
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)
    delivery.dispose()
  })

  it('clears stuck thinking phase and ellipsis bubble via watchdog timer', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 7,
      modelId: 'default',
      emotion: 'calm'
    })
    const bubble = useLive2DPetBubble()
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      thinkingWatchdogMs: 5000,
      dependencies: { dispatch: machine.dispatch }
    })

    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-p2',
        ts: '2026-01-01T00:00:03Z',
        batch_count: 1,
        conversation_id: 1,
        character_id: 7,
        request_id: 'req-2',
        display_target: 'live2d'
      }
    })
    expect(machine.state.phase).toBe('thinking')
    expect(bubble.visible.value).toBe(true)
    expect(bubble.text.value).toBe('...')

    vi.advanceTimersByTime(5000)
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)
    delivery.dispose()
  })
})
