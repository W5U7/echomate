import type { PetActivity } from '@shared/petRendererContract'

import type { IdleBehaviorState } from './idleBehaviorDirector'
import { isCalmIdleState, isDeepNapState, type SpeciesIdleStateId } from './species/speciesProfile'

/**
 * Target frame intervals for adaptive pixel-pet rendering:
 * - Active (~60fps cap): 14ms avoids skipping 60Hz VSync (~16.6ms) while capping 120/144/240Hz displays.
 * - Calm idle (~24fps): 40ms keeps gentle breathing, dozing puddles, and blinks crisp while cutting idle redraws by 60-85%.
 * - Deep nap (~15fps): 65ms during motionless deep sleep between Zzz/dream particles (~30fps while Zzz floats).
 */
export const PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS = 14
export const PIXEL_PET_NAP_PARTICLE_FRAME_INTERVAL_MS = 32
export const PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS = 40
export const PIXEL_PET_DEEP_NAP_FRAME_INTERVAL_MS = 65

export type FramePacingIdleState = IdleBehaviorState | SpeciesIdleStateId

export interface PixelPetFramePacingInput {
  activity: PetActivity
  idleState: FramePacingIdleState
  particleCount: number
  hasActiveReaction?: boolean
}

export function resolvePixelPetFrameIntervalMs(input: PixelPetFramePacingInput): number {
  if (input.activity !== 'idle' || input.hasActiveReaction) {
    return PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS
  }

  if (isDeepNapState(input.idleState)) {
    return input.particleCount > 0
      ? PIXEL_PET_NAP_PARTICLE_FRAME_INTERVAL_MS
      : PIXEL_PET_DEEP_NAP_FRAME_INTERVAL_MS
  }

  if (input.particleCount > 0) {
    return PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS
  }

  if (isCalmIdleState(input.idleState)) {
    return PIXEL_PET_CALM_IDLE_FRAME_INTERVAL_MS
  }

  return PIXEL_PET_ACTIVE_FRAME_INTERVAL_MS
}

export function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden === true
}
