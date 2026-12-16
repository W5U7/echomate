import { describe, expect, it } from 'vitest'

import { PetRendererRegistry, petRendererRegistry } from './petRendererRegistry'
import type { PetRenderState, PetRendererAdapter } from './rendererContract'

function createSampleState(overrides: Partial<PetRenderState> = {}): PetRenderState {
  return {
    variant: 'pet',
    renderer: 'pixel',
    modelId: 'pixel-cat',
    pixelStyle: 'cat',
    emotion: 'calm',
    activity: 'idle',
    talkingSignal: { sequence: 0, energy: 0 },
    scaleMultiplier: 1,
    expression: null,
    motionRequest: null,
    showOverlay: false,
    showStatusMessage: false,
    ...overrides
  }
}

describe('petRendererRegistry', () => {
  it('pre-registers pixel and live2d renderers by default', () => {
    expect(petRendererRegistry.has('pixel')).toBe(true)
    expect(petRendererRegistry.has('live2d')).toBe(true)
    expect(petRendererRegistry.listTypes()).toEqual(['pixel', 'live2d'])

    const pixelAdapter = petRendererRegistry.create('pixel')
    const live2dAdapter = petRendererRegistry.create('live2d')
    expect(pixelAdapter.type).toBe('pixel')
    expect(pixelAdapter.capabilities.supportsPixelHitMask).toBe(true)
    expect(live2dAdapter.type).toBe('live2d')
    expect(live2dAdapter.capabilities.supportsCustomExpressions).toBe(true)
  })

  it('supports mounting, updating, hit-testing, and unmounting PixelPetRendererAdapter', () => {
    const host = document.createElement('div')
    Object.defineProperty(host, 'clientWidth', { value: 360 })
    Object.defineProperty(host, 'clientHeight', { value: 520 })

    const adapter = petRendererRegistry.create('pixel')
    adapter.mount(host, createSampleState())

    expect(host.querySelector('canvas.pixel-pet-canvas')).not.toBeNull()
    expect(adapter.getStatus().ready).toBe(true)
    expect(adapter.hitTest(180, 390)).toBe(true)
    expect(adapter.hitTest(4, 4)).toBe(false)
    expect(adapter.getBubbleAnchor().maxBubbleBottomPx).toBeGreaterThan(120)

    adapter.updateState(
      createSampleState({
        pixelStyle: 'slime',
        emotion: 'happy',
        activity: 'talking',
        talkingSignal: { sequence: 1, energy: 1 }
      })
    )
    expect(adapter.getStatus().activity).toBe('talking')

    adapter.unmount()
    expect(adapter.getStatus().ready).toBe(false)
    expect(host.querySelector('canvas.pixel-pet-canvas')).toBeNull()
  })

  it('allows overriding or registering custom renderer factories in an isolated registry', () => {
    const customRegistry = new PetRendererRegistry()
    const stubAdapter: PetRendererAdapter = {
      type: 'pixel',
      capabilities: {
        supportsPixelHitMask: false,
        supportsLipSync: false,
        supportsCustomExpressions: false,
        supportsMotions: false
      },
      mount: () => undefined,
      updateState: () => undefined,
      resize: () => undefined,
      hitTest: () => false,
      getInteractiveBounds: () => ({ kind: 'rect', left: 0, top: 0, right: 0, bottom: 0 }),
      getBubbleAnchor: () => ({ centerXRatio: 0.5, headTopPx: 10, maxBubbleBottomPx: 48 }),
      getStatus: () => ({ ready: true, activity: 'idle', statusMessage: '' }),
      unmount: () => undefined
    }

    customRegistry.register('pixel', () => stubAdapter)
    expect(customRegistry.create('pixel')).toBe(stubAdapter)
  })
})
