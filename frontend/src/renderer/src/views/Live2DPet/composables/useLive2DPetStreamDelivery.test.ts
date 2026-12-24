import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createLive2DPetStateMachine } from '../live2dPetState'
import { BUBBLE_AUTO_HIDE_MS, useLive2DPetBubble } from './useLive2DPetBubble'
import { useLive2DPetStreamDelivery } from './useLive2DPetStreamDelivery'

describe('useLive2DPetStreamDelivery and dual-layer bubble closed loop', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('handles Use Case B pet_reaction without showing text bubble and reverts after 2400ms', () => {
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

    const result = delivery.handleEvent({
      event: 'pet_reaction',
      data: {
        event_id: 'evt_react_1',
        ts: '2026-05-24T10:00:00Z',
        character_id: 7,
        interaction_id: 'int_react_1',
        observation_id: 'obs_react_1',
        emotion: 'happy',
        micro_action: 'nod',
        duration_ms: 2400,
        display_target: 'live2d'
      }
    })

    expect(result).toBe('applied')
    expect(machine.state.emotion).toBe('happy')
    expect(machine.state.microAction).toBe('nod')
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)

    vi.advanceTimersByTime(2400)
    expect(machine.state.microAction).toBeNull()
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)
    delivery.dispose()
  })

  it('populates compact_text, bubble_text, metadata, supports hover pause, and emits onAutoHide', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 9,
      modelId: 'default',
      emotion: 'calm'
    })

    const onAutoHide = vi.fn()
    const bubble = useLive2DPetBubble({ onAutoHide })
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      dependencies: { dispatch: machine.dispatch }
    })

    delivery.handleEvent({
      event: 'reply_chunk',
      data: {
        event_id: 'evt_chunk_1',
        request_id: 'req_1',
        character_id: 9,
        conversation_id: 99,
        chunk_index: 0,
        chunk_total: 1,
        chunk_text: '那个 TS2345 看起来是漏了空值判断哦',
        compact_text: 'TS2345 像漏了空值判断哦',
        emotion: 'calm',
        display_target: 'live2d',
        source: 'proactive_screen_observation',
        observation_id: 'obs_9',
        ts: '2026-05-24T10:01:00Z'
      }
    })

    expect(bubble.visible.value).toBe(true)
    expect(bubble.compactText.value).toBe('TS2345 像漏了空值判断哦')
    expect(machine.state.phase).toBe('talking')

    delivery.handleEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt_done_1',
        character_id: 9,
        conversation_id: 99,
        merge_history_id: 301,
        assistant_message_ids: [501],
        assistant_messages: [
          {
            id: 501,
            conversation_id: 99,
            sender_type: 2,
            content: '那个 TS2345 看起来是漏了空值判断哦',
            emotion: 'happy',
            created_at: '2026-05-24T10:01:01Z'
          }
        ],
        interaction_id: 'int_9',
        observation_id: 'obs_9',
        bubble_text: '那个 TS2345 看起来是漏了空值判断哦',
        compact_text: 'TS2345 像漏了空值判断哦',
        topic_tag: 'debug_ts2345',
        app_category: 'ide_coding',
        display_target: 'live2d',
        source: 'proactive_screen_observation',
        ts: '2026-05-24T10:01:01Z'
      }
    })

    expect(machine.state.phase).toBe('idle')
    expect(machine.state.emotion).toBe('happy')
    expect(bubble.metadata.value).toEqual({
      characterId: 9,
      interactionId: 'int_9',
      observationId: 'obs_9',
      proactiveMessageId: 501,
      bubbleText: '那个 TS2345 看起来是漏了空值判断哦',
      compactText: 'TS2345 像漏了空值判断哦',
      topicTag: 'debug_ts2345',
      appCategory: 'ide_coding'
    })

    // Hover 暂停自动隐藏
    bubble.pauseAutoHide()
    vi.advanceTimersByTime(BUBBLE_AUTO_HIDE_MS * 2)
    expect(bubble.visible.value).toBe(true)
    expect(onAutoHide).not.toHaveBeenCalled()

    // 移开鼠标恢复计时 -> 超时自动隐藏并触发 bubble_ignored 回调
    bubble.resumeAutoHide()
    vi.advanceTimersByTime(BUBBLE_AUTO_HIDE_MS)
    expect(bubble.visible.value).toBe(false)
    expect(onAutoHide).toHaveBeenCalledTimes(1)
    expect(onAutoHide.mock.calls[0][0]).toMatchObject({
      characterId: 9,
      interactionId: 'int_9',
      topicTag: 'debug_ts2345'
    })
    delivery.dispose()
  })

  it('suppresses premature processing thinking/ellipsis bubble during screen observation until reply_chunk arrives', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 9,
      modelId: 'default',
      emotion: 'calm'
    })

    const bubble = useLive2DPetBubble()
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      dependencies: { dispatch: machine.dispatch }
    })

    const processingResult = delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt_obs_proc_1',
        ts: '2026-05-24T10:02:00Z',
        batch_count: 1,
        conversation_id: 99,
        character_id: 9,
        request_id: 'req_obs_1',
        display_target: 'live2d',
        source: 'proactive_screen_observation',
        trigger_type: 'screen',
        observation_id: 'obs_10'
      }
    })

    expect(processingResult).toBe('ignored')
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)
    expect(bubble.text.value).toBe('')

    delivery.handleEvent({
      event: 'reply_chunk',
      data: {
        event_id: 'evt_obs_chunk_1',
        request_id: 'req_obs_1',
        character_id: 9,
        conversation_id: 99,
        chunk_index: 0,
        chunk_total: 1,
        chunk_text: '这组单测全绿啦！',
        compact_text: '单测全绿啦！',
        emotion: 'happy',
        display_target: 'live2d',
        source: 'proactive_screen_observation',
        trigger_type: 'screen',
        observation_id: 'obs_10',
        ts: '2026-05-24T10:02:01Z'
      }
    })

    expect(machine.state.phase).toBe('talking')
    expect(bubble.visible.value).toBe(true)
    expect(bubble.text.value).toBe('这组单测全绿啦！')
    delivery.dispose()
  })
})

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

  it('does not let background character SSE events cancel active character thinking watchdog or reaction timer', () => {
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
        event_id: 'evt-p-active',
        ts: '2026-01-01T00:00:00Z',
        batch_count: 1,
        conversation_id: 1,
        character_id: 7,
        request_id: 'req-active',
        display_target: 'live2d'
      }
    })
    expect(machine.state.phase).toBe('thinking')

    // Unrelated background character 99 emits reply_chunk, reply_done, and error
    delivery.handleEvent({
      event: 'reply_chunk',
      data: {
        event_id: 'evt-c-other',
        request_id: 'req-other',
        character_id: 99,
        conversation_id: 2,
        chunk_index: 0,
        chunk_total: 1,
        chunk_text: '后台角色消息',
        emotion: 'happy',
        display_target: 'chat',
        ts: '2026-01-01T00:00:01Z'
      }
    })
    delivery.handleEvent({
      event: 'error',
      data: {
        event_id: 'evt-e-other',
        ts: '2026-01-01T00:00:02Z',
        character_id: 99,
        display_target: 'chat',
        code: 'LLM_ERROR',
        message: 'other character failed'
      }
    })

    // Character 7's watchdog must STILL fire after 5000ms and recover from stuck thinking
    expect(machine.state.phase).toBe('thinking')
    vi.advanceTimersByTime(5000)
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)
    delivery.dispose()
  })
})
