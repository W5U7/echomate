// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import {
  computePixelInteractiveBounds,
  computePixelPetLayout
} from '@renderer/pet/pixel/pixelPetHitMask'
import type { PetInteractionEvent, PetInteractiveBounds } from '@renderer/pet/rendererContract'
import type { ChatStreamEventName } from '@renderer/types/chatStreamContract'
import type { Live2DPetCommand, Live2DPetSyncSnapshot } from '@shared/electronIpcContract'
import { resolvePetRenderTarget, type PixelPetStyle } from '@shared/petRendererContract'

const sendConversationMessageMock = vi.fn()
const getCharacterDetailMock = vi.fn()
const updateCharacterMock = vi.fn()
const triggerManualProactiveMock = vi.fn().mockResolvedValue({ status: 'queued' })
const reportFeedbackMock = vi.fn().mockResolvedValue(undefined)
const observeNowMock = vi.fn().mockResolvedValue({ status: 'queued' })
const getCompanionBondMock = vi.fn().mockResolvedValue({
  pet_affinity: 0.2,
  play_count: 0,
  bounce_count: 0,
  mood_stance: 'neutral',
  cool_down_until: null
})
const syncCompanionBondMock = vi.fn().mockResolvedValue({
  pet_affinity: 0.4,
  play_count: 1,
  bounce_count: 1,
  mood_stance: 'playful',
  cool_down_until: null
})

vi.mock('@renderer/services/characterService', () => ({
  getCharacterDetail: (...args: unknown[]) => getCharacterDetailMock(...args),
  updateCharacter: (...args: unknown[]) => updateCharacterMock(...args)
}))

vi.mock('@renderer/services/conversationService', () => ({
  sendConversationMessageByCharacter: (...args: unknown[]) => sendConversationMessageMock(...args)
}))

vi.mock('@renderer/services/companionBondService', () => ({
  getLive2DCompanionBondByCharacter: (...args: unknown[]) => getCompanionBondMock(...args),
  syncLive2DCompanionBondByCharacter: (...args: unknown[]) => syncCompanionBondMock(...args)
}))

vi.mock('@renderer/services/live2dProactiveService', () => ({
  triggerLive2DProactiveMessageByCharacter: (...args: unknown[]) =>
    triggerManualProactiveMock(...args)
}))

vi.mock('@renderer/services/screenObservationService', () => ({
  reportLive2DProactiveFeedbackByCharacter: (...args: unknown[]) => reportFeedbackMock(...args)
}))

vi.mock('./application/proactiveScheduler', () => ({
  createLive2DProactiveScheduler: () => ({
    start: vi.fn(),
    stop: vi.fn(),
    setCharacter: vi.fn(),
    setSystemPowerPaused: vi.fn(),
    handleCharacterConfigChanged: vi.fn(),
    observeNow: (...args: unknown[]) => observeNowMock(...args)
  })
}))

vi.mock('./live2dPetEmotionHydration', () => ({
  loadLatestAssistantEmotion: vi.fn().mockResolvedValue(null)
}))

import Live2DPet from './index.vue'

describe('Live2DPet desktop style-switch and character-switch wiring', () => {
  const layout = computePixelPetLayout(360, 520, 'pet')
  const interactionEvents: PetInteractionEvent[] = []
  let commandHandler: ((command: Live2DPetCommand) => void) | null = null

  const PixelPetStageStub = defineComponent({
    name: 'PixelPetStage',
    props: {
      modelId: { type: String, default: 'default' },
      rendererPreferences: { type: Object, default: () => ({}) },
      activity: { type: String, default: 'idle' },
      emotion: { type: String, default: 'calm' },
      microAction: { type: String, default: null },
      reactionSequence: { type: Number, default: 0 },
      emotionSyncSequence: { type: Number, default: 0 },
      talkingSequence: { type: Number, default: 0 },
      characterKey: { type: String, default: null },
      powerPaused: { type: Boolean, default: false },
      variant: { type: String, default: 'pet' }
    },
    emits: ['bubble-anchor-change'],
    setup(props, { expose }) {
      const resolveStyle = (): PixelPetStyle =>
        resolvePetRenderTarget(props.modelId as 'default', {
          preferences: props.rendererPreferences
        }).pixelStyle

      const getInteractiveBounds = (): PetInteractiveBounds => {
        const style = resolveStyle()
        return computePixelInteractiveBounds(
          layout,
          getPixelPetManifest(style).silhouetteByFrame.normal_0,
          0
        )
      }

      expose({
        hitTest: () => true,
        getInteractiveBounds,
        getBubbleAnchor: () => ({ centerXRatio: 0.5, headTopPx: 140, maxBubbleBottomPx: 132 }),
        handleInteraction: (event: PetInteractionEvent) => {
          interactionEvents.push(event)
        }
      })
      return () => h('div', { class: 'pixel-pet-stage-stub' })
    }
  })

  const StubElementComponent = {
    template: '<div />',
    methods: {
      getElement: () => null,
      focus: () => undefined,
      clear: () => undefined
    }
  }

  beforeEach(() => {
    interactionEvents.length = 0
    commandHandler = null
    reportFeedbackMock.mockClear()
    triggerManualProactiveMock.mockReset()
    triggerManualProactiveMock.mockResolvedValue({ status: 'queued' })

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        live2dPet: {
          getSyncSnapshot: vi.fn().mockResolvedValue({
            visible: true,
            alwaysOnTop: true,
            gravityEnabled: false,
            scaleMultiplier: 1,
            context: { characterId: 1, modelId: 'pixel-dog', emotion: 'calm' },
            rendererPreferences: {
              defaultPixelStyle: 'dog',
              pixelStyleOverride: null
            }
          }),
          onCommand: vi.fn((cb: (command: Live2DPetCommand) => void) => {
            commandHandler = cb
            return () => {
              commandHandler = null
            }
          }),
          onStateSync: vi.fn().mockReturnValue(() => undefined),
          setIgnoreMouseEvents: vi.fn(),
          startDrag: vi.fn(),
          moveDrag: vi.fn(),
          endDrag: vi.fn(),
          showContextMenu: vi.fn(),
          openChat: vi.fn(),
          openMainChat: vi.fn()
        },
        chatStream: {
          onEvent: vi.fn().mockReturnValue(() => undefined)
        }
      }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('resets poke combo on style override and character switch', async () => {
    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          Live2DPetBubble: StubElementComponent,
          Live2DPetQuickReply: StubElementComponent
        }
      }
    })

    // Wait for initializePetRuntime snapshot to apply ('pixel-dog', characterId=1)
    await Promise.resolve()
    await nextTick()

    const hitLayer = wrapper.find('.pet-hit-layer')
    let pointerSeq = 1
    const tapPet = async (): Promise<void> => {
      const pointerId = pointerSeq++
      const down = new MouseEvent('pointerdown', {
        button: 0,
        clientX: 180,
        clientY: 320,
        screenX: 180,
        screenY: 320,
        bubbles: true
      }) as PointerEvent
      Object.defineProperty(down, 'pointerId', { value: pointerId })
      hitLayer.element.dispatchEvent(down)

      const up = new MouseEvent('pointerup', {
        button: 0,
        clientX: 180,
        clientY: 320,
        screenX: 180,
        screenY: 320
      }) as PointerEvent
      Object.defineProperty(up, 'pointerId', { value: pointerId })
      window.dispatchEvent(up)
      await nextTick()
    }

    // Two taps on dog -> comboCount 1, 2
    await tapPet()
    await tapPet()
    expect(interactionEvents.filter((e) => e.type === 'poke')).toEqual([
      { type: 'poke', comboCount: 1 },
      { type: 'poke', comboCount: 2 }
    ])

    // Context menu switches renderer override to cat -> combo resets synchronously to 1
    commandHandler?.({
      type: 'set-renderer-preference',
      preferences: {
        defaultPixelStyle: 'dog',
        pixelStyleOverride: 'cat'
      }
    })
    interactionEvents.length = 0

    await tapPet()
    expect(interactionEvents.filter((e) => e.type === 'poke')).toEqual([
      { type: 'poke', comboCount: 1 }
    ])

    // Switching to a different character with the SAME effective style ('cat') also resets combo
    commandHandler?.({
      type: 'select-character',
      characterId: 2,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    interactionEvents.length = 0

    await tapPet()
    expect(interactionEvents.filter((e) => e.type === 'poke')).toEqual([
      { type: 'poke', comboCount: 1 }
    ])

    wrapper.unmount()
  })

  it('propagates characterKey, system-power-state powerPaused, and dynamic bubble-anchor-change events', async () => {
    const BubbleInspectStub = {
      props: ['maxBottomPx'],
      template:
        '<div class="bubble-inspect-stub" :data-max-bottom="String(maxBottomPx ?? \'\')" />',
      methods: {
        getElement: () => null
      }
    }

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          Live2DPetBubble: BubbleInspectStub,
          Live2DPetQuickReply: StubElementComponent
        }
      }
    })

    await Promise.resolve()
    await nextTick()

    const stage = wrapper.findComponent(PixelPetStageStub)
    expect(stage.props('characterKey')).toBe('1')
    expect(stage.props('powerPaused')).toBe(false)

    // System power suspension propagates to PixelPetStage
    commandHandler?.({ type: 'system-power-state', paused: true })
    await nextTick()
    expect(stage.props('powerPaused')).toBe(true)

    commandHandler?.({ type: 'system-power-state', paused: false })
    await nextTick()
    expect(stage.props('powerPaused')).toBe(false)

    // Switching character updates characterKey even when effective pixelStyle stays identical
    commandHandler?.({
      type: 'select-character',
      characterId: 99,
      modelId: 'pixel-dog',
      emotion: 'calm'
    })
    await nextTick()
    expect(stage.props('characterKey')).toBe('99')

    // Dynamic bubble-anchor-change updates bubble maxBottomPx live
    stage.vm.$emit('bubble-anchor-change', {
      centerXRatio: 0.5,
      headTopPx: 210,
      maxBubbleBottomPx: 202
    })
    await nextTick()
    expect(wrapper.find('.bubble-inspect-stub').attributes('data-max-bottom')).toBe('202')

    wrapper.unmount()
  })

  it('queues pre-init toggle-quick-reply until sync snapshot resolves and closes quick reply when pet hides', async () => {
    const hooks: {
      resolveSnapshot: ((value: Live2DPetSyncSnapshot) => void) | null
      stateSyncHandler: ((snapshot: Live2DPetSyncSnapshot) => void) | null
    } = {
      resolveSnapshot: null,
      stateSyncHandler: null
    }

    const QuickReplyInspectStub = {
      props: ['visible', 'sending'],
      template: '<div class="quick-reply-stub" :data-visible="String(visible)" />',
      methods: {
        getElement: () => null,
        focus: vi.fn(),
        clear: vi.fn()
      }
    }

    vi.mocked(window.api.live2dPet.getSyncSnapshot).mockImplementationOnce(
      () =>
        new Promise<Live2DPetSyncSnapshot>((resolve) => {
          hooks.resolveSnapshot = resolve
        })
    )
    vi.mocked(window.api.live2dPet.onStateSync).mockImplementationOnce((cb) => {
      hooks.stateSyncHandler = cb
      return () => {
        hooks.stateSyncHandler = null
      }
    })

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          Live2DPetBubble: StubElementComponent,
          Live2DPetQuickReply: QuickReplyInspectStub
        }
      }
    })

    // toggle-quick-reply arrives BEFORE getSyncSnapshot() resolves
    commandHandler?.({ type: 'toggle-quick-reply' })
    await nextTick()
    expect(wrapper.find('.quick-reply-stub').attributes('data-visible')).toBe('false')

    const snapshot: Live2DPetSyncSnapshot = {
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 1, modelId: 'pixel-dog', emotion: 'calm' },
      rendererPreferences: {
        defaultPixelStyle: 'dog',
        pixelStyleOverride: null
      },
      screenObservationPaused: false
    }

    // Once getSyncSnapshot() resolves, queued toggle opens quick reply
    hooks.resolveSnapshot?.(snapshot)
    await Promise.resolve()
    await nextTick()
    expect(wrapper.find('.quick-reply-stub').attributes('data-visible')).toBe('true')

    // Hiding pet window via stateSync closes quick reply so next Alt+Space opens it cleanly
    hooks.stateSyncHandler?.({ ...snapshot, visible: false })
    await nextTick()
    expect(wrapper.find('.quick-reply-stub').attributes('data-visible')).toBe('false')

    wrapper.unmount()
  })

  it('does not open main chat when clicking non-interactive loading or error bubbles via pointerup', async () => {
    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = {
      streamHandler: null
    }
    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })

    const bubbleRect = {
      left: 20,
      top: 10,
      right: 260,
      bottom: 80,
      width: 240,
      height: 70,
      x: 20,
      y: 10,
      toJSON: () => ({})
    } as DOMRect

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          Live2DPetQuickReply: StubElementComponent
        }
      }
    })

    await Promise.resolve()
    await nextTick()

    const clickBubbleAt = async (pointerId: number): Promise<void> => {
      const bubbleNode = wrapper.find('.pet-bubble')
      expect(bubbleNode.exists()).toBe(true)
      vi.spyOn(bubbleNode.element, 'getBoundingClientRect').mockReturnValue(bubbleRect)

      const down = new MouseEvent('pointerdown', {
        button: 0,
        clientX: 100,
        clientY: 40,
        screenX: 100,
        screenY: 40,
        bubbles: true
      }) as PointerEvent
      Object.defineProperty(down, 'pointerId', { value: pointerId })
      bubbleNode.element.dispatchEvent(down)

      const up = new MouseEvent('pointerup', {
        button: 0,
        clientX: 100,
        clientY: 40,
        screenX: 100,
        screenY: 40
      }) as PointerEvent
      Object.defineProperty(up, 'pointerId', { value: pointerId })
      window.dispatchEvent(up)
      await nextTick()
    }

    // 1. Trigger loading '...' bubble via processing SSE event
    hooks.streamHandler?.(
      'processing',
      JSON.stringify({
        event_id: 'evt-p-load',
        ts: '2026-12-24T10:00:00Z',
        batch_count: 1,
        conversation_id: 1,
        character_id: 1,
        request_id: 'req-load',
        display_target: 'live2d'
      })
    )
    await nextTick()
    await clickBubbleAt(10)
    expect(window.api.live2dPet.openChat).not.toHaveBeenCalled()
    expect(window.api.live2dPet.openMainChat).not.toHaveBeenCalled()

    // 2. Trigger error bubble via error SSE event
    hooks.streamHandler?.(
      'error',
      JSON.stringify({
        event_id: 'evt-e-non-interactive',
        ts: '2026-12-24T10:00:01Z',
        character_id: 1,
        display_target: 'live2d',
        code: 'LLM_ERROR',
        message: '连接失败，请稍后重试'
      })
    )
    await nextTick()
    await clickBubbleAt(11)
    expect(window.api.live2dPet.openChat).not.toHaveBeenCalled()
    expect(window.api.live2dPet.openMainChat).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('discards stale quick reply after character switch and auto-hides non-live2d quick reply bubbles', async () => {
    vi.useFakeTimers()
    sendConversationMessageMock.mockReset()

    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
      resolveFirstSend: (() => void) | null
    } = {
      streamHandler: null,
      resolveFirstSend: null
    }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })

    sendConversationMessageMock
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            hooks.resolveFirstSend = resolve
          })
      )
      .mockResolvedValueOnce(undefined)

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub
        }
      }
    })

    await Promise.resolve()
    await nextTick()

    // 1. Open quick reply for character 1 and submit, then switch to character 2 mid-flight
    commandHandler?.({ type: 'toggle-quick-reply' })
    await nextTick()
    const input = wrapper.find('input.quick-reply-input')
    await input.setValue('发给角色1')
    await wrapper.find('form.quick-reply-hud').trigger('submit')
    await nextTick()

    commandHandler?.({
      type: 'select-character',
      characterId: 2,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    await nextTick()

    hooks.resolveFirstSend?.()
    await Promise.resolve()
    await nextTick()
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)

    // 2. Submit quick reply for character 2 and receive non-live2d reply_done -> bubble auto-hides
    commandHandler?.({ type: 'toggle-quick-reply' })
    await nextTick()
    await wrapper.find('input.quick-reply-input').setValue('发给角色2')
    await wrapper.find('form.quick-reply-hud').trigger('submit')
    await Promise.resolve()
    await nextTick()

    hooks.streamHandler?.(
      'reply_done',
      JSON.stringify({
        event_id: 'evt-qr-reply',
        ts: '2026-12-24T10:05:00Z',
        character_id: 2,
        conversation_id: 22,
        merge_history_id: 1,
        display_target: 'chat',
        assistant_message_ids: [301],
        assistant_messages: [
          {
            id: 301,
            conversation_id: 22,
            sender_type: 2,
            content: '收到啦！',
            emotion: 'happy',
            created_at: '2026-12-24T10:05:00Z'
          }
        ]
      })
    )
    await nextTick()
    expect(wrapper.find('.pet-bubble').exists()).toBe(true)

    await vi.advanceTimersByTimeAsync(5300)
    await nextTick()
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)

    // 3. Malformed reply_done payload does not throw unhandled errors
    expect(() =>
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-qr-bad',
          ts: '2026-12-24T10:05:05Z',
          character_id: 2,
          conversation_id: 22,
          merge_history_id: 2,
          assistant_message_ids: [302],
          assistant_messages: [null]
        })
      )
    ).not.toThrow()

    wrapper.unmount()
    vi.useRealTimers()
  })

  it('reports bubble_positive (not bubble_ignored) on dog playful pokes 1..3, dismisses on 4th angry poke, and wires QuickReply anchor + main-chat emotion sync', async () => {
    vi.useFakeTimers()
    sendConversationMessageMock.mockReset().mockResolvedValue(undefined)

    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { streamHandler: null }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub
        }
      }
    })
    await Promise.resolve()
    await nextTick()

    const hitLayer = wrapper.find('.pet-hit-layer')
    let pointerSeq = 100
    const tapPet = async (): Promise<void> => {
      const pointerId = pointerSeq++
      const down = new MouseEvent('pointerdown', {
        button: 0,
        clientX: 180,
        clientY: 320,
        screenX: 180,
        screenY: 320,
        bubbles: true
      }) as PointerEvent
      Object.defineProperty(down, 'pointerId', { value: pointerId })
      hitLayer.element.dispatchEvent(down)

      const up = new MouseEvent('pointerup', {
        button: 0,
        clientX: 180,
        clientY: 320,
        screenX: 180,
        screenY: 320
      }) as PointerEvent
      Object.defineProperty(up, 'pointerId', { value: pointerId })
      window.dispatchEvent(up)
      await nextTick()
    }

    // 1. Dog proactive bubble arrives with interaction_id
    hooks.streamHandler?.(
      'reply_done',
      JSON.stringify({
        event_id: 'evt-dog-proactive-1',
        ts: '2026-12-24T12:00:00Z',
        character_id: 1,
        conversation_id: 11,
        merge_history_id: 10,
        assistant_message_ids: [401],
        assistant_messages: [
          {
            id: 401,
            conversation_id: 11,
            sender_type: 2,
            content: '汪！要一起散步吗？',
            emotion: 'happy',
            created_at: '2026-12-24T12:00:00Z'
          }
        ],
        interaction_id: 'int_dog_play_1',
        topic_tag: 'walk_break',
        display_target: 'live2d',
        source: 'system_nudge',
        companion_mode: true
      })
    )
    await nextTick()
    expect(wrapper.find('.pet-bubble').exists()).toBe(true)

    // Playful pokes 1..3 on dog report bubble_positive ONCE (deduped) and suppress bubble_ignored on auto-hide
    await tapPet()
    await tapPet()
    await tapPet()
    expect(reportFeedbackMock).toHaveBeenCalledTimes(1)
    expect(reportFeedbackMock).toHaveBeenCalledWith(1, {
      interaction_id: 'int_dog_play_1',
      observation_id: null,
      signal_type: 'bubble_positive',
      topic_tag: 'walk_break',
      app_category: null
    })

    await vi.advanceTimersByTimeAsync(6000)
    await nextTick()
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)
    expect(reportFeedbackMock).toHaveBeenCalledTimes(1) // NO false bubble_ignored!

    // 2. Second proactive bubble: 4th consecutive poke on dog enters poke_flustered -> closes bubble with bubble_dismiss
    reportFeedbackMock.mockClear()
    hooks.streamHandler?.(
      'reply_done',
      JSON.stringify({
        event_id: 'evt-dog-proactive-2',
        ts: '2026-12-24T12:00:10Z',
        character_id: 1,
        conversation_id: 11,
        merge_history_id: 11,
        assistant_message_ids: [402],
        assistant_messages: [
          {
            id: 402,
            conversation_id: 11,
            sender_type: 2,
            content: '再来玩接球呀！',
            emotion: 'happy',
            created_at: '2026-12-24T12:00:10Z'
          }
        ],
        interaction_id: 'int_dog_play_2',
        topic_tag: 'fetch_game',
        display_target: 'live2d',
        source: 'system_nudge',
        companion_mode: true
      })
    )
    await nextTick()
    await tapPet()
    await tapPet()
    await tapPet()
    await tapPet()
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)
    expect(reportFeedbackMock).toHaveBeenLastCalledWith(1, {
      interaction_id: 'int_dog_play_2',
      observation_id: null,
      signal_type: 'bubble_dismiss',
      topic_tag: 'fetch_game',
      app_category: null
    })

    // 3. Main-chat reply_done syncs emotion & emotionSyncSequence to PixelPetStage without showing pet bubble
    const stage = wrapper.findComponent(PixelPetStageStub)
    const prevEmotionSyncSeq = Number(stage.props('emotionSyncSequence'))
    hooks.streamHandler?.(
      'reply_done',
      JSON.stringify({
        event_id: 'evt-main-chat-happy',
        ts: '2026-12-24T12:01:00Z',
        character_id: 1,
        conversation_id: 10,
        merge_history_id: 50,
        assistant_message_ids: [501],
        assistant_messages: [
          {
            id: 501,
            conversation_id: 10,
            sender_type: 2,
            content: '夸得我尾巴都要摇飞啦！',
            emotion: 'happy',
            created_at: '2026-12-24T12:01:00Z'
          }
        ],
        display_target: 'chat'
      })
    )
    await nextTick()
    expect(stage.props('emotion')).toBe('happy')
    expect(Number(stage.props('emotionSyncSequence'))).toBe(prevEmotionSyncSeq + 1)
    expect(wrapper.find('.pet-bubble').exists()).toBe(false)

    // 4. QuickReply reply_done attaches safe ProactiveContextAnchor (proactiveMessageId=null) for main chat handoff
    reportFeedbackMock.mockClear()
    commandHandler?.({ type: 'toggle-quick-reply' })
    await nextTick()
    await wrapper.find('input.quick-reply-input').setValue('晚饭吃什么？')
    await wrapper.find('form.quick-reply-hud').trigger('submit')
    await Promise.resolve()
    await nextTick()

    hooks.streamHandler?.(
      'reply_done',
      JSON.stringify({
        event_id: 'evt-qr-anchor',
        ts: '2026-12-24T12:02:00Z',
        character_id: 1,
        conversation_id: 10,
        merge_history_id: 51,
        assistant_message_ids: [502],
        assistant_messages: [
          {
            id: 502,
            conversation_id: 10,
            sender_type: 2,
            content: '今晚吃热乎乎的番茄鸡蛋面吧！',
            emotion: 'happy',
            created_at: '2026-12-24T12:02:00Z'
          }
        ],
        display_target: 'chat'
      })
    )
    await nextTick()
    const qrBubble = wrapper.find('.pet-bubble')
    expect(qrBubble.exists()).toBe(true)
    await qrBubble.trigger('click')
    expect(window.api.live2dPet.openMainChat).toHaveBeenCalledWith({
      characterId: 1,
      proactiveMessageId: null,
      observationId: null,
      interactionId: null,
      bubbleText: '今晚吃热乎乎的番茄鸡蛋面吧！',
      topicTag: 'quick_reply',
      appCategory: null
    })
    expect(reportFeedbackMock).not.toHaveBeenCalled()

    wrapper.unmount()
    vi.useRealTimers()
  })

  it('disambiguates QuickReply by request_id, collapses multiline compactText, surfaces QuickReply SSE errors, and gates sulking cat/slime via real PixelPetStage', async () => {
    vi.useFakeTimers()
    sendConversationMessageMock.mockReset()
    reportFeedbackMock.mockClear()

    // Mock Canvas2D so REAL PixelPetStage + SpeciesStateMachine mounts cleanly in jsdom
    const origGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      imageSmoothingEnabled: false,
      fillStyle: '#000000',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(64 * 64 * 4) }))
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext

    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { streamHandler: null }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })
    vi.mocked(window.api.live2dPet.getSyncSnapshot).mockResolvedValueOnce({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 5, modelId: 'pixel-slime', emotion: 'calm' },
      rendererPreferences: {
        defaultPixelStyle: 'slime',
        pixelStyleOverride: null
      },
      screenObservationPaused: false
    })

    // Mount with REAL PixelPetStage (NO PixelPetStage stub!)
    const wrapper = mount(Live2DPet)
    try {
      await Promise.resolve()
      await nextTick()

      // 1. Real PixelPetStage slime rapid pokes -> poke_pancake_burst returns neutral sentiment (must NOT dismiss bubble!)
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-slime-proactive-1',
          ts: '2026-12-24T13:00:00Z',
          character_id: 5,
          conversation_id: 55,
          merge_history_id: 1,
          assistant_message_ids: [701],
          assistant_messages: [
            {
              id: 701,
              conversation_id: 55,
              sender_type: 2,
              content: '啵唧！来捏捏我解压吧~',
              emotion: 'happy',
              created_at: '2026-12-24T13:00:00Z'
            }
          ],
          interaction_id: 'int_slime_1',
          display_target: 'live2d',
          companion_mode: true
        })
      )
      await nextTick()
      expect(wrapper.find('.pet-bubble').exists()).toBe(true)

      const hitLayer = wrapper.find('.pet-hit-layer')
      const stageVm = wrapper.findComponent({ name: 'PixelPetStage' }).vm as unknown as {
        hitTest: (x: number, y: number) => boolean
        getInteractiveBounds: () => PetInteractiveBounds
      }
      const bounds = stageVm.getInteractiveBounds()
      const cx = Math.round((bounds.left + bounds.right) / 2)
      const cy = Math.round((bounds.top + bounds.bottom) / 2)
      let pointerIdSeq = 500
      for (let i = 0; i < 4; i += 1) {
        const pid = pointerIdSeq++
        const down = new MouseEvent('pointerdown', {
          button: 0,
          clientX: cx,
          clientY: cy,
          screenX: cx,
          screenY: cy,
          bubbles: true
        }) as PointerEvent
        Object.defineProperty(down, 'pointerId', { value: pid })
        hitLayer.element.dispatchEvent(down)
        const up = new MouseEvent('pointerup', {
          button: 0,
          clientX: cx,
          clientY: cy,
          screenX: cx,
          screenY: cy
        }) as PointerEvent
        Object.defineProperty(up, 'pointerId', { value: pid })
        window.dispatchEvent(up)
        await nextTick()
      }
      // Slime burst is neutral (never negative anger), so bubble remains visible and NO bubble_dismiss is sent
      expect(wrapper.find('.pet-bubble').exists()).toBe(true)
      expect(reportFeedbackMock).not.toHaveBeenCalled()

      // 2. QuickReply request_id disambiguation + multiline compactText collapse
      sendConversationMessageMock.mockResolvedValueOnce({ request_id: 'req-qr-2' })
      commandHandler?.({ type: 'toggle-quick-reply' })
      await nextTick()
      await wrapper.find('input.quick-reply-input').setValue('今晚吃啥')
      await wrapper.find('form.quick-reply-hud').trigger('submit')
      await Promise.resolve()
      await nextTick()

      // Earlier unrelated main-chat reply_done ('req-chat-1') must NOT hijack QuickReply bubble
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-chat-old',
          request_id: 'req-chat-1',
          request_ids: ['req-chat-1'],
          ts: '2026-12-24T13:01:00Z',
          character_id: 5,
          conversation_id: 50,
          merge_history_id: 2,
          assistant_message_ids: [702],
          assistant_messages: [
            {
              id: 702,
              conversation_id: 50,
              sender_type: 2,
              content: '旧主窗消息不应抢占快捷回复',
              emotion: 'calm',
              created_at: '2026-12-24T13:01:00Z'
            }
          ],
          display_target: 'chat'
        })
      )
      await nextTick()
      expect(wrapper.find('.pet-bubble').text()).not.toContain('旧主窗消息')

      // Matching QuickReply reply_done ('req-qr-2') displays multiline reply with single-line compactText
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-qr-match',
          request_id: 'req-qr-2',
          request_ids: ['req-qr-2'],
          ts: '2026-12-24T13:01:02Z',
          character_id: 5,
          conversation_id: 50,
          merge_history_id: 3,
          assistant_message_ids: [703],
          assistant_messages: [
            {
              id: 703,
              conversation_id: 50,
              sender_type: 2,
              content: '第一行\n\n第二行去吃火锅吧！',
              emotion: 'happy',
              created_at: '2026-12-24T13:01:02Z'
            }
          ],
          display_target: 'chat'
        })
      )
      await nextTick()
      expect(wrapper.find('.pet-bubble').text()).toContain('第一行')

      // 3. QuickReply SSE error surfaces clearly to user as error bubble
      sendConversationMessageMock.mockResolvedValueOnce({ request_id: 'req-qr-err' })
      commandHandler?.({ type: 'toggle-quick-reply' })
      await nextTick()
      await wrapper.find('input.quick-reply-input').setValue('会失败的消息')
      await wrapper.find('form.quick-reply-hud').trigger('submit')
      await Promise.resolve()
      await nextTick()

      hooks.streamHandler?.(
        'error',
        JSON.stringify({
          event_id: 'evt-qr-err',
          request_id: 'req-qr-err',
          request_ids: ['req-qr-err'],
          ts: '2026-12-24T13:02:00Z',
          character_id: 5,
          display_target: 'chat',
          code: 'LLM_ERROR',
          message: '模型暂时超时'
        })
      )
      await nextTick()
      const errBubble = wrapper.find('.pet-bubble')
      expect(errBubble.exists()).toBe(true)
      expect(errBubble.classes()).toContain('is-error')
      expect(errBubble.text()).toContain('模型暂时超时')

      // 4. Real PixelPetStage sulking cat (cat_ignore_turnaway): brief headpat (<600ms) returns handled=false and MUST NOT report bubble_positive
      reportFeedbackMock.mockClear()
      commandHandler?.({
        type: 'select-character',
        characterId: 6,
        modelId: 'pixel-cat',
        emotion: 'calm'
      })
      await nextTick()

      const catBounds = stageVm.getInteractiveBounds()
      const catCx = Math.round((catBounds.left + catBounds.right) / 2)
      const catCy = Math.round((catBounds.top + catBounds.bottom) / 2)
      // Two pokes on cat trigger poke_hiss (1400ms) -> cat_ignore_turnaway (2200ms)
      for (let i = 0; i < 2; i += 1) {
        const pid = pointerIdSeq++
        const down = new MouseEvent('pointerdown', {
          button: 0,
          clientX: catCx,
          clientY: catCy,
          screenX: catCx,
          screenY: catCy,
          bubbles: true
        }) as PointerEvent
        Object.defineProperty(down, 'pointerId', { value: pid })
        hitLayer.element.dispatchEvent(down)
        const up = new MouseEvent('pointerup', {
          button: 0,
          clientX: catCx,
          clientY: catCy,
          screenX: catCx,
          screenY: catCy
        }) as PointerEvent
        Object.defineProperty(up, 'pointerId', { value: pid })
        window.dispatchEvent(up)
        await nextTick()
      }
      // Advance 1500ms so cat finishes poke_hiss and enters cat_ignore_turnaway
      await vi.advanceTimersByTimeAsync(1500)
      await nextTick()

      // Show a proactive bubble while cat is sulking in cat_ignore_turnaway
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-cat-sulking-bubble',
          ts: '2026-12-24T13:05:00Z',
          character_id: 6,
          conversation_id: 66,
          merge_history_id: 1,
          assistant_message_ids: [801],
          assistant_messages: [
            {
              id: 801,
              conversation_id: 66,
              sender_type: 2,
              content: '哼，才不想理你。',
              emotion: 'calm',
              created_at: '2026-12-24T13:05:00Z'
            }
          ],
          interaction_id: 'int_cat_sulk_1',
          display_target: 'live2d',
          companion_mode: true
        })
      )
      await nextTick()

      // Brief single headpat stroke (< 600ms) while sulking -> SpeciesStateMachine returns handled: false
      const catHeadY = Math.round(catBounds.top + (catBounds.bottom - catBounds.top) * 0.28)
      const strokeHead = async (xs: number[]): Promise<void> => {
        for (const x of xs) {
          window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: catHeadY }))
          await vi.advanceTimersByTimeAsync(32)
        }
      }
      await strokeHead([catCx - 35, catCx + 35, catCx - 35, catCx + 35])
      await nextTick()
      expect(reportFeedbackMock).not.toHaveBeenCalled()

      // Sustained headpat (>= 600ms) thaws cat_ignore_turnaway -> returns handled: true, sentiment: 'positive' -> reports bubble_positive ONCE
      for (let round = 0; round < 6; round += 1) {
        await strokeHead([catCx - 35, catCx + 35, catCx - 35, catCx + 35])
      }
      await nextTick()
      expect(reportFeedbackMock).toHaveBeenCalledTimes(1)
      expect(reportFeedbackMock).toHaveBeenCalledWith(6, {
        interaction_id: 'int_cat_sulk_1',
        observation_id: null,
        signal_type: 'bubble_positive',
        topic_tag: null,
        app_category: null
      })
    } finally {
      wrapper.unmount()
      HTMLCanvasElement.prototype.getContext = origGetContext
      vi.useRealTimers()
    }
  })

  it('resets streamDelivery active stream state and timers on character switch and character deletion', async () => {
    vi.useFakeTimers()

    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { streamHandler: null }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          Live2DPetBubble: StubElementComponent,
          Live2DPetQuickReply: StubElementComponent
        }
      }
    })

    try {
      await Promise.resolve()
      await nextTick()
      const stage = wrapper.findComponent(PixelPetStageStub)
      expect(stage.props('characterKey')).toBe('1')

      // 1. Character 1 starts in-flight live2d processing (sets activeStreamTarget='live2d' & 45s watchdog)
      hooks.streamHandler?.(
        'processing',
        JSON.stringify({
          event_id: 'evt-sw-proc-1',
          ts: '2026-12-24T14:00:00Z',
          batch_count: 1,
          conversation_id: 11,
          character_id: 1,
          request_id: 'req-sw-1',
          display_target: 'live2d'
        })
      )
      await nextTick()
      expect(stage.props('activity')).toBe('thinking')

      // Advance 30s into Character 1's old 45s watchdog, then switch to Character 2 and back to Character 1
      await vi.advanceTimersByTimeAsync(30_000)
      commandHandler?.({
        type: 'select-character',
        characterId: 2,
        modelId: 'pixel-cat',
        emotion: 'calm'
      })
      await nextTick()
      commandHandler?.({
        type: 'select-character',
        characterId: 1,
        modelId: 'pixel-dog',
        emotion: 'calm'
      })
      await nextTick()
      expect(stage.props('activity')).toBe('idle')

      // Main-chat processing for Character 1 MUST NOT be blocked by stale live2d in-flight tracking,
      // and advancing 20s (past the old 45s watchdog deadline) must NOT reset the new thinking phase
      hooks.streamHandler?.(
        'processing',
        JSON.stringify({
          event_id: 'evt-sw-chat-proc-1',
          ts: '2026-12-24T14:00:01Z',
          batch_count: 1,
          conversation_id: 10,
          character_id: 1,
          request_id: 'req-sw-chat-1',
          display_target: 'chat'
        })
      )
      await nextTick()
      expect(stage.props('activity')).toBe('thinking')
      await vi.advanceTimersByTimeAsync(20_000)
      await nextTick()
      expect(stage.props('activity')).toBe('thinking')

      // 2. Active reaction timer on Character 1 is cancelled on switch (A -> B -> A)
      hooks.streamHandler?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-sw-react-old',
          ts: '2026-12-24T14:00:02Z',
          character_id: 1,
          interaction_id: 'int_sw_old',
          observation_id: 'obs_sw_old',
          emotion: 'happy',
          micro_action: 'cheer',
          duration_ms: 1200,
          display_target: 'live2d'
        })
      )
      await nextTick()
      expect(stage.props('microAction')).toBe('cheer')

      await vi.advanceTimersByTimeAsync(900)
      commandHandler?.({
        type: 'select-character',
        characterId: 2,
        modelId: 'pixel-cat',
        emotion: 'calm'
      })
      commandHandler?.({
        type: 'select-character',
        characterId: 1,
        modelId: 'pixel-dog',
        emotion: 'calm'
      })
      await nextTick()

      // Trigger new reaction (2400ms); advancing 500ms (past old 1200ms timer) must NOT clear it
      hooks.streamHandler?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-sw-react-new',
          ts: '2026-12-24T14:00:03Z',
          character_id: 1,
          interaction_id: 'int_sw_new',
          observation_id: 'obs_sw_new',
          emotion: 'happy',
          micro_action: 'nod',
          duration_ms: 2400,
          display_target: 'live2d'
        })
      )
      await nextTick()
      await vi.advanceTimersByTimeAsync(500)
      await nextTick()
      expect(stage.props('microAction')).toBe('nod')

      // 3. character-deleted clears in-flight live2d stream & reaction timer cleanly
      hooks.streamHandler?.(
        'processing',
        JSON.stringify({
          event_id: 'evt-del-proc-1',
          ts: '2026-12-24T14:00:10Z',
          batch_count: 1,
          conversation_id: 11,
          character_id: 1,
          request_id: 'req-del-1',
          display_target: 'live2d'
        })
      )
      await nextTick()
      expect(stage.props('activity')).toBe('thinking')

      commandHandler?.({ type: 'character-deleted', characterId: 1 })
      await nextTick()
      expect(stage.props('characterKey')).toBe('default')

      // Re-selecting character 1 later must accept main-chat events without stale live2d interference
      commandHandler?.({
        type: 'select-character',
        characterId: 1,
        modelId: 'pixel-dog',
        emotion: 'calm'
      })
      await nextTick()

      hooks.streamHandler?.(
        'processing',
        JSON.stringify({
          event_id: 'evt-after-del-chat',
          ts: '2026-12-24T14:00:11Z',
          batch_count: 1,
          conversation_id: 10,
          character_id: 1,
          request_id: 'req-after-del-chat',
          display_target: 'chat'
        })
      )
      await nextTick()
      expect(stage.props('activity')).toBe('thinking')
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('discards stale in-flight triggerManualProactive responses across character switch/deletion and avoids overwriting live reply text', async () => {
    vi.useFakeTimers()

    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { streamHandler: null }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })

    const pendingManual: {
      resolveChar1: ((value: { status: string }) => void) | null
      resolveChar2: ((value: { status: string }) => void) | null
      rejectChar2: ((reason?: unknown) => void) | null
    } = {
      resolveChar1: null,
      resolveChar2: null,
      rejectChar2: null
    }
    triggerManualProactiveMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            pendingManual.resolveChar1 = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            pendingManual.resolveChar2 = resolve
          })
      )

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          Live2DPetQuickReply: StubElementComponent
        }
      }
    })

    try {
      await Promise.resolve()
      await nextTick()

      // 1. Trigger manual proactive on Character 1 -> switch to Character 2 before HTTP resolves
      commandHandler?.({ type: 'trigger-manual-proactive' })
      expect(triggerManualProactiveMock).toHaveBeenCalledTimes(1)

      commandHandler?.({
        type: 'select-character',
        characterId: 2,
        modelId: 'pixel-cat',
        emotion: 'calm'
      })
      await nextTick()

      // Character 1's stale response resolves after switch -> must NOT pollute Character 2's bubble
      pendingManual.resolveChar1?.({ status: 'queued' })
      await Promise.resolve()
      await nextTick()
      expect(wrapper.find('.pet-bubble').exists()).toBe(false)

      // Character 2 is NOT blocked by Character 1's in-flight lock
      commandHandler?.({ type: 'trigger-manual-proactive' })
      expect(triggerManualProactiveMock).toHaveBeenCalledTimes(2)

      // 2. If SSE reply_chunk already streamed live text for Character 2 before HTTP resolves,
      //    the late { status: 'queued' } response must NOT overwrite the live reply bubble
      hooks.streamHandler?.(
        'reply_chunk',
        JSON.stringify({
          event_id: 'evt-manual-live-chunk',
          request_id: 'req-manual-2',
          character_id: 2,
          conversation_id: 20,
          chunk_index: 0,
          chunk_total: 1,
          chunk_text: '我早就想好跟你说什么啦！',
          emotion: 'happy',
          display_target: 'live2d',
          ts: '2026-12-24T14:05:00Z'
        })
      )
      await nextTick()
      expect(wrapper.find('.pet-bubble').text()).toContain('我早就想好跟你说什么啦！')

      pendingManual.resolveChar2?.({ status: 'queued' })
      await Promise.resolve()
      await nextTick()
      expect(wrapper.find('.pet-bubble').text()).toContain('我早就想好跟你说什么啦！')
      expect(wrapper.find('.pet-bubble').text()).not.toContain('正在想跟你说什么')

      // 3. Stale manual proactive rejection after character-deleted must NOT show an error bubble
      triggerManualProactiveMock.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            pendingManual.rejectChar2 = reject
          })
      )
      commandHandler?.({ type: 'trigger-manual-proactive' })
      commandHandler?.({ type: 'character-deleted', characterId: 2 })
      await nextTick()
      pendingManual.rejectChar2?.(new Error('network lost'))
      await Promise.resolve()
      await Promise.resolve()
      await nextTick()
      expect(wrapper.find('.pet-bubble').exists()).toBe(false)
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('Phase 2 METRIC-E3/E5/E7: renders try-on badge, reports manual_observe/observation_paused/pet_hidden_after_bubble, wires dog attention welcome, slime stress bounce, and minimal react_only badge', async () => {
    syncCompanionBondMock.mockClear()
    reportFeedbackMock.mockClear()
    triggerManualProactiveMock.mockClear()
    triggerManualProactiveMock.mockResolvedValue({ status: 'queued' })

    const setRendererPreferencesMock = vi.fn().mockResolvedValue({
      defaultPixelStyle: 'cat',
      pixelStyleOverride: null
    })
    const handlers: {
      command: ((command: Live2DPetCommand) => void) | null
      stateSync: ((snapshot: Live2DPetSyncSnapshot) => void) | null
      stream: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = {
      command: null,
      stateSync: null,
      stream: null
    }

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        live2dPet: {
          getSyncSnapshot: vi.fn().mockResolvedValue({
            visible: true,
            alwaysOnTop: true,
            gravityEnabled: false,
            scaleMultiplier: 1,
            context: { characterId: 10, modelId: 'pixel-cat', emotion: 'calm' },
            rendererPreferences: {
              defaultPixelStyle: 'cat',
              pixelStyleOverride: 'slime'
            },
            screenObservationPaused: false
          }),
          setRendererPreferences: setRendererPreferencesMock,
          onCommand: vi.fn((cb: (command: Live2DPetCommand) => void) => {
            handlers.command = cb
            return () => undefined
          }),
          onStateSync: vi.fn((cb: (snapshot: Live2DPetSyncSnapshot) => void) => {
            handlers.stateSync = cb
            return () => undefined
          }),
          setIgnoreMouseEvents: vi.fn(),
          startDrag: vi.fn(),
          moveDrag: vi.fn(),
          endDrag: vi.fn(),
          showContextMenu: vi.fn(),
          openChat: vi.fn(),
          openMainChat: vi.fn()
        },
        chatStream: {
          onEvent: vi.fn((cb: (event: ChatStreamEventName, rawData: string) => void) => {
            handlers.stream = cb
            return () => undefined
          })
        }
      }
    })

    let mockIdleState: string | null = 'dog_attention_beg'
    const Phase2StageStub = {
      name: 'PixelPetStage',
      props: {
        modelId: { type: String, default: 'default' },
        rendererPreferences: { type: Object, default: () => ({}) },
        activity: { type: String, default: 'idle' },
        emotion: { type: String, default: 'calm' },
        microAction: { type: String, default: null },
        reactionSequence: { type: Number, default: 0 },
        emotionSyncSequence: { type: Number, default: 0 },
        talkingSequence: { type: Number, default: 0 },
        characterKey: { type: String, default: null },
        powerPaused: { type: Boolean, default: false },
        preserveCatSulking: { type: Boolean, default: false },
        variant: { type: String, default: 'pet' }
      },
      emits: ['bubble-anchor-change', 'companion-signal'],
      setup(
        _props: Record<string, unknown>,
        { expose }: { expose: (exposed: Record<string, unknown>) => void }
      ) {
        expose({
          hitTest: () => true,
          getInteractiveBounds: () => ({
            kind: 'rect',
            left: 80,
            top: 200,
            right: 280,
            bottom: 480
          }),
          getBubbleAnchor: () => ({ centerXRatio: 0.5, headTopPx: 180, maxBubbleBottomPx: 172 }),
          getCurrentIdleState: () => mockIdleState,
          getAffinitySnapshot: () => ({ affinity: 0.55, annoyance: 0, recentBounceEnergy: 0.95 }),
          handleInteraction: () => ({
            handled: true,
            style: 'dog',
            resultingState: 'poke_play_bow',
            sentiment: 'positive'
          })
        })
        return () => h('div', { class: 'phase2-stage-stub' })
      }
    }

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: Phase2StageStub,
          Live2DPetQuickReply: StubElementComponent
        }
      }
    })

    try {
      await Promise.resolve()
      await nextTick()

      // 1. Try-on pill renders when pixelStyleOverride ('slime') diverges from bound modelId ('pixel-cat')
      expect(wrapper.find('.pet-tryon-pill').exists()).toBe(true)
      expect(wrapper.find('.pet-tryon-pill').text()).toContain('试穿中')
      await wrapper.find('.pet-tryon-btn:not(.primary)').trigger('click')
      expect(setRendererPreferencesMock).toHaveBeenCalledWith({ pixelStyleOverride: null })

      // 2. Minimal react_only micro-reaction badge renders on pet_reaction when no bubble is open
      handlers.stream?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-badge-1',
          ts: '2026-12-24T14:20:00Z',
          character_id: 10,
          interaction_id: 'int_react_1',
          emotion: 'calm',
          micro_action: 'peek',
          duration_ms: 2400,
          display_target: 'live2d',
          activity: 'coding',
          app_category: 'ide'
        })
      )
      await nextTick()
      const reactionBadge = wrapper.find('.pet-reaction-badge')
      expect(reactionBadge.exists()).toBe(true)
      expect(reactionBadge.text()).toBe('👀')
      expect(reactionBadge.attributes('aria-label')).toBe('静默陪看')
      expect(reactionBadge.attributes('title')).toBe('静默陪看')
      expect(reactionBadge.attributes('data-reaction-kind')).toBe('peek')

      // 3. trigger-manual-observe reports manual_observe feedback signal
      handlers.command?.({ type: 'trigger-manual-observe' })
      await Promise.resolve()
      expect(reportFeedbackMock).toHaveBeenCalledWith(
        10,
        expect.objectContaining({ signal_type: 'manual_observe' })
      )

      // 4. Screen observation pause reports observation_paused, and hiding pet after a bubble reports pet_hidden_after_bubble
      handlers.stream?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-hide-bubble',
          character_id: 10,
          conversation_id: 100,
          merge_history_id: 1,
          assistant_message_ids: [101],
          assistant_messages: [
            {
              id: 101,
              conversation_id: 100,
              sender_type: 2,
              content: '写累了吗？',
              emotion: 'calm',
              created_at: '2026-12-24T14:21:00Z'
            }
          ],
          interaction_id: 'int_hide_1',
          bubble_text: '写累了吗？',
          display_target: 'live2d',
          companion_mode: true,
          ts: '2026-12-24T14:21:00Z'
        })
      )
      await nextTick()

      handlers.stateSync?.({
        visible: false,
        alwaysOnTop: true,
        gravityEnabled: false,
        windowPerchEnabled: true,
        workRhythmEnabled: true,
        scaleMultiplier: 1,
        context: { characterId: 10, modelId: 'pixel-cat', emotion: 'calm' },
        rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null },
        screenObservationPaused: true
      })
      await Promise.resolve()
      expect(reportFeedbackMock).toHaveBeenCalledWith(
        10,
        expect.objectContaining({ signal_type: 'observation_paused' })
      )
      expect(reportFeedbackMock).toHaveBeenCalledWith(
        10,
        expect.objectContaining({
          interaction_id: 'int_hide_1',
          signal_type: 'pet_hidden_after_bubble'
        })
      )

      // 5. slime_stress_bounce companion signal syncs companion_bond with record_stress_relief_memory=true and triggers manual proactive
      wrapper.findComponent(Phase2StageStub).vm.$emit('companion-signal', {
        kind: 'slime_stress_bounce',
        bounceEnergy: 0.95
      })
      await Promise.resolve()
      expect(syncCompanionBondMock).toHaveBeenCalledWith(
        10,
        expect.objectContaining({
          bounce_delta: 1,
          interaction_kind: 'slime_stress_bounce',
          record_stress_relief_memory: true
        })
      )
      expect(triggerManualProactiveMock).toHaveBeenCalledWith(
        10,
        expect.objectContaining({
          trigger_type: 'manual',
          topic: 'slime_stress_bounce'
        })
      )

      // 6. dog_attention_beg single tap triggers dog_attention_beg welcome greeting
      handlers.command?.({
        type: 'select-character',
        characterId: 11,
        modelId: 'pixel-dog',
        emotion: 'calm'
      })
      handlers.command?.({
        type: 'set-renderer-preference',
        preferences: { defaultPixelStyle: 'dog', pixelStyleOverride: null }
      })
      mockIdleState = 'dog_attention_beg'
      await nextTick()
      const hitLayer = wrapper.find('.pet-hit-layer')
      const down = new MouseEvent('pointerdown', {
        button: 0,
        clientX: 180,
        clientY: 320,
        screenX: 180,
        screenY: 320,
        bubbles: true
      }) as PointerEvent
      Object.defineProperty(down, 'pointerId', { value: 50 })
      hitLayer.element.dispatchEvent(down)
      const up = new MouseEvent('pointerup', {
        button: 0,
        clientX: 180,
        clientY: 320,
        screenX: 180,
        screenY: 320,
        bubbles: true
      }) as PointerEvent
      Object.defineProperty(up, 'pointerId', { value: 50 })
      window.dispatchEvent(up)
      await Promise.resolve()
      expect(triggerManualProactiveMock).toHaveBeenCalledWith(
        11,
        expect.objectContaining({
          trigger_type: 'manual',
          topic: 'dog_attention_beg'
        })
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('Phase 2 audit fixes: applies try-on style preserving quiet_hours, renders compact pill/badge at 0.25x, dedups hidden pause/hide timers, and maps manual observe skip reasons', async () => {
    vi.useFakeTimers()
    getCharacterDetailMock.mockReset()
    updateCharacterMock.mockReset().mockResolvedValue({})
    reportFeedbackMock.mockClear()
    observeNowMock.mockReset()
    const sendCommandMock = vi.fn()
    const setRendererPreferencesMock = vi.fn().mockResolvedValue({
      defaultPixelStyle: 'cat',
      pixelStyleOverride: null
    })
    const handlers: {
      command: ((command: Live2DPetCommand) => void) | null
      stateSync: ((snapshot: Live2DPetSyncSnapshot) => void) | null
      stream: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { command: null, stateSync: null, stream: null }

    getCharacterDetailMock.mockResolvedValue({
      id: 10,
      user_id: 1,
      name: '阿橘',
      avatar_url: null,
      short_description: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      profile: {
        id: 100,
        character_id: 10,
        personality_traits: '高冷',
        speaking_style: '简短',
        system_prompt: '三花猫',
        reply_strategy: {
          merge: { window_seconds: 10 },
          chunk_timing: { seconds_per_char: 0.3, min_delay_seconds: 0.2, max_delay_seconds: 4 },
          live2d: {
            model_id: 'pixel-cat',
            proactive_frequency: { mode: 'low', interval_minutes: 60, probability: 80 },
            proactive_screen_observation: { enabled: true },
            quiet_hours: {
              enabled: true,
              start_hour: 3,
              end_hour: 8,
              timezone_offset_minutes: 480
            }
          }
        },
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z'
      }
    })

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        live2dPet: {
          getSyncSnapshot: vi.fn().mockResolvedValue({
            visible: true,
            alwaysOnTop: true,
            gravityEnabled: false,
            scaleMultiplier: 0.25,
            context: { characterId: 10, modelId: 'pixel-cat', emotion: 'calm' },
            rendererPreferences: {
              defaultPixelStyle: 'cat',
              pixelStyleOverride: 'slime'
            },
            screenObservationPaused: false
          }),
          setRendererPreferences: setRendererPreferencesMock,
          sendCommand: sendCommandMock,
          onCommand: vi.fn((cb: (command: Live2DPetCommand) => void) => {
            handlers.command = cb
            return () => undefined
          }),
          onStateSync: vi.fn((cb: (snapshot: Live2DPetSyncSnapshot) => void) => {
            handlers.stateSync = cb
            return () => undefined
          }),
          setIgnoreMouseEvents: vi.fn(),
          startDrag: vi.fn(),
          moveDrag: vi.fn(),
          endDrag: vi.fn(),
          showContextMenu: vi.fn(),
          openChat: vi.fn(),
          openMainChat: vi.fn()
        },
        screenObservation: {
          captureAndDiff: vi.fn()
        },
        chatStream: {
          onEvent: vi.fn((cb: (event: ChatStreamEventName, rawData: string) => void) => {
            handlers.stream = cb
            return () => undefined
          })
        }
      }
    })

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          Live2DPetQuickReply: StubElementComponent
        }
      }
    })

    try {
      await Promise.resolve()
      await nextTick()

      // 1. At 0.25x zoom, try-on pill uses compact mode (no text label) so [应用][还原] fits within 90px
      const pill = wrapper.find('.pet-tryon-pill')
      expect(pill.exists()).toBe(true)
      expect(pill.classes()).toContain('is-compact')
      expect(pill.find('.pet-tryon-label').exists()).toBe(false)

      // 2. Clicking "应用" preserves existing quiet_hours & merge config, updates model_id, notifies main process, and clears override
      await pill.find('.pet-tryon-btn.primary').trigger('click')
      await Promise.resolve()
      await Promise.resolve()
      await nextTick()
      expect(updateCharacterMock).toHaveBeenCalledWith(
        10,
        expect.objectContaining({
          profile: expect.objectContaining({
            reply_strategy: expect.objectContaining({
              live2d: expect.objectContaining({
                model_id: 'pixel-slime',
                quiet_hours: {
                  enabled: true,
                  start_hour: 3,
                  end_hour: 8,
                  timezone_offset_minutes: 480
                }
              })
            })
          })
        })
      )
      expect(sendCommandMock).toHaveBeenCalledWith({
        type: 'character-config-changed',
        characterId: 10,
        modelId: 'pixel-slime'
      })
      expect(setRendererPreferencesMock).toHaveBeenCalledWith({ pixelStyleOverride: null })

      // 3. trigger-manual-observe awaits manual_observe feedback before observeNow and maps skip_reason accurately
      observeNowMock.mockResolvedValueOnce({ status: 'skipped', skip_reason: 'frequency_cooldown' })
      handlers.command?.({ type: 'trigger-manual-observe' })
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve()
      }
      await nextTick()
      expect(wrapper.find('.pet-bubble').text()).toContain('刚刚才看过屏幕')

      // 4. Hiding pet while interactive bubble is visible fires pet_hidden_after_bubble ONCE and cancels auto-hide so bubble_ignored NEVER double-fires
      reportFeedbackMock.mockClear()
      handlers.stream?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-no-double-penalty',
          character_id: 10,
          conversation_id: 100,
          merge_history_id: 2,
          assistant_message_ids: [102],
          assistant_messages: [
            {
              id: 102,
              conversation_id: 100,
              sender_type: 2,
              content: '休息一下吧',
              emotion: 'calm',
              created_at: '2026-12-24T14:30:00Z'
            }
          ],
          interaction_id: 'int_no_double_1',
          bubble_text: '休息一下吧',
          display_target: 'live2d',
          companion_mode: true,
          ts: '2026-12-24T14:30:00Z'
        })
      )
      await nextTick()

      handlers.stateSync?.({
        visible: false,
        alwaysOnTop: true,
        gravityEnabled: false,
        windowPerchEnabled: true,
        workRhythmEnabled: true,
        scaleMultiplier: 0.25,
        context: { characterId: 10, modelId: 'pixel-slime', emotion: 'calm' },
        rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null },
        screenObservationPaused: false
      })
      await Promise.resolve()
      vi.advanceTimersByTime(10_000)
      await Promise.resolve()
      expect(reportFeedbackMock).toHaveBeenCalledTimes(1)
      expect(reportFeedbackMock).toHaveBeenCalledWith(
        10,
        expect.objectContaining({
          interaction_id: 'int_no_double_1',
          signal_type: 'pet_hidden_after_bubble'
        })
      )

      // 5. Pausing observation while pet is ALREADY hidden (visible: false -> false) defers to DesktopSettingsPanel (0 reports from Live2DPet)
      reportFeedbackMock.mockClear()
      handlers.stateSync?.({
        visible: false,
        alwaysOnTop: true,
        gravityEnabled: false,
        windowPerchEnabled: true,
        workRhythmEnabled: true,
        scaleMultiplier: 0.25,
        context: { characterId: 10, modelId: 'pixel-slime', emotion: 'calm' },
        rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null },
        screenObservationPaused: true
      })
      await Promise.resolve()
      expect(reportFeedbackMock).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('OPT-CAT-E1 regression: real PixelPetStage sulking cat ignores reply_done micro_action peek and pet_reaction cheer without breaking cat_ignore_turnaway or boosting affinity', async () => {
    vi.useFakeTimers()

    const origGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      imageSmoothingEnabled: false,
      fillStyle: '#000000',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(64 * 64 * 4) }))
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext

    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { streamHandler: null }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })
    vi.mocked(window.api.live2dPet.getSyncSnapshot).mockResolvedValueOnce({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 6, modelId: 'pixel-cat', emotion: 'calm' },
      rendererPreferences: {
        defaultPixelStyle: 'cat',
        pixelStyleOverride: null
      },
      screenObservationPaused: false
    })

    // Mount with REAL PixelPetStage (NO stub)
    const wrapper = mount(Live2DPet)
    try {
      await Promise.resolve()
      await nextTick()

      const hitLayer = wrapper.find('.pet-hit-layer')
      const stageVm = wrapper.findComponent({ name: 'PixelPetStage' }).vm as unknown as {
        getInteractiveBounds: () => PetInteractiveBounds
        getCurrentIdleState: () => string | null
        getAffinitySnapshot: () => {
          affinity: number
          annoyance: number
          recentBounceEnergy: number
        } | null
        isSulkingLocked: () => boolean
      }
      const catBounds = stageVm.getInteractiveBounds()
      const catCx = Math.round((catBounds.left + catBounds.right) / 2)
      const catCy = Math.round((catBounds.top + catBounds.bottom) / 2)

      // 2 pokes -> poke_hiss (1400ms) -> cat_ignore_turnaway (2200ms)
      let pointerIdSeq = 900
      for (let i = 0; i < 2; i += 1) {
        const pid = pointerIdSeq++
        const down = new MouseEvent('pointerdown', {
          button: 0,
          clientX: catCx,
          clientY: catCy,
          screenX: catCx,
          screenY: catCy,
          bubbles: true
        }) as PointerEvent
        Object.defineProperty(down, 'pointerId', { value: pid })
        hitLayer.element.dispatchEvent(down)
        const up = new MouseEvent('pointerup', {
          button: 0,
          clientX: catCx,
          clientY: catCy,
          screenX: catCx,
          screenY: catCy
        }) as PointerEvent
        Object.defineProperty(up, 'pointerId', { value: pid })
        window.dispatchEvent(up)
        await nextTick()
      }
      // Background proactive reply_chunk arriving DURING poke_hiss (at 300ms) MUST NOT abort poke_hiss!
      await vi.advanceTimersByTimeAsync(300)
      hooks.streamHandler?.(
        'reply_chunk',
        JSON.stringify({
          event_id: 'evt-cat-hiss-chunk',
          request_id: 'req-cat-hiss',
          character_id: 6,
          conversation_id: 66,
          chunk_index: 0,
          chunk_total: 1,
          chunk_text: '……哼。',
          emotion: 'calm',
          display_target: 'live2d',
          companion_mode: true,
          ts: '2026-12-24T14:59:59Z'
        })
      )
      await nextTick()
      expect(stageVm.getCurrentIdleState()).toBe('poke_hiss')

      await vi.advanceTimersByTimeAsync(1200)
      await nextTick()
      expect(stageVm.getCurrentIdleState()).toBe('cat_ignore_turnaway')
      expect(stageVm.isSulkingLocked()).toBe(true)

      const snapBefore = stageVm.getAffinitySnapshot()!

      // 1. Background proactive reply_done carrying micro_action: 'peek' and mood_stance: 'sulking'
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-cat-sulk-peek-1',
          ts: '2026-12-24T15:00:00Z',
          character_id: 6,
          conversation_id: 66,
          merge_history_id: 1,
          assistant_message_ids: [901],
          assistant_messages: [
            {
              id: 901,
              conversation_id: 66,
              sender_type: 2,
              content: '……别以为搭话我就原谅你了。',
              emotion: 'calm',
              created_at: '2026-12-24T15:00:00Z'
            }
          ],
          interaction_id: 'int_cat_sulk_peek',
          bubble_text: '……别以为搭话我就原谅你了。',
          micro_action: 'peek',
          mood_stance: 'sulking',
          display_target: 'live2d',
          companion_mode: true
        })
      )
      await nextTick()
      expect(stageVm.getCurrentIdleState()).toBe('cat_ignore_turnaway')
      expect(stageVm.isSulkingLocked()).toBe(true)
      expect(stageVm.getAffinitySnapshot()).toEqual(snapBefore)
      expect(wrapper.find('.pet-bubble').text()).toContain('别以为搭话我就原谅你了')

      // Dismiss bubble so we can verify .pet-reaction-badge stays hidden while sulking
      await wrapper.find('.pet-bubble-close').trigger('click')
      await nextTick()
      expect(wrapper.find('.pet-bubble').exists()).toBe(false)

      // 2. pet_reaction carrying micro_action: 'cheer' must NOT enter micro_reaction, boost affinity, or show cheerful badge
      hooks.streamHandler?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-cat-sulk-cheer-1',
          ts: '2026-12-24T15:00:01Z',
          character_id: 6,
          interaction_id: 'int_cat_sulk_cheer',
          emotion: 'happy',
          micro_action: 'cheer',
          duration_ms: 400,
          display_target: 'live2d'
        })
      )
      await nextTick()
      expect(stageVm.getCurrentIdleState()).toBe('cat_ignore_turnaway')
      expect(stageVm.isSulkingLocked()).toBe(true)
      expect(wrapper.find('.pet-reaction-badge').exists()).toBe(false)
      expect(stageVm.getAffinitySnapshot()!.affinity).toBe(snapBefore.affinity)
      expect(stageVm.getAffinitySnapshot()!.annoyance).toBe(snapBefore.annoyance)

      // 3. When pet_reaction duration elapses (450ms < remaining 2100ms of cat_ignore_turnaway), clearPetReaction() must NOT drop cat to base_aloof
      await vi.advanceTimersByTimeAsync(450)
      await nextTick()
      expect(stageVm.getCurrentIdleState()).toBe('cat_ignore_turnaway')
      expect(stageVm.isSulkingLocked()).toBe(true)
      expect(stageVm.getAffinitySnapshot()!.affinity).toBe(snapBefore.affinity)
    } finally {
      wrapper.unmount()
      HTMLCanvasElement.prototype.getContext = origGetContext
      vi.useRealTimers()
    }
  })

  it('OPT-CAT-E1 backend-only sulking desync: reply_done mood_stance=sulking locks freshly mounted cat before bond hydration and ignores foreign character sulking', async () => {
    vi.useFakeTimers()

    const origGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      imageSmoothingEnabled: false,
      fillStyle: '#000000',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(64 * 64 * 4) }))
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext

    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { streamHandler: null }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })
    vi.mocked(window.api.live2dPet.getSyncSnapshot).mockResolvedValueOnce({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 7, modelId: 'pixel-cat', emotion: 'calm' },
      rendererPreferences: {
        defaultPixelStyle: 'cat',
        pixelStyleOverride: null
      },
      screenObservationPaused: false
    })

    const wrapper = mount(Live2DPet)
    try {
      await Promise.resolve()
      await nextTick()

      const stageVm = wrapper.findComponent({ name: 'PixelPetStage' }).vm as unknown as {
        getCurrentIdleState: () => string | null
        isSulkingLocked: () => boolean
      }
      expect(stageVm.getCurrentIdleState()).toBe('base_aloof')
      expect(stageVm.isSulkingLocked()).toBe(false)

      // 1. Foreign character_id=999 sulking reply_done MUST NOT sulk-lock active character 7
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-foreign-cat-sulk',
          ts: '2026-12-24T15:05:00Z',
          character_id: 999,
          conversation_id: 999,
          merge_history_id: 1,
          assistant_message_ids: [999],
          assistant_messages: [
            {
              id: 999,
              conversation_id: 999,
              sender_type: 2,
              content: '别人的气话',
              emotion: 'angry',
              created_at: '2026-12-24T15:05:00Z'
            }
          ],
          interaction_id: 'int_foreign',
          bubble_text: '别人的气话',
          mood_stance: 'sulking',
          display_target: 'live2d',
          companion_mode: true
        })
      )
      await nextTick()
      expect(stageVm.getCurrentIdleState()).toBe('base_aloof')
      expect(stageVm.isSulkingLocked()).toBe(false)

      // 2. Active character 7 receives backend sulking reply_done (even carrying stale micro_action='peek')
      //    while local FSM is still base_aloof -> immediately locks into cat_ignore_turnaway and never enters micro_reaction!
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-desync-cat-sulk',
          ts: '2026-12-24T15:05:05Z',
          character_id: 7,
          conversation_id: 77,
          merge_history_id: 2,
          assistant_message_ids: [902],
          assistant_messages: [
            {
              id: 902,
              conversation_id: 77,
              sender_type: 2,
              content: '……才没有在等你道歉。',
              emotion: 'calm',
              created_at: '2026-12-24T15:05:05Z'
            }
          ],
          interaction_id: 'int_desync_sulk',
          bubble_text: '……才没有在等你道歉。',
          micro_action: 'peek',
          mood_stance: 'sulking',
          display_target: 'live2d',
          companion_mode: true
        })
      )
      await nextTick()
      expect(stageVm.getCurrentIdleState()).toBe('cat_ignore_turnaway')
      expect(stageVm.isSulkingLocked()).toBe(true)
    } finally {
      wrapper.unmount()
      HTMLCanvasElement.prototype.getContext = origGetContext
      vi.useRealTimers()
    }
  })

  it('Phase 3 OPT-SH-E6: handles desktop-rhythm-update sedentary stretch nudge and desktop-perch-state cleanly', async () => {
    vi.useFakeTimers()
    const origGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      imageSmoothingEnabled: false,
      fillStyle: '#000000',
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(64 * 64 * 4) }))
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext

    vi.mocked(window.api.live2dPet.getSyncSnapshot).mockResolvedValueOnce({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 12, modelId: 'pixel-dog', emotion: 'calm' },
      rendererPreferences: { defaultPixelStyle: 'dog', pixelStyleOverride: null },
      screenObservationPaused: false
    })

    const wrapper = mount(Live2DPet)
    try {
      await Promise.resolve()
      await nextTick()

      const stageVm = wrapper.findComponent({ name: 'PixelPetStage' }).vm as unknown as {
        getCurrentIdleState: () => string | null
      }

      commandHandler?.({
        type: 'desktop-perch-state',
        perched: true,
        surface: 'window-top'
      })
      commandHandler?.({
        type: 'desktop-rhythm-update',
        enabled: true,
        state: 'focused',
        idleSeconds: 2,
        continuousActiveMinutes: 60,
        windowSwitchesPerMin: 0.3,
        sedentaryReminderDue: true
      })
      await nextTick()

      expect(stageVm.getCurrentIdleState()).toBe('mini_stretch')
      expect(wrapper.text()).toContain('汪！已经连续专注满 1 小时啦')
    } finally {
      wrapper.unmount()
      HTMLCanvasElement.prototype.getContext = origGetContext
      vi.useRealTimers()
    }
  })

  it('Phase 3 Bug 1: syncs viewportInsets from getSyncSnapshot and viewport-insets-update to clamp bubble, reaction badge, and try-on pill inside workArea', async () => {
    const origInnerWidth = window.innerWidth
    const origInnerHeight = window.innerHeight
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 520 })

    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { streamHandler: null }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })
    vi.mocked(window.api.live2dPet.getSyncSnapshot).mockResolvedValueOnce({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 15, modelId: 'pixel-cat', emotion: 'calm' },
      rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: 'slime' },
      screenObservationPaused: false,
      viewportInsets: { left: 108, right: 0, top: 0, bottom: 24 }
    })

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          Live2DPetQuickReply: StubElementComponent
        }
      }
    })

    try {
      await Promise.resolve()
      await nextTick()

      // 1. Initial snapshot hydrates left=108, bottom=24 -> try-on pill shifts right into visible area & lifts above taskbar
      const pill = wrapper.find('.pet-tryon-pill').element as HTMLElement
      expect(pill.style.bottom).toBe('32px')
      expect(pill.style.left).toContain('calc(50% +')
      expect(pill.style.maxWidth).toBe('calc(100% - 119px)')

      // 2. Reaction badge arrives while overhanging left=108 -> shifted into visible band
      hooks.streamHandler?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-inset-badge',
          ts: '2026-12-24T16:00:00Z',
          character_id: 15,
          interaction_id: 'int-inset-badge',
          emotion: 'happy',
          micro_action: 'cheer',
          duration_ms: 4000,
          display_target: 'live2d'
        })
      )
      await nextTick()
      let badge = wrapper.find('.pet-reaction-badge').element as HTMLElement
      expect(badge.style.left).toContain('calc(50% +')
      expect(badge.style.maxWidth).toBe('calc(100% - 120px)')

      // 3. Live viewport-insets-update for top overhang (280px, perched near top/menu bar) + right overhang (80px)
      commandHandler?.({
        type: 'viewport-insets-update',
        insets: { left: 0, right: 80, top: 280, bottom: 0 }
      })
      await nextTick()

      badge = wrapper.find('.pet-reaction-badge').element as HTMLElement
      expect(Number.parseInt(badge.style.top, 10)).toBeGreaterThanOrEqual(288)
      expect(badge.style.left).toContain('calc(50% -')
      expect(badge.style.maxWidth).toBe('calc(100% - 92px)')

      // Try-on pill shifts left away from right edge
      const updatedPill = wrapper.find('.pet-tryon-pill').element as HTMLElement
      expect(updatedPill.style.left).toContain('calc(50% -')
      expect(updatedPill.style.maxWidth).toBe('calc(100% - 91px)')

      // 4. Proactive bubble arrives while overhanging top=280 & right=80 -> clamped strictly inside visible workArea!
      hooks.streamHandler?.(
        'reply_done',
        JSON.stringify({
          event_id: 'evt-inset-bubble',
          ts: '2026-12-24T16:00:02Z',
          character_id: 15,
          conversation_id: 15,
          merge_history_id: 1,
          assistant_message_ids: [1501],
          assistant_messages: [
            {
              id: 1501,
              conversation_id: 15,
              sender_type: 2,
              content: '高处风景不错哦，气泡也绝对不会被屏幕顶边切掉～',
              emotion: 'calm',
              created_at: '2026-12-24T16:00:02Z'
            }
          ],
          interaction_id: 'int-inset-bubble',
          bubble_text: '高处风景不错哦，气泡也绝对不会被屏幕顶边切掉～',
          display_target: 'live2d',
          companion_mode: true
        })
      )
      await nextTick()

      const bubbleEl = wrapper.find('.pet-bubble').element as HTMLElement
      expect(Number.parseInt(bubbleEl.style.top, 10)).toBeGreaterThanOrEqual(288)
      expect(Number.parseInt(bubbleEl.style.right, 10)).toBeGreaterThanOrEqual(88)
      expect(wrapper.find('.pet-bubble').classes()).toContain('is-top-fallback')

      // 5. Severe bottom overhang clamps reaction badge above taskbar instead of letting it clip off bottom
      await wrapper.find('.pet-bubble-close').trigger('click')
      await nextTick()
      hooks.streamHandler?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-inset-bottom-badge',
          ts: '2026-12-24T16:00:04Z',
          character_id: 15,
          interaction_id: 'int-inset-bottom-badge',
          emotion: 'happy',
          micro_action: 'nod',
          duration_ms: 4000,
          display_target: 'live2d'
        })
      )
      commandHandler?.({
        type: 'viewport-insets-update',
        insets: { left: 0, right: 0, top: 0, bottom: 420 }
      })
      await nextTick()
      const bottomClampedBadge = wrapper.find('.pet-reaction-badge').element as HTMLElement
      expect(Number.parseInt(bottomClampedBadge.style.top, 10)).toBeLessThanOrEqual(520 - 420 - 32)
    } finally {
      wrapper.unmount()
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origInnerWidth })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origInnerHeight })
    }
  })

  it('Phase A3 METRIC-A3: syncs species skins across QuickReply, try-on pill, bubble, and icon-only micro reaction badges with zero #5277ff/#43b398 residue', async () => {
    const hooks: {
      streamHandler: ((event: ChatStreamEventName, rawData: string) => void) | null
    } = { streamHandler: null }

    vi.mocked(window.api.chatStream.onEvent).mockImplementationOnce((cb) => {
      hooks.streamHandler = cb
      return () => {
        hooks.streamHandler = null
      }
    })
    vi.mocked(window.api.live2dPet.getSyncSnapshot).mockResolvedValueOnce({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 21, modelId: 'pixel-cat', emotion: 'calm' },
      rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: 'dog' },
      screenObservationPaused: false
    })

    const wrapper = mount(Live2DPet, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub
        }
      }
    })

    try {
      await Promise.resolve()
      await nextTick()

      // 1. Try-on pill reflects active overridden species ('dog') and immediately follows live override switches ('slime' -> reverted 'cat')
      expect(wrapper.find('.pet-tryon-pill').classes()).toContain('style-dog')

      commandHandler?.({
        type: 'set-renderer-preference',
        preferences: { defaultPixelStyle: 'cat', pixelStyleOverride: 'slime' }
      })
      await nextTick()
      expect(wrapper.find('.pet-tryon-pill').classes()).toContain('style-slime')

      // 2. Micro reaction badge renders icon-only chip with semantic aria-label/title and species skin (slime nod -> 🫧 咕噜冒泡)
      hooks.streamHandler?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-a3-slime-nod',
          ts: '2026-12-26T10:00:00Z',
          character_id: 21,
          interaction_id: 'int-a3-slime-nod',
          emotion: 'happy',
          micro_action: 'nod',
          duration_ms: 4000,
          display_target: 'live2d'
        })
      )
      await nextTick()
      let badge = wrapper.find('.pet-reaction-badge')
      expect(badge.classes()).toContain('style-slime')
      expect(badge.text()).toBe('🫧')
      expect(badge.attributes('aria-label')).toBe('咕噜冒泡')
      expect(badge.attributes('title')).toBe('咕噜冒泡')
      expect(badge.attributes('data-reaction-kind')).toBe('bubble')

      // Switching back to cat updates badge skin & changes nod presentation to ✨ 轻轻点头
      commandHandler?.({
        type: 'set-renderer-preference',
        preferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null }
      })
      await nextTick()
      expect(wrapper.find('.pet-tryon-pill').exists()).toBe(false)
      badge = wrapper.find('.pet-reaction-badge')
      expect(badge.classes()).toContain('style-cat')
      expect(badge.text()).toBe('✨')
      expect(badge.attributes('aria-label')).toBe('轻轻点头')
      expect(badge.attributes('data-reaction-kind')).toBe('nod')

      // Cheer and sigh reaction badges stay icon-only with preserved semantic labels
      hooks.streamHandler?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-a3-cheer',
          ts: '2026-12-26T10:00:01Z',
          character_id: 21,
          interaction_id: 'int-a3-cheer',
          emotion: 'happy',
          micro_action: 'cheer',
          duration_ms: 4000,
          display_target: 'live2d'
        })
      )
      await nextTick()
      expect(wrapper.find('.pet-reaction-badge').text()).toBe('🎉')
      expect(wrapper.find('.pet-reaction-badge').attributes('aria-label')).toBe('悄悄加油')

      hooks.streamHandler?.(
        'pet_reaction',
        JSON.stringify({
          event_id: 'evt-a3-sigh',
          ts: '2026-12-26T10:00:02Z',
          character_id: 21,
          interaction_id: 'int-a3-sigh',
          emotion: 'sad',
          micro_action: 'sigh',
          duration_ms: 4000,
          display_target: 'live2d'
        })
      )
      await nextTick()
      expect(wrapper.find('.pet-reaction-badge').text()).toBe('💭')
      expect(wrapper.find('.pet-reaction-badge').attributes('aria-label')).toBe('轻轻叹气')

      // 3. QuickReply receives live effectivePixelStyle and immediately switches theme across cat / dog / slime
      commandHandler?.({ type: 'toggle-quick-reply' })
      await nextTick()
      const quickReply = wrapper.find('form.quick-reply-hud')
      expect(quickReply.exists()).toBe(true)
      expect(quickReply.classes()).toContain('style-cat')

      commandHandler?.({
        type: 'set-renderer-preference',
        preferences: { defaultPixelStyle: 'cat', pixelStyleOverride: 'dog' }
      })
      await nextTick()
      expect(quickReply.classes()).toContain('style-dog')

      commandHandler?.({
        type: 'set-renderer-preference',
        preferences: { defaultPixelStyle: 'cat', pixelStyleOverride: 'slime' }
      })
      await nextTick()
      expect(quickReply.classes()).toContain('style-slime')
    } finally {
      wrapper.unmount()
    }

    const indexSource = readFileSync(resolve(__dirname, 'index.vue'), 'utf8')
    expect(indexSource).not.toMatch(/#5277ff|82,\s*119,\s*255/i)
    expect(indexSource).not.toMatch(/#43b398|67,\s*179,\s*152/i)
  })
})
