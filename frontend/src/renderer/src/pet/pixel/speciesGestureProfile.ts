import type { PixelPetStyle } from '@shared/petRendererContract'

export interface SpeciesGestureProfile {
  /** Head zone top/bottom rows in 64x64 sprite grid coordinates (normal_0 baseline) */
  headZoneGridTop: number
  headZoneGridBottom: number
  /** Gaze look-at vertical center in 64x64 sprite grid coordinates (normal_0 baseline) */
  lookCenterGridY: number
  /** Horizontal stroke distance in CSS px inside head zone required to trigger headpat */
  headpatStrokeThresholdPx: number
  /** Consecutive poke combo count within window required to trigger angry/flustered/pancake reaction */
  pokeAngryComboThreshold: number
}

export const SPECIES_GESTURE_PROFILES: Readonly<Record<PixelPetStyle, SpeciesGestureProfile>> = {
  cat: {
    headZoneGridTop: 10,
    headZoneGridBottom: 34,
    lookCenterGridY: 30,
    headpatStrokeThresholdPx: 26,
    pokeAngryComboThreshold: 2
  },
  dog: {
    headZoneGridTop: 12,
    headZoneGridBottom: 36,
    lookCenterGridY: 30,
    headpatStrokeThresholdPx: 24,
    pokeAngryComboThreshold: 4
  },
  slime: {
    headZoneGridTop: 30,
    headZoneGridBottom: 55,
    lookCenterGridY: 44,
    headpatStrokeThresholdPx: 32,
    pokeAngryComboThreshold: 3
  }
}

export function getSpeciesGestureProfile(style: PixelPetStyle): SpeciesGestureProfile {
  return SPECIES_GESTURE_PROFILES[style]
}
