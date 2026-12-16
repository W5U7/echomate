import { describe, expect, it } from 'vitest'

import { isLive2DModelId } from './live2dModelContract'
import {
  DEFAULT_PET_RENDERER_PREFERENCES,
  PIXEL_PET_MODEL_IDS,
  PIXEL_PET_STYLES,
  isPetRendererMode,
  isPetRendererPreferences,
  isPetRendererPreferencesPatch,
  isPetRendererType,
  isPixelPetModelId,
  isPixelPetStyle,
  modelIdToPixelStyle,
  normalizePetRendererPreferences,
  pixelStyleToModelId,
  resolvePetRenderTarget
} from './petRendererContract'

describe('petRendererContract', () => {
  it('ensures all pixel pet model IDs satisfy the shared Live2DModelId pattern', () => {
    for (const style of PIXEL_PET_STYLES) {
      const modelId = pixelStyleToModelId(style)
      expect(modelId).toBe(PIXEL_PET_MODEL_IDS[style])
      expect(isLive2DModelId(modelId)).toBe(true)
      expect(isPixelPetModelId(modelId)).toBe(true)
      expect(modelIdToPixelStyle(modelId)).toBe(style)
    }
    expect(isPixelPetModelId('default')).toBe(false)
    expect(isPixelPetModelId('haru')).toBe(false)
    expect(modelIdToPixelStyle('haru')).toBeNull()
  })

  it('validates type guards and preference normalization', () => {
    expect(isPixelPetStyle('cat')).toBe(true)
    expect(isPixelPetStyle('dragon')).toBe(false)
    expect(isPetRendererType('pixel')).toBe(true)
    expect(isPetRendererType('live2d')).toBe(true)
    expect(isPetRendererType('webgl')).toBe(false)
    expect(isPetRendererMode('auto')).toBe(true)
    expect(isPetRendererMode('force')).toBe(false)

    expect(isPetRendererPreferences(DEFAULT_PET_RENDERER_PREFERENCES)).toBe(true)
    expect(
      isPetRendererPreferences({
        rendererMode: 'live2d',
        defaultPixelStyle: 'dog',
        pixelStyleOverride: null,
        preferredLive2DModelId: 'pixel-cat'
      })
    ).toBe(false)
    expect(
      isPetRendererPreferencesPatch({
        rendererMode: 'pixel',
        pixelStyleOverride: 'slime'
      })
    ).toBe(true)
    expect(
      isPetRendererPreferencesPatch({
        unknownField: true
      })
    ).toBe(false)

    expect(
      normalizePetRendererPreferences({
        rendererMode: 'pixel',
        preferredLive2DModelId: 'pixel-dog'
      })
    ).toEqual({
      rendererMode: 'pixel',
      defaultPixelStyle: 'cat',
      pixelStyleOverride: null,
      preferredLive2DModelId: null
    })
  })

  it('resolves default and pixel model IDs to pixel renderer in auto mode', () => {
    expect(resolvePetRenderTarget('default')).toEqual({
      renderer: 'pixel',
      pixelStyle: 'cat',
      live2dModelId: null,
      effectiveModelId: 'pixel-cat',
      resolutionSource: 'default-pixel-fallback'
    })

    expect(
      resolvePetRenderTarget('default', {
        preferences: { defaultPixelStyle: 'slime' }
      })
    ).toEqual({
      renderer: 'pixel',
      pixelStyle: 'slime',
      live2dModelId: null,
      effectiveModelId: 'pixel-slime',
      resolutionSource: 'default-pixel-fallback'
    })

    expect(resolvePetRenderTarget('pixel-dog')).toEqual({
      renderer: 'pixel',
      pixelStyle: 'dog',
      live2dModelId: null,
      effectiveModelId: 'pixel-dog',
      resolutionSource: 'pixel-model-id'
    })

    expect(
      resolvePetRenderTarget('pixel-cat', {
        preferences: { pixelStyleOverride: 'slime' }
      })
    ).toEqual({
      renderer: 'pixel',
      pixelStyle: 'slime',
      live2dModelId: null,
      effectiveModelId: 'pixel-slime',
      resolutionSource: 'renderer-override'
    })
  })

  it('preserves explicit Live2D model IDs in auto mode', () => {
    expect(resolvePetRenderTarget('my-char')).toEqual({
      renderer: 'live2d',
      pixelStyle: 'cat',
      live2dModelId: 'my-char',
      effectiveModelId: 'my-char',
      resolutionSource: 'live2d-model-id'
    })
  })

  it('respects forced pixel mode override even for explicit Live2D or persisted pixel characters', () => {
    expect(
      resolvePetRenderTarget('my-char', {
        preferences: { rendererMode: 'pixel', defaultPixelStyle: 'dog' }
      })
    ).toEqual({
      renderer: 'pixel',
      pixelStyle: 'dog',
      live2dModelId: null,
      effectiveModelId: 'pixel-dog',
      resolutionSource: 'renderer-override'
    })

    expect(
      resolvePetRenderTarget('pixel-cat', {
        preferences: { rendererMode: 'pixel', pixelStyleOverride: 'slime' }
      })
    ).toEqual({
      renderer: 'pixel',
      pixelStyle: 'slime',
      live2dModelId: null,
      effectiveModelId: 'pixel-slime',
      resolutionSource: 'renderer-override'
    })
  })

  it('never leaks pixel-* IDs into live2dModelId when forced into live2d mode', () => {
    expect(
      resolvePetRenderTarget('pixel-cat', {
        preferences: { rendererMode: 'live2d' },
        installedLive2DModelIds: []
      })
    ).toEqual({
      renderer: 'live2d',
      pixelStyle: 'cat',
      live2dModelId: null,
      effectiveModelId: 'default',
      resolutionSource: 'renderer-override'
    })

    expect(
      resolvePetRenderTarget('pixel-cat', {
        preferences: { rendererMode: 'live2d' },
        installedLive2DModelIds: ['haru', 'shizuku']
      })
    ).toEqual({
      renderer: 'live2d',
      pixelStyle: 'cat',
      live2dModelId: 'haru',
      effectiveModelId: 'haru',
      resolutionSource: 'renderer-override'
    })

    expect(
      resolvePetRenderTarget('default', {
        preferences: { rendererMode: 'live2d', preferredLive2DModelId: 'shizuku' },
        installedLive2DModelIds: ['haru', 'shizuku']
      })
    ).toEqual({
      renderer: 'live2d',
      pixelStyle: 'cat',
      live2dModelId: 'shizuku',
      effectiveModelId: 'shizuku',
      resolutionSource: 'renderer-override'
    })

    expect(
      resolvePetRenderTarget('my-char', {
        preferences: { rendererMode: 'live2d', preferredLive2DModelId: 'shizuku' }
      })
    ).toEqual({
      renderer: 'live2d',
      pixelStyle: 'cat',
      live2dModelId: 'my-char',
      effectiveModelId: 'my-char',
      resolutionSource: 'renderer-override'
    })
  })
})
