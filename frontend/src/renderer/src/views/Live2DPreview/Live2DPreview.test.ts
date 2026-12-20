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

  it('resets poke combo synchronously on style tile switch and applies slime sunken head zone', async () => {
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

    // Switch to slime via style tile click -> 60% InteractiveBounds height triggers headpat at >= 32px
    await styleTiles[2].trigger('click') // slime
    interactionEvents.length = 0

    const slimeBounds = computePixelInteractiveBounds(
      layout,
      getPixelPetManifest('slime').silhouetteByFrame.normal_0,
      0
    )
    const slimeHeadY = slimeBounds.top + (slimeBounds.bottom - slimeBounds.top) * 0.6

    const dispatchMove = async (clientX: number, clientY: number): Promise<void> => {
      const event = new MouseEvent('pointermove', { clientX, clientY, bubbles: true })
      stageWrap.element.dispatchEvent(event)
      await nextTick()
    }

    await dispatchMove(180, slimeHeadY)
    await dispatchMove(205, slimeHeadY) // 25px < 32px
    expect(interactionEvents.some((e) => e.type === 'headpat')).toBe(false)

    await dispatchMove(218, slimeHeadY) // +13px -> 38px >= 32px
    expect(interactionEvents.some((e) => e.type === 'headpat')).toBe(true)

    wrapper.unmount()
  })

  it('preserves user-selected non-calm emotion when triggering workbench micro-idle & napping previews', async () => {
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

    // Select 'happy' emotion tile (index 1 in emotionOptions: calm, happy, sad, angry, disappointed)
    const emotionTiles = wrapper.findAll('.emotion-tile')
    const happyTile = emotionTiles.find((tile) => tile.text().includes('开心'))
    expect(happyTile).toBeDefined()
    await happyTile!.trigger('click')
    await nextTick()
    expect(happyTile!.attributes('aria-checked')).toBe('true')

    // Click micro-idle & sleep preview dock actions ('彩蛋', '伸懒腰', '打哈欠', '打盹')
    const actionButtons = wrapper.findAll('.dock-action-btn')
    for (const label of ['彩蛋', '伸懒腰', '打哈欠', '打盹']) {
      const btn = actionButtons.find((b) => b.text().includes(label))
      expect(btn).toBeDefined()
      await btn!.trigger('click')
      await nextTick()
      // Selected 'happy' emotion MUST remain preserved (never forcefully overwritten to 'calm')
      expect(happyTile!.attributes('aria-checked')).toBe('true')
    }

    expect(interactionEvents.filter((e) => e.type === 'preview-action').length).toBe(4)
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
})
