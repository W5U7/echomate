import { describe, expect, it } from 'vitest'

import {
  DEFAULT_PET_RENDERER_PREFERENCES,
  isPetRendererPreferences,
  isPetRendererPreferencesPatch,
  isPixelPetStyle,
  normalizePetRendererPreferences,
  resolvePetRenderTarget
} from './petRendererContract'

describe('petRendererContract', () => {
  it('validates type guards and preference normalization', () => {
    expect(isPixelPetStyle('cat')).toBe(true)
    expect(isPixelPetStyle('dragon')).toBe(false)

    expect(isPetRendererPreferences(DEFAULT_PET_RENDERER_PREFERENCES)).toBe(true)
    expect(
      isPetRendererPreferences({
        defaultPixelStyle: 'dog',
        pixelStyleOverride: null,
        extraKey: true
      })
    ).toBe(false)
    expect(
      isPetRendererPreferencesPatch({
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
        defaultPixelStyle: 'dog'
      })
    ).toEqual({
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
    expect(() =>
      resolvePetRenderTarget('my-char' as never, { preferences: { defaultPixelStyle: 'dog' } })
    ).toThrow('INVALID_LIVE2D_MODEL_ID:my-char')
  })
})
