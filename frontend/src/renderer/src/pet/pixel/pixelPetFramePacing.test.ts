import { describe, expect, it } from 'vitest'

import {
  PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS,
  PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS,
  PIXEL_PET_DEEP_NAP_FRAME_INTERVAL_MS,
  PIXEL_PET_NAP_PARTICLE_FRAME_INTERVAL_MS,
  resolvePixelPetFrameIntervalMs
} from './pixelPetFramePacing'

describe('pixelPetFramePacing', () => {
  it('uses active 60fps cap for non-idle activities and interactive/physical states', () => {
    expect(
      resolvePixelPetFrameIntervalMs({ activity: 'talking', idleState: 'base', particleCount: 0 })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({ activity: 'thinking', idleState: 'base', particleCount: 0 })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({ activity: 'error', idleState: 'base', particleCount: 0 })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'physics_bounce',
        particleCount: 0
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'headpat',
        particleCount: 0
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'base',
        particleCount: 1
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
  })

  it('throttles calm base idle and dozing to 24fps when no particles are active', () => {
    expect(
      resolvePixelPetFrameIntervalMs({ activity: 'idle', idleState: 'base', particleCount: 0 })
    ).toBe(PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({ activity: 'idle', idleState: 'dozing', particleCount: 0 })
    ).toBe(PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS)
  })

  it('throttles deep napping to 15fps when still and 30fps while Zzz/dream particles float', () => {
    expect(
      resolvePixelPetFrameIntervalMs({ activity: 'idle', idleState: 'napping', particleCount: 0 })
    ).toBe(PIXEL_PET_DEEP_NAP_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({ activity: 'idle', idleState: 'napping', particleCount: 1 })
    ).toBe(PIXEL_PET_NAP_PARTICLE_FRAME_INTERVAL_MS)
  })
})
