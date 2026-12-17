import { describe, expect, it } from 'vitest'

import {
  decodeLive2DPetWindowState,
  parseLive2DPetWindowState,
  serializeLive2DPetWindowState
} from './windowStateContract'

describe('windowStateContract', () => {
  it('decodes legacy live2d-pet-window.json without rendererPreferences', () => {
    const parsed = parseLive2DPetWindowState(
      JSON.stringify({
        bounds: { x: 120, y: 240, width: 360, height: 520 },
        alwaysOnTop: true,
        scaleMultiplier: 1
      })
    )

    expect(parsed).toEqual({
      bounds: { x: 120, y: 240, width: 360, height: 520 },
      alwaysOnTop: true,
      gravityEnabled: undefined,
      scaleMultiplier: 1,
      rendererPreferences: undefined
    })
  })

  it('round-trips live2d pet window state with gravityEnabled and rendererPreferences', () => {
    const serialized = serializeLive2DPetWindowState({
      alwaysOnTop: true,
      gravityEnabled: true,
      scaleMultiplier: 0.8,
      rendererPreferences: {
        rendererMode: 'pixel',
        defaultPixelStyle: 'dog',
        pixelStyleOverride: 'slime',
        preferredLive2DModelId: 'haru'
      }
    })

    expect(parseLive2DPetWindowState(serialized)).toEqual({
      bounds: undefined,
      alwaysOnTop: true,
      gravityEnabled: true,
      scaleMultiplier: 0.8,
      rendererPreferences: {
        rendererMode: 'pixel',
        defaultPixelStyle: 'dog',
        pixelStyleOverride: 'slime',
        preferredLive2DModelId: 'haru'
      }
    })
  })

  it('rejects non-boolean gravityEnabled values', () => {
    expect(() =>
      decodeLive2DPetWindowState({
        gravityEnabled: 'yes'
      })
    ).toThrow('INVALID_LIVE2D_PET_GRAVITY_ENABLED')
  })

  it('rejects invalid rendererPreferences payloads', () => {
    expect(() =>
      decodeLive2DPetWindowState({
        rendererPreferences: {
          rendererMode: 'pixel',
          defaultPixelStyle: 'cat',
          pixelStyleOverride: null,
          preferredLive2DModelId: 'pixel-cat'
        }
      })
    ).toThrow('INVALID_LIVE2D_PET_RENDERER_PREFERENCES')
  })
})
