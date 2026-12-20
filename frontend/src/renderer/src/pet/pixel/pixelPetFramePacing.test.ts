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
  })

  it('throttles calm base idle and dozing to 24fps when no particles are active', () => {
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'base_aloof',
        particleCount: 0
      })
    ).toBe(PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({ activity: 'idle', idleState: 'dozing', particleCount: 0 })
    ).toBe(PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS)
  })

  it('throttles deep napping to 15fps when still and 30fps while Zzz/dream particles float', () => {
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'cat_loaf_nap',
        particleCount: 0
      })
    ).toBe(PIXEL_PET_DEEP_NAP_FRAME_INTERVAL_MS)
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'cat_loaf_nap',
        particleCount: 1
      })
    ).toBe(PIXEL_PET_NAP_PARTICLE_FRAME_INTERVAL_MS)
  })

  it('maps Phase 3 species-exclusive sleep, puddle, base, and reaction states to the 4 power tiers', () => {
    // Deep sleep species states: 65ms still, 32ms with particles
    for (const deepNapState of ['cat_loaf_nap', 'dog_dream_run', 'slime_nap_puddle'] as const) {
      expect(
        resolvePixelPetFrameIntervalMs({
          activity: 'idle',
          idleState: deepNapState,
          particleCount: 0
        })
      ).toBe(PIXEL_PET_DEEP_NAP_FRAME_INTERVAL_MS)
      expect(
        resolvePixelPetFrameIntervalMs({
          activity: 'idle',
          idleState: deepNapState,
          particleCount: 1
        })
      ).toBe(PIXEL_PET_NAP_PARTICLE_FRAME_INTERVAL_MS)
    }

    // Calm idle / shallow puddle / aloof turnaway states: 40ms when particle-free
    for (const calmState of [
      'base_aloof',
      'base_eager',
      'base_jiggle',
      'slime_doze_puddle',
      'cat_ignore_turnaway'
    ] as const) {
      expect(
        resolvePixelPetFrameIntervalMs({
          activity: 'idle',
          idleState: calmState,
          particleCount: 0
        })
      ).toBe(PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS)
    }

    // Active species states & active sleep reactions lock to 14ms (~60fps cap)
    for (const activeState of [
      'cat_stalk_butterfly',
      'dog_attention_beg',
      'slime_jiggle_settle',
      'micro_reaction'
    ] as const) {
      expect(
        resolvePixelPetFrameIntervalMs({
          activity: 'idle',
          idleState: activeState,
          particleCount: 0
        })
      ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
    }
    expect(
      resolvePixelPetFrameIntervalMs({
        activity: 'idle',
        idleState: 'cat_loaf_nap',
        particleCount: 0,
        hasActiveReaction: true
      })
    ).toBe(PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS)
  })
})
