import { describe, expect, it } from 'vitest'

import {
  decodeLive2DPetWindowState,
  parseLive2DPetWindowState,
  serializeLive2DPetWindowState
} from './windowStateContract'

describe('windowStateContract', () => {
  it('decodes live2d-pet-window.json without optional rendererPreferences', () => {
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

  it('rejects unknown fields in persisted rendererPreferences', () => {
    expect(() =>
      parseLive2DPetWindowState(
        JSON.stringify({
          alwaysOnTop: true,
          scaleMultiplier: 1.2,
          rendererPreferences: {
            unknownField: 'stale',
            defaultPixelStyle: 'dog',
            pixelStyleOverride: null
          }
        })
      )
    ).toThrow('INVALID_LIVE2D_PET_RENDERER_PREFERENCES')
  })

  it('round-trips live2d pet window state with gravityEnabled and rendererPreferences', () => {
    const serialized = serializeLive2DPetWindowState({
      alwaysOnTop: true,
      gravityEnabled: true,
      scaleMultiplier: 0.8,
      rendererPreferences: {
        defaultPixelStyle: 'dog',
        pixelStyleOverride: 'slime'
      }
    })

    expect(parseLive2DPetWindowState(serialized)).toEqual({
      bounds: undefined,
      alwaysOnTop: true,
      gravityEnabled: true,
      scaleMultiplier: 0.8,
      rendererPreferences: {
        defaultPixelStyle: 'dog',
        pixelStyleOverride: 'slime'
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
          defaultPixelStyle: 'dragon',
          pixelStyleOverride: null
        }
      })
    ).toThrow('INVALID_LIVE2D_PET_RENDERER_PREFERENCES')
  })

  it('round-trips Phase 3 windowPerchEnabled and workRhythmEnabled and rejects non-booleans', () => {
    const serialized = serializeLive2DPetWindowState({
      alwaysOnTop: true,
      gravityEnabled: true,
      windowPerchEnabled: false,
      workRhythmEnabled: true,
      scaleMultiplier: 1
    })

    expect(parseLive2DPetWindowState(serialized)).toEqual({
      bounds: undefined,
      alwaysOnTop: true,
      gravityEnabled: true,
      windowPerchEnabled: false,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      rendererPreferences: undefined
    })

    expect(() => decodeLive2DPetWindowState({ windowPerchEnabled: 'no' })).toThrow(
      'INVALID_LIVE2D_PET_WINDOW_PERCH_ENABLED'
    )
    expect(() => decodeLive2DPetWindowState({ workRhythmEnabled: 0 })).toThrow(
      'INVALID_LIVE2D_PET_WORK_RHYTHM_ENABLED'
    )
  })
})
