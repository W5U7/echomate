// @vitest-environment jsdom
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

vi.mock('@renderer/services/conversationService', () => ({
  sendConversationMessageByCharacter: (...args: unknown[]) => sendConversationMessageMock(...args)
}))

vi.mock('./application/proactiveScheduler', () => ({
  createLive2DProactiveScheduler: () => ({
    start: vi.fn(),
    stop: vi.fn(),
    setCharacter: vi.fn(),
    setSystemPowerPaused: vi.fn(),
    handleCharacterConfigChanged: vi.fn()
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
})
