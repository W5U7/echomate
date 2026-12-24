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
import type { PixelPetStyle } from '@shared/petRendererContract'

import Live2DPreview from './index.vue'

describe('Live2DPreview style-switch and species gesture wiring', () => {
  const layout = computePixelPetLayout(420, 420, 'preview')
  const interactionEvents: PetInteractionEvent[] = []
  let activeBoundsStyle: PixelPetStyle = 'cat'

  const PixelPetStageStub = defineComponent({
    name: 'PixelPetStage',
    props: {
      pixelStyle: { type: String, default: 'cat' },
      activity: { type: String, default: 'idle' },
      emotion: { type: String, default: 'calm' },
      backdropMode: { type: String, default: 'studio' },
      microAction: { type: String, default: null },
      reactionSequence: { type: Number, default: 0 },
      talkingSequence: { type: Number, default: 0 },
      variant: { type: String, default: 'preview' }
    },
    setup(props, { expose }) {
      const getInteractiveBounds = (): PetInteractiveBounds => {
        const style = (props.pixelStyle as PixelPetStyle) || activeBoundsStyle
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
      return () =>
        h('div', {
          class: 'pixel-pet-stage-stub',
          'data-style': props.pixelStyle,
          'data-micro-action': props.microAction ?? '',
          'data-reaction-seq': String(props.reactionSequence)
        })
    }
  })

  beforeEach(() => {
    interactionEvents.length = 0
    activeBoundsStyle = 'cat'
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        live2dPet: {
          getSyncSnapshot: vi.fn().mockResolvedValue({
            visible: false,
            alwaysOnTop: true,
            gravityEnabled: false,
            windowPerchEnabled: true,
            workRhythmEnabled: true,
            scaleMultiplier: 1,
            context: { characterId: null, modelId: 'default', emotion: 'calm' },
            rendererPreferences: {
              defaultPixelStyle: 'dog',
              pixelStyleOverride: null
            },
            screenObservationPaused: false
          }),
          onStateSync: vi.fn().mockReturnValue(() => undefined),
          setRendererPreferences: vi.fn(),
          setAlwaysOnTop: vi.fn(),
          setGravityEnabled: vi.fn(),
          setWindowPerchEnabled: vi.fn().mockResolvedValue({
            visible: false,
            alwaysOnTop: true,
            gravityEnabled: false,
            windowPerchEnabled: false,
            workRhythmEnabled: true,
            scaleMultiplier: 1
          }),
          setWorkRhythmEnabled: vi.fn().mockResolvedValue({
            visible: false,
            alwaysOnTop: true,
            gravityEnabled: false,
            windowPerchEnabled: false,
            workRhythmEnabled: false,
            scaleMultiplier: 1
          }),
          setScale: vi.fn(),
          resetPosition: vi.fn(),
          toggle: vi.fn(),
          open: vi.fn()
        }
      }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('resets poke combo synchronously on style tile switch', async () => {
    const wrapper = mount(Live2DPreview, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          PixelPetThumbnail: true,
          Monitor: true,
          RefreshRight: true
        }
      }
    })

    // Flush initial getSyncSnapshot hydration (hydrates to 'dog')
    await Promise.resolve()
    await nextTick()

    const stageWrap = wrapper.find('.stage-viewport-wrap')
    vi.spyOn(stageWrap.element, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 420,
      bottom: 420,
      width: 420,
      height: 420,
      x: 0,
      y: 0,
      toJSON: () => ({})
    } as DOMRect)

    // Poke dog twice -> comboCount 1, 2
    await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
    await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
    const dogPokes = interactionEvents.filter((e) => e.type === 'poke')
    expect(dogPokes).toEqual([
      { type: 'poke', comboCount: 1 },
      { type: 'poke', comboCount: 2 }
    ])

    // Switch to cat via style tile click -> combo resets synchronously back to 1
    const styleTiles = wrapper.findAll('.style-tile')
    expect(styleTiles.length).toBe(3)
    await styleTiles[0].trigger('click') // cat
    interactionEvents.length = 0

    await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
    expect(interactionEvents.filter((e) => e.type === 'poke')).toEqual([
      { type: 'poke', comboCount: 1 }
    ])

    wrapper.unmount()
  })

  it('opens desktop pet with previewed pixel style without overwriting global defaultPixelStyle or clearing pixelStyleOverride', async () => {
    const setRendererPreferences = vi.fn()
    const openMock = vi.fn().mockResolvedValue({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      scaleMultiplier: 1
    })
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        live2dPet: {
          getSyncSnapshot: vi.fn().mockResolvedValue({
            visible: false,
            alwaysOnTop: true,
            gravityEnabled: false,
            scaleMultiplier: 1,
            context: { characterId: null, modelId: 'default', emotion: 'calm' },
            rendererPreferences: {
              defaultPixelStyle: 'dog',
              pixelStyleOverride: 'cat'
            },
            screenObservationPaused: false
          }),
          onStateSync: vi.fn().mockReturnValue(() => undefined),
          setRendererPreferences,
          setAlwaysOnTop: vi.fn(),
          setGravityEnabled: vi.fn(),
          setScale: vi.fn(),
          resetPosition: vi.fn(),
          toggle: vi.fn(),
          open: openMock
        }
      }
    })

    const wrapper = mount(Live2DPreview, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          PixelPetThumbnail: true,
          Monitor: true,
          RefreshRight: true
        }
      }
    })

    await Promise.resolve()
    await nextTick()

    // Select slime in preview workbench
    const styleTiles = wrapper.findAll('.style-tile')
    await styleTiles[2].trigger('click')
    await nextTick()

    // Click primary summon/toggle desktop pet button
    const summonButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('唤起桌宠'))
    expect(summonButton).toBeDefined()
    await summonButton!.trigger('click')
    await Promise.resolve()
    await nextTick()

    expect(setRendererPreferences).not.toHaveBeenCalled()
    expect(openMock).toHaveBeenCalledWith({
      characterId: null,
      modelId: 'pixel-slime',
      emotion: 'calm'
    })

    wrapper.unmount()
  })

  it('preserves early manual style selection over late initial snapshot hydration and handles toggle fallback errors', async () => {
    const hooks: { resolveSnapshot: ((value: unknown) => void) | null } = {
      resolveSnapshot: null
    }
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        live2dPet: {
          getSyncSnapshot: vi
            .fn()
            .mockImplementationOnce(
              () =>
                new Promise((resolve) => {
                  hooks.resolveSnapshot = resolve
                })
            )
            .mockRejectedValueOnce(new Error('ipc unavailable')),
          onStateSync: vi.fn().mockReturnValue(() => undefined),
          setRendererPreferences: vi.fn(),
          setAlwaysOnTop: vi.fn(),
          setGravityEnabled: vi.fn(),
          setScale: vi.fn(),
          resetPosition: vi.fn(),
          toggle: vi.fn().mockRejectedValueOnce(new Error('fallback failed')),
          open: vi.fn()
        }
      }
    })

    const wrapper = mount(Live2DPreview, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          PixelPetThumbnail: true,
          Monitor: true,
          RefreshRight: true
        }
      }
    })

    // User clicks slime before initial getSyncSnapshot resolves with default 'dog'
    const styleTiles = wrapper.findAll('.style-tile')
    await styleTiles[2].trigger('click')
    await nextTick()
    expect(wrapper.find('.pixel-pet-stage-stub').attributes('data-style')).toBe('slime')

    hooks.resolveSnapshot?.({
      visible: false,
      alwaysOnTop: true,
      gravityEnabled: false,
      scaleMultiplier: 1,
      context: { characterId: null, modelId: 'default', emotion: 'calm' },
      rendererPreferences: { defaultPixelStyle: 'dog', pixelStyleOverride: null },
      screenObservationPaused: false
    })
    await Promise.resolve()
    await nextTick()
    expect(wrapper.find('.pixel-pet-stage-stub').attributes('data-style')).toBe('slime')

    // Failing both getSyncSnapshot and fallback toggle() must not produce an unhandled rejection
    const summonButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('唤起桌宠'))
    expect(summonButton).toBeDefined()
    await summonButton!.trigger('click')
    await Promise.resolve()
    await Promise.resolve()

    wrapper.unmount()
    consoleErrorSpy.mockRestore()
  })

  it('exposes microAction debug buttons (nod/peek/cheer/sigh) with auto-clear on PixelPetStage', async () => {
    vi.useFakeTimers()
    const wrapper = mount(Live2DPreview, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          PixelPetThumbnail: true,
          Monitor: true,
          RefreshRight: true
        }
      }
    })
    await Promise.resolve()
    await nextTick()

    const microButtons = wrapper.findAll('.micro-action-btn')
    expect(microButtons.map((btn) => btn.text())).toEqual(['点头', '偷看', '欢呼', '叹气'])

    await microButtons[2].trigger('click') // cheer
    await nextTick()
    const stage = wrapper.find('.pixel-pet-stage-stub')
    expect(stage.attributes('data-micro-action')).toBe('cheer')
    expect(stage.attributes('data-reaction-seq')).toBe('1')

    await vi.advanceTimersByTimeAsync(2400)
    await nextTick()
    expect(stage.attributes('data-micro-action')).toBe('')

    wrapper.unmount()
    vi.useRealTimers()
  })

  it('triggers the 2D physics collision sandbox from inspector controls and emits real physics-event to PixelPetStage', async () => {
    const wrapper = mount(Live2DPreview, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          PixelPetThumbnail: true,
          Monitor: true,
          RefreshRight: true
        }
      }
    })
    await Promise.resolve()
    await nextTick()

    expect(wrapper.find('.sandbox-arena-frame').exists()).toBe(false)
    const sandboxBtns = wrapper.findAll('.sandbox-action-btn')
    expect(sandboxBtns.map((btn) => btn.text())).toEqual(['左斜抛', '右斜抛', '复位'])

    await sandboxBtns[1].trigger('click') // 右斜抛
    await nextTick()
    expect(wrapper.find('.sandbox-arena-frame').exists()).toBe(true)
    expect(interactionEvents.some((e) => e.type === 'physics-event' && e.phase === 'fall')).toBe(
      true
    )

    // Exit sandbox mode cleans up arena frame
    await wrapper.find('.sandbox-toggle-btn').trigger('click')
    await nextTick()
    expect(wrapper.find('.sandbox-arena-frame').exists()).toBe(false)

    wrapper.unmount()
  })

  it('suppresses only the immediate post-drag click and never leaks suppression across pointercancel, outside release, sandbox exit, or species switch', async () => {
    vi.useFakeTimers()
    const wrapper = mount(Live2DPreview, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          PixelPetThumbnail: true,
          Monitor: true,
          RefreshRight: true
        }
      }
    })

    try {
      await Promise.resolve()
      await nextTick()

      const stageWrap = wrapper.find('.stage-viewport-wrap')
      vi.spyOn(stageWrap.element, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        right: 420,
        bottom: 420,
        width: 420,
        height: 420,
        x: 0,
        y: 0,
        toJSON: () => ({})
      } as DOMRect)

      const dispatchPointer = async (
        type: 'pointerdown' | 'pointerup' | 'pointercancel',
        pointerId: number,
        clientX: number,
        clientY: number
      ): Promise<void> => {
        const evt = new MouseEvent(type, {
          button: 0,
          clientX,
          clientY,
          bubbles: true
        }) as PointerEvent
        Object.defineProperty(evt, 'pointerId', { value: pointerId })
        stageWrap.element.dispatchEvent(evt)
        await nextTick()
      }

      // 1. Inside-stage sandbox drag suppresses its immediate synthetic click, not a subsequent normal poke
      await wrapper.find('.sandbox-toggle-btn').trigger('click')
      await nextTick()
      interactionEvents.length = 0

      await dispatchPointer('pointerdown', 1, 200, 200)
      await dispatchPointer('pointerup', 1, 210, 210)
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toEqual([])

      // 2. pointercancel during sandbox drag must NOT swallow the next normal stage click
      interactionEvents.length = 0
      await dispatchPointer('pointerdown', 2, 200, 200)
      await dispatchPointer('pointercancel', 2, 200, 200)
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toEqual([
        { type: 'poke', comboCount: 1 }
      ])

      // 3. Releasing pointer OUTSIDE stage container (no browser click fires) must NOT swallow next click
      interactionEvents.length = 0
      await dispatchPointer('pointerdown', 3, 200, 200)
      await dispatchPointer('pointerup', 3, 520, 520)
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toHaveLength(1)

      // 4. Exiting sandbox after an in-bounds pointerup (without click firing) clears suppression synchronously
      interactionEvents.length = 0
      await dispatchPointer('pointerdown', 4, 200, 200)
      await dispatchPointer('pointerup', 4, 210, 210)
      await wrapper.find('.sandbox-toggle-btn').trigger('click') // exit sandbox
      await nextTick()
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toHaveLength(1)

      // 5. Switching species after an in-bounds pointerup (without click firing) clears suppression synchronously
      await wrapper.find('.sandbox-toggle-btn').trigger('click') // re-enter sandbox
      await nextTick()
      interactionEvents.length = 0
      await dispatchPointer('pointerdown', 5, 200, 200)
      await dispatchPointer('pointerup', 5, 210, 210)
      const styleTiles = wrapper.findAll('.style-tile')
      await styleTiles[0].trigger('click') // switch to cat
      await nextTick()
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toEqual([
        { type: 'poke', comboCount: 1 }
      ])

      // 6. Even if browser skips click after an in-bounds pointerup, suppression auto-expires next macrotask
      interactionEvents.length = 0
      await dispatchPointer('pointerdown', 6, 200, 200)
      await dispatchPointer('pointerup', 6, 210, 210)
      await vi.advanceTimersByTimeAsync(0)
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toHaveLength(1)

      // 7. Releasing pointer OUTSIDE stage on window (without pointer capture delivering to stageWrap)
      //    must end sandbox dragging via window listener and NOT swallow subsequent normal clicks
      interactionEvents.length = 0
      await dispatchPointer('pointerdown', 7, 200, 200)
      expect(stageWrap.classes()).toContain('sandbox-dragging')
      const outsideWindowUp = new MouseEvent('pointerup', {
        button: 0,
        clientX: 540,
        clientY: 540,
        bubbles: true
      }) as PointerEvent
      Object.defineProperty(outsideWindowUp, 'pointerId', { value: 7 })
      window.dispatchEvent(outsideWindowUp)
      await nextTick()
      expect(stageWrap.classes()).not.toContain('sandbox-dragging')
      // Even if a captured browser also fires an out-of-bounds synthetic click, it must not poke
      await stageWrap.trigger('click', { clientX: 540, clientY: 540 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toEqual([])
      // Next normal click inside stage triggers poke cleanly
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toHaveLength(1)

      // 8. Window blur during active sandbox drag cancels drag cleanly and preserves next click
      interactionEvents.length = 0
      await dispatchPointer('pointerdown', 8, 200, 200)
      expect(stageWrap.classes()).toContain('sandbox-dragging')
      window.dispatchEvent(new Event('blur'))
      await nextTick()
      expect(stageWrap.classes()).not.toContain('sandbox-dragging')
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toHaveLength(1)

      // 9. Exiting sandbox mid-drag emits drag-end and preserves next click
      interactionEvents.length = 0
      await dispatchPointer('pointerdown', 9, 200, 200)
      expect(stageWrap.classes()).toContain('sandbox-dragging')
      await wrapper.find('.sandbox-toggle-btn').trigger('click')
      await nextTick()
      expect(stageWrap.classes()).not.toContain('sandbox-dragging')
      expect(interactionEvents.some((e) => e.type === 'drag-end')).toBe(true)
      await stageWrap.trigger('click', { clientX: 210, clientY: 210 })
      expect(interactionEvents.filter((e) => e.type === 'poke')).toHaveLength(1)
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('Phase 3 OPT-SH-E6: toggles window perch and zero-keyhook work rhythm from the Desktop Window inspector tab', async () => {
    const wrapper = mount(Live2DPreview, {
      global: {
        stubs: {
          PixelPetStage: PixelPetStageStub,
          PixelPetThumbnail: true,
          Monitor: true,
          RefreshRight: true
        }
      }
    })
    await Promise.resolve()
    await nextTick()

    // Switch inspector tab to 桌面窗口
    const windowTab = wrapper.findAll('button').find((btn) => btn.text().includes('桌面窗口'))
    expect(windowTab).toBeDefined()
    await windowTab!.trigger('click')
    await nextTick()

    const perchBtn = wrapper
      .findAll('button.grouped-row')
      .find((btn) => btn.text().includes('窗口顶栏栖息'))
    const rhythmBtn = wrapper
      .findAll('button.grouped-row')
      .find((btn) => btn.text().includes('系统空闲节拍感知'))

    expect(perchBtn).toBeDefined()
    expect(rhythmBtn).toBeDefined()
    expect(perchBtn!.attributes('aria-pressed')).toBe('true')
    expect(rhythmBtn!.attributes('aria-pressed')).toBe('true')

    await perchBtn!.trigger('click')
    await Promise.resolve()
    await nextTick()
    expect(window.api.live2dPet.setWindowPerchEnabled).toHaveBeenCalledWith(false)
    expect(perchBtn!.attributes('aria-pressed')).toBe('false')

    await rhythmBtn!.trigger('click')
    await Promise.resolve()
    await nextTick()
    expect(window.api.live2dPet.setWorkRhythmEnabled).toHaveBeenCalledWith(false)
    expect(rhythmBtn!.attributes('aria-pressed')).toBe('false')

    wrapper.unmount()
  })
})
