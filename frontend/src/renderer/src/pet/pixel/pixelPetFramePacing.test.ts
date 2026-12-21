import { describe, expect, it } from 'vitest'

import {
  PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS,
  PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS,
  PIXEL_PET_DEEP_NAP_FRAME_INTERVAL_MS,
  PIXEL_PET_NAP_PARTICLE_FRAME_INTERVAL_MS,
  resolvePixelPetFrameIntervalMs
} from './pixelPetFramePacing'

describe('pixelPetFramePacing', () => {
  it('uses active 60fps cap for non-idle activities, interactive/physical states, particles, and active reactions', () => {
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'talking',
        idleState: 'base_aloof',
        particleCount: 0
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'thinking',
        idleState: 'base_eager',
        particleCount: 0
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'error',
        idleState: 'base_jiggle',
        particleCount: 0
      })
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
        idleState: 'headpat_purr',
        particleCount: 0
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'base_aloof',
        particleCount: 1
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'cat_loaf_nap',
        particleCount: 0,
        hasActiveReaction: true
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
  })

  it('throttles calm base idle, dozing, and passive puddle/turnaway states to 24fps when particle-free', () => {
    for (const idleState of [
      'base_aloof',
      'dozing',
      'slime_doze_puddle',
      'cat_ignore_turnaway'
    ] as const) {
      expect(
        resolvePixelPetFrameIntervalMs({ activity: 'idle', idleState, particleCount: 0 })
      ).toBe(PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS)
    }
  })

  it('throttles deep napping to 15fps when still and 30fps while Zzz/dream particles float', () => {
    for (const idleState of ['cat_loaf_nap', 'dog_dream_run', 'slime_nap_puddle'] as const) {
      expect(
        resolvePixelPetFrameIntervalMs({ activity: 'idle', idleState, particleCount: 0 })
      ).toBe(PIXEL_PET_DEEP_NAP_FRAME_INTERVAL_MS)
      expect(
        resolvePixelPetFrameIntervalMs({ activity: 'idle', idleState, particleCount: 1 })
      ).toBe(PIXEL_PET_NAP_PARTICLE_FRAME_INTERVAL_MS)
    }
  })
})
