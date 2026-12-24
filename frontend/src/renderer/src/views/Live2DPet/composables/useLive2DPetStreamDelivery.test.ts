import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createLive2DPetStateMachine } from '../live2dPetState'
import { BUBBLE_AUTO_HIDE_MS, useLive2DPetBubble } from './useLive2DPetBubble'
import {
  REPLY_DONE_MICRO_ACTION_DURATION_MS,
  useLive2DPetStreamDelivery
} from './useLive2DPetStreamDelivery'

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

  it('preserves reply_done micro_action with timed decay, attaches interaction_id metadata for text proactive, and isolates chat emotion sync', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 11,
      modelId: 'pixel-dog',
      emotion: 'calm'
    })
    const bubble = useLive2DPetBubble()
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      dependencies: { dispatch: machine.dispatch }
    })

    // 1. Timed text proactive reply_done with interaction_id + micro_action
    delivery.handleEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-proactive-text-1',
        ts: '2026-12-24T11:00:00Z',
        character_id: 11,
        conversation_id: 201,
        merge_history_id: 12,
        assistant_message_ids: [801],
        assistant_messages: [
          {
            id: 801,
            conversation_id: 201,
            sender_type: 2,
            content: '起来伸个懒腰吧！',
            emotion: 'happy',
            created_at: '2026-12-24T11:00:00Z'
          }
        ],
        interaction_id: 'int_text_001',
        bubble_text: '起来伸个懒腰吧！',
        compact_text: '起来伸个懒腰吧！',
        topic_tag: 'periodic_checkin',
        micro_action: 'cheer',
        display_target: 'live2d',
        source: 'system_nudge',
        trigger_type: 'schedule',
        companion_mode: true
      }
    })

    expect(machine.state.phase).toBe('idle')
    expect(machine.state.emotion).toBe('happy')
    expect(machine.state.microAction).toBe('cheer')
    expect(machine.state.reactionSequence).toBe(1)
    expect(bubble.visible.value).toBe(true)
    expect(bubble.metadata.value).toEqual({
      characterId: 11,
      interactionId: 'int_text_001',
      observationId: null,
      proactiveMessageId: 801,
      bubbleText: '起来伸个懒腰吧！',
      compactText: '起来伸个懒腰吧！',
      topicTag: 'periodic_checkin',
      appCategory: null
    })

    // 2. Main-chat reply_done arrives while live2d bubble & micro_action are active:
    //    syncs emotion & emotionSyncSequence WITHOUT hijacking bubble or cancelling micro_action timer!
    const prevEmotionSeq = machine.state.emotionSyncSequence
    delivery.handleEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-chat-bypass-1',
        ts: '2026-12-24T11:00:01Z',
        character_id: 11,
        conversation_id: 101,
        merge_history_id: 33,
        assistant_message_ids: [901],
        assistant_messages: [
          {
            id: 901,
            conversation_id: 101,
            sender_type: 2,
            content: '主聊天回复内容不应该抢占桌宠气泡',
            emotion: 'happy',
            created_at: '2026-12-24T11:00:01Z'
          }
        ],
        display_target: 'chat',
        source: 'user_message'
      }
    })
    expect(machine.state.emotion).toBe('happy')
    expect(machine.state.emotionSyncSequence).toBe(prevEmotionSeq + 1)
    expect(machine.state.microAction).toBe('cheer')
    expect(bubble.text.value).toBe('起来伸个懒腰吧！')

    // 3. After REPLY_DONE_MICRO_ACTION_DURATION_MS, reply_done micro_action auto-clears cleanly
    vi.advanceTimersByTime(REPLY_DONE_MICRO_ACTION_DURATION_MS)
    expect(machine.state.microAction).toBeNull()
    delivery.dispose()
  })

  it('isolates in-flight live2d thinking/watchdog and active live2d micro_action from concurrent main-chat reply_done and error events', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 12,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    const bubble = useLive2DPetBubble()
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      thinkingWatchdogMs: 4000,
      dependencies: { dispatch: machine.dispatch }
    })

    // 1. live2d proactive starts thinking with '...' bubble and watchdog armed
    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-l2d-proc-1',
        ts: '2026-12-24T12:00:00Z',
        batch_count: 1,
        conversation_id: 202,
        character_id: 12,
        request_id: 'req-l2d-1',
        display_target: 'live2d'
      }
    })
    expect(machine.state.phase).toBe('thinking')
    expect(bubble.text.value).toBe('...')

    // Concurrent main-chat reply_done syncs emotion WITHOUT breaking live2d thinking phase or watchdog!
    delivery.handleEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-chat-concurrent-1',
        ts: '2026-12-24T12:00:01Z',
        character_id: 12,
        conversation_id: 102,
        merge_history_id: 10,
        assistant_message_ids: [1001],
        assistant_messages: [
          {
            id: 1001,
            conversation_id: 102,
            sender_type: 2,
            content: '主窗消息',
            emotion: 'happy',
            created_at: '2026-12-24T12:00:01Z'
          }
        ],
        display_target: 'chat'
      }
    })
    expect(machine.state.emotion).toBe('happy')
    expect(machine.state.phase).toBe('thinking')
    expect(bubble.text.value).toBe('...')

    // If live2d stalls, watchdog STILL fires after 4000ms and clears '...' bubble
    vi.advanceTimersByTime(4000)
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)

    // 2. Active live2d reply_done micro_action survives an unrelated main-chat SSE error
    delivery.handleEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-l2d-done-micro',
        ts: '2026-12-24T12:01:00Z',
        character_id: 12,
        conversation_id: 202,
        merge_history_id: 11,
        assistant_message_ids: [1002],
        assistant_messages: [
          {
            id: 1002,
            conversation_id: 202,
            sender_type: 2,
            content: '哼，记得喝水',
            emotion: 'calm',
            created_at: '2026-12-24T12:01:00Z'
          }
        ],
        interaction_id: 'int_cat_micro_1',
        micro_action: 'peek',
        display_target: 'live2d',
        companion_mode: true
      }
    })
    expect(machine.state.microAction).toBe('peek')

    delivery.handleEvent({
      event: 'error',
      data: {
        event_id: 'evt-chat-err-unrelated',
        ts: '2026-12-24T12:01:00Z',
        character_id: 12,
        display_target: 'chat',
        code: 'LLM_ERROR',
        message: 'main chat error'
      }
    })
    expect(machine.state.microAction).toBe('peek')

    vi.advanceTimersByTime(REPLY_DONE_MICRO_ACTION_DURATION_MS)
    expect(machine.state.microAction).toBeNull()
    delivery.dispose()
  })

  it('reset() clears active live2d stream tracking and cancels watchdog, reaction, and error reset timers', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 12,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    const bubble = useLive2DPetBubble()
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      thinkingWatchdogMs: 3000,
      errorResetDelayMs: 2000,
      dependencies: { dispatch: machine.dispatch }
    })

    // 1. In-flight live2d processing + watchdog -> reset() clears stream ownership & watchdog timer
    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-reset-proc-1',
        ts: '2026-12-24T12:10:00Z',
        batch_count: 1,
        conversation_id: 202,
        character_id: 12,
        request_id: 'req-reset-1',
        display_target: 'live2d'
      }
    })
    expect(machine.state.phase).toBe('thinking')
    expect(bubble.text.value).toBe('...')

    delivery.reset()
    bubble.reset()

    // Main-chat processing for the same character must NOT be blocked by stale live2d stream state
    const chatProcResult = delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-reset-chat-proc',
        ts: '2026-12-24T12:10:01Z',
        batch_count: 1,
        conversation_id: 102,
        character_id: 12,
        request_id: 'req-reset-chat',
        display_target: 'chat'
      }
    })
    expect(chatProcResult).toBe('applied')
    expect(machine.state.phase).toBe('thinking')

    // 2. Reaction timer cancelled on reset() must not clear a later reaction prematurely
    delivery.handleEvent({
      event: 'pet_reaction',
      data: {
        event_id: 'evt-reset-react-1',
        ts: '2026-12-24T12:10:02Z',
        character_id: 12,
        interaction_id: 'int_reset_1',
        observation_id: 'obs_reset_1',
        emotion: 'happy',
        micro_action: 'cheer',
        duration_ms: 1500,
        display_target: 'live2d'
      }
    })
    vi.advanceTimersByTime(1000)
    delivery.reset()

    delivery.handleEvent({
      event: 'pet_reaction',
      data: {
        event_id: 'evt-reset-react-2',
        ts: '2026-12-24T12:10:03Z',
        character_id: 12,
        interaction_id: 'int_reset_2',
        observation_id: 'obs_reset_2',
        emotion: 'happy',
        micro_action: 'nod',
        duration_ms: 2400,
        display_target: 'live2d'
      }
    })
    vi.advanceTimersByTime(600)
    expect(machine.state.microAction).toBe('nod')

    // 3. Error reset timer cancelled on reset() must not wipe a subsequent thinking phase
    delivery.handleEvent({
      event: 'error',
      data: {
        event_id: 'evt-reset-err-1',
        ts: '2026-12-24T12:10:04Z',
        character_id: 12,
        display_target: 'live2d',
        code: 'PROACTIVE_ERROR',
        message: '旧错误'
      }
    })
    expect(machine.state.phase).toBe('error')
    vi.advanceTimersByTime(1500)
    delivery.reset()
    bubble.reset()

    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-reset-proc-2',
        ts: '2026-12-24T12:10:06Z',
        batch_count: 1,
        conversation_id: 102,
        character_id: 12,
        request_id: 'req-reset-2',
        display_target: 'chat'
      }
    })
    vi.advanceTimersByTime(1000)
    expect(machine.state.phase).toBe('thinking')

    delivery.dispose()
  })

  it('clears pending ellipsis bubble when pet_reaction interrupts live2d processing, schedules hide for partial chunks, and preserves finished/toast bubbles', () => {
    const machine = createLive2DPetStateMachine()
    machine.dispatch({
      type: 'select-character',
      characterId: 15,
      modelId: 'pixel-dog',
      emotion: 'calm'
    })
    const bubble = useLive2DPetBubble()
    const delivery = useLive2DPetStreamDelivery({
      bubble,
      thinkingWatchdogMs: 10_000,
      dependencies: { dispatch: machine.dispatch }
    })

    // Case A: live2d processing shows '...' with no text yet -> pet_reaction interrupts and clears '...' bubble
    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-int-proc-1',
        ts: '2026-12-24T12:20:00Z',
        batch_count: 1,
        conversation_id: 301,
        character_id: 15,
        request_id: 'req-int-1',
        display_target: 'live2d'
      }
    })
    expect(machine.state.phase).toBe('thinking')
    expect(bubble.visible.value).toBe(true)
    expect(bubble.text.value).toBe('...')

    const reactResult = delivery.handleEvent({
      event: 'pet_reaction',
      data: {
        event_id: 'evt-int-react-1',
        ts: '2026-12-24T12:20:01Z',
        character_id: 15,
        interaction_id: 'int_react_interrupt',
        observation_id: 'obs_react_interrupt',
        emotion: 'happy',
        micro_action: 'peek',
        duration_ms: 2000,
        display_target: 'live2d'
      }
    })
    expect(reactResult).toBe('applied')
    expect(machine.state.phase).toBe('idle')
    expect(machine.state.microAction).toBe('peek')
    expect(bubble.visible.value).toBe(false)
    expect(bubble.text.value).toBe('')

    vi.advanceTimersByTime(2000)
    expect(machine.state.microAction).toBeNull()
    expect(bubble.visible.value).toBe(false)

    // Case B: live2d reply_chunk already streamed partial text -> pet_reaction keeps text readable and schedules auto-hide
    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-int-proc-2',
        ts: '2026-12-24T12:20:10Z',
        batch_count: 1,
        conversation_id: 301,
        character_id: 15,
        request_id: 'req-int-2',
        display_target: 'live2d'
      }
    })
    delivery.handleEvent({
      event: 'reply_chunk',
      data: {
        event_id: 'evt-int-chunk-2',
        request_id: 'req-int-2',
        character_id: 15,
        conversation_id: 301,
        chunk_index: 0,
        chunk_total: 2,
        chunk_text: '先说一半的话',
        emotion: 'happy',
        display_target: 'live2d',
        ts: '2026-12-24T12:20:11Z'
      }
    })
    expect(bubble.hasReplyText()).toBe(true)
    expect(bubble.text.value).toBe('先说一半的话')

    delivery.handleEvent({
      event: 'pet_reaction',
      data: {
        event_id: 'evt-int-react-2',
        ts: '2026-12-24T12:20:12Z',
        character_id: 15,
        interaction_id: 'int_react_chunk',
        observation_id: 'obs_react_chunk',
        emotion: 'happy',
        micro_action: 'nod',
        duration_ms: 1200,
        display_target: 'live2d'
      }
    })
    expect(bubble.visible.value).toBe(true)
    expect(bubble.text.value).toBe('先说一半的话')
    // finishReply() runs immediately on interruption so subsequent streams never concatenate onto stale partial text
    expect(bubble.hasReplyText()).toBe(false)

    // A follow-up screen-observation reply_chunk (which skips processing) replaces cleanly instead of appending
    delivery.handleEvent({
      event: 'reply_chunk',
      data: {
        event_id: 'evt-int-chunk-followup',
        request_id: 'req-int-followup',
        character_id: 15,
        conversation_id: 301,
        chunk_index: 0,
        chunk_total: 1,
        chunk_text: '新的屏幕提醒！',
        emotion: 'happy',
        display_target: 'live2d',
        source: 'proactive_screen_observation',
        observation_id: 'obs_followup',
        ts: '2026-12-24T12:20:13Z'
      }
    })
    expect(bubble.text.value).toBe('新的屏幕提醒！')

    // And interrupting that chunk again still auto-hides cleanly after BUBBLE_AUTO_HIDE_MS
    delivery.handleEvent({
      event: 'pet_reaction',
      data: {
        event_id: 'evt-int-react-2b',
        ts: '2026-12-24T12:20:14Z',
        character_id: 15,
        interaction_id: 'int_react_chunk_2',
        observation_id: 'obs_react_chunk_2',
        emotion: 'happy',
        micro_action: 'nod',
        duration_ms: 1200,
        display_target: 'live2d'
      }
    })
    expect(bubble.visible.value).toBe(true)
    expect(bubble.hasReplyText()).toBe(false)

    // A subsequent reply_done WITHOUT bubble_text replaces the interrupted partial bubble instead of sticking on old text
    delivery.handleEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-int-done-no-bubble-text',
        ts: '2026-12-24T12:20:15Z',
        character_id: 15,
        conversation_id: 301,
        merge_history_id: 2,
        assistant_message_ids: [1500],
        assistant_messages: [
          {
            id: 1500,
            conversation_id: 301,
            sender_type: 2,
            content: '完整的新消息内容',
            emotion: 'happy',
            created_at: '2026-12-24T12:20:15Z'
          }
        ],
        interaction_id: 'int_done_after_interrupt',
        display_target: 'live2d',
        companion_mode: true
      }
    })
    expect(bubble.visible.value).toBe(true)
    expect(bubble.text.value).toBe('完整的新消息内容')

    vi.advanceTimersByTime(BUBBLE_AUTO_HIDE_MS)
    expect(bubble.visible.value).toBe(false)
    expect(bubble.hasReplyText()).toBe(false)

    // Case C: Finished proactive bubble (no live2d stream in flight) is NOT wiped out by pet_reaction
    delivery.handleEvent({
      event: 'reply_done',
      data: {
        event_id: 'evt-int-done-3',
        ts: '2026-12-24T12:21:00Z',
        character_id: 15,
        conversation_id: 301,
        merge_history_id: 1,
        assistant_message_ids: [1501],
        assistant_messages: [
          {
            id: 1501,
            conversation_id: 301,
            sender_type: 2,
            content: '记得喝口水哦！',
            emotion: 'happy',
            created_at: '2026-12-24T12:21:00Z'
          }
        ],
        interaction_id: 'int_done_3',
        display_target: 'live2d',
        companion_mode: true
      }
    })
    vi.advanceTimersByTime(1000)
    delivery.handleEvent({
      event: 'pet_reaction',
      data: {
        event_id: 'evt-int-react-3',
        ts: '2026-12-24T12:21:01Z',
        character_id: 15,
        interaction_id: 'int_react_3',
        observation_id: 'obs_react_3',
        emotion: 'happy',
        micro_action: 'cheer',
        duration_ms: 1200,
        display_target: 'live2d'
      }
    })
    expect(bubble.visible.value).toBe(true)
    expect(bubble.text.value).toBe('记得喝口水哦！')

    // Case D: Unrelated non-ellipsis status toast shown while live2d processing is in flight is NOT cleared by pet_reaction
    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-int-proc-4',
        ts: '2026-12-24T12:22:00Z',
        batch_count: 1,
        conversation_id: 301,
        character_id: 15,
        request_id: 'req-int-4',
        display_target: 'live2d'
      }
    })
    bubble.show('已发送，正在等待回复…', 'normal', 4000)
    delivery.handleEvent({
      event: 'pet_reaction',
      data: {
        event_id: 'evt-int-react-4',
        ts: '2026-12-24T12:22:01Z',
        character_id: 15,
        interaction_id: 'int_react_4',
        observation_id: 'obs_react_4',
        emotion: 'happy',
        micro_action: 'nod',
        duration_ms: 1200,
        display_target: 'live2d'
      }
    })
    expect(bubble.visible.value).toBe(true)
    expect(bubble.text.value).toBe('已发送，正在等待回复…')

    // Case E: Whitespace-only live2d reply_chunk after processing must NOT disarm thinking watchdog while '...' remains
    bubble.reset()
    delivery.handleEvent({
      event: 'processing',
      data: {
        event_id: 'evt-int-proc-5',
        ts: '2026-12-24T12:23:00Z',
        batch_count: 1,
        conversation_id: 301,
        character_id: 15,
        request_id: 'req-int-5',
        display_target: 'live2d'
      }
    })
    delivery.handleEvent({
      event: 'reply_chunk',
      data: {
        event_id: 'evt-int-chunk-ws',
        request_id: 'req-int-5',
        character_id: 15,
        conversation_id: 301,
        chunk_index: 0,
        chunk_total: 2,
        chunk_text: '   ',
        emotion: 'calm',
        display_target: 'live2d',
        ts: '2026-12-24T12:23:01Z'
      }
    })
    expect(bubble.text.value).toBe('...')
    vi.advanceTimersByTime(10_000)
    expect(machine.state.phase).toBe('idle')
    expect(bubble.visible.value).toBe(false)

    // Case F: Concurrent main-chat error must NOT wipe an active live2d error animation before errorResetDelayMs
    delivery.handleEvent({
      event: 'error',
      data: {
        event_id: 'evt-l2d-err-active',
        ts: '2026-12-24T12:24:00Z',
        character_id: 15,
        display_target: 'live2d',
        code: 'PROACTIVE_ERROR',
        message: '桌宠出错啦'
      }
    })
    expect(machine.state.phase).toBe('error')
    delivery.handleEvent({
      event: 'error',
      data: {
        event_id: 'evt-chat-err-concurrent',
        ts: '2026-12-24T12:24:01Z',
        character_id: 15,
        display_target: 'chat',
        code: 'LLM_ERROR',
        message: '主聊天出错'
      }
    })
    expect(machine.state.phase).toBe('error')
    vi.advanceTimersByTime(BUBBLE_AUTO_HIDE_MS)
    expect(machine.state.phase).toBe('idle')

    delivery.dispose()
  })
})
