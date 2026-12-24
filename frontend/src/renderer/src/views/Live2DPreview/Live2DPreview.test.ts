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
      return () => h('div', { class: 'pixel-pet-stage-stub', 'data-style': props.pixelStyle })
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
            scaleMultiplier: 1,
            context: { characterId: null, modelId: 'default', emotion: 'calm' },
            rendererPreferences: {
              defaultPixelStyle: 'dog',
              pixelStyleOverride: null
            }
          }),
          onStateSync: vi.fn().mockReturnValue(() => undefined),
          setRendererPreferences: vi.fn(),
          setAlwaysOnTop: vi.fn(),
          setGravityEnabled: vi.fn(),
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
})
