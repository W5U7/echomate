import { describe, expect, it } from 'vitest'

import { isLive2DModelId } from './live2dModelContract'
import {
  DEFAULT_PET_RENDERER_PREFERENCES,
  PIXEL_PET_MODEL_IDS,
  PIXEL_PET_STYLES,
  isPetRendererMode,
  isPetRendererPreferences,
  isPetRendererPreferencesPatch,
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
      expect(modelIdToPixelStyle(modelId)).toBe(style)
    }
    expect(modelIdToPixelStyle('default')).toBeNull()
    expect(modelIdToPixelStyle('haru')).toBeNull()
  })

  it('validates type guards and preference normalization', () => {
    expect(isPixelPetStyle('cat')).toBe(true)
    expect(isPixelPetStyle('dragon')).toBe(false)
    expect(isPetRendererMode('auto')).toBe(true)
    expect(isPetRendererMode('pixel')).toBe(true)
    expect(isPetRendererMode('live2d')).toBe(false)
    expect(isPetRendererMode('force')).toBe(false)

    expect(isPetRendererPreferences(DEFAULT_PET_RENDERER_PREFERENCES)).toBe(true)
    expect(
      isPetRendererPreferences({
        rendererMode: 'pixel',
        defaultPixelStyle: 'dog',
        pixelStyleOverride: null,
        extraKey: true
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
        defaultPixelStyle: 'dog'
      })
    ).toEqual({
      rendererMode: 'pixel',
      defaultPixelStyle: 'dog',
      pixelStyleOverride: null
    })
  })

  it('resolves default, pixel, and override styles cleanly', () => {
    expect(resolvePetRenderTarget('default')).toEqual({ pixelStyle: 'cat' })
    expect(
      resolvePetRenderTarget('default', { preferences: { defaultPixelStyle: 'slime' } })
    ).toEqual({ pixelStyle: 'slime' })
    expect(resolvePetRenderTarget('pixel-dog')).toEqual({ pixelStyle: 'dog' })
    expect(
      resolvePetRenderTarget('pixel-cat', { preferences: { pixelStyleOverride: 'slime' } })
    ).toEqual({ pixelStyle: 'slime' })
    expect(
      resolvePetRenderTarget('my-char', { preferences: { defaultPixelStyle: 'dog' } })
    ).toEqual({ pixelStyle: 'dog' })
  })
})
