import type { PixelPetBodyFrameKey } from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PetBodyHitZone } from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

export interface SpeciesHitZoneRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface SpeciesBodyHitZones {
  crown_ear: SpeciesHitZoneRect
  head_cheek: SpeciesHitZoneRect
  belly: SpeciesHitZoneRect
  tail_rear: SpeciesHitZoneRect
}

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
  /** 4-region anatomical sub-zones in 64x64 sprite grid coordinates (normal_0 baseline) */
  hitZones: SpeciesBodyHitZones
}

export const SPECIES_GESTURE_PROFILES: Readonly<Record<PixelPetStyle, SpeciesGestureProfile>> = {
  cat: {
    headZoneGridTop: 10,
    headZoneGridBottom: 38,
    lookCenterGridY: 30,
    headpatStrokeThresholdPx: 26,
    pokeAngryComboThreshold: 2,
    hitZones: {
      crown_ear: { left: 10, top: 6, right: 53, bottom: 22 },
      head_cheek: { left: 12, top: 23, right: 50, bottom: 40 },
      belly: { left: 12, top: 41, right: 47, bottom: 61 },
      tail_rear: { left: 48, top: 26, right: 62, bottom: 61 }
    }
  },
  dog: {
    headZoneGridTop: 12,
    headZoneGridBottom: 36,
    lookCenterGridY: 30,
    headpatStrokeThresholdPx: 24,
    pokeAngryComboThreshold: 4,
    hitZones: {
      crown_ear: { left: 8, top: 8, right: 54, bottom: 22 },
      head_cheek: { left: 11, top: 23, right: 51, bottom: 40 },
      belly: { left: 10, top: 41, right: 47, bottom: 61 },
      tail_rear: { left: 48, top: 26, right: 63, bottom: 61 }
    }
  },
  slime: {
    headZoneGridTop: 30,
    headZoneGridBottom: 55,
    lookCenterGridY: 44,
    headpatStrokeThresholdPx: 32,
    pokeAngryComboThreshold: 3,
    hitZones: {
      crown_ear: { left: 18, top: 12, right: 45, bottom: 30 },
      head_cheek: { left: 8, top: 31, right: 55, bottom: 49 },
      belly: { left: 6, top: 50, right: 57, bottom: 61 },
      tail_rear: { left: 48, top: 39, right: 60, bottom: 61 }
    }
  }
}

export function getSpeciesGestureProfile(style: PixelPetStyle): SpeciesGestureProfile {
  return SPECIES_GESTURE_PROFILES[style]
}

function pointInZone(x: number, y: number, rect: SpeciesHitZoneRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

/**
 * Classifies an inverse-transformed 64x64 sprite grid coordinate (gridX, gridY) into one of the
 * 4 anatomical hit sub-zones (crown_ear, head_cheek, belly, tail_rear) for the active species.
 */
export function resolveSpeciesHitZone(
  style: PixelPetStyle,
  gridX: number,
  gridY: number,
  options?: {
    bodyFrame?: PixelPetBodyFrameKey
    xShift?: number
    yShift?: number
  }
): PetBodyHitZone {
  const xShift = options?.xShift ?? 0
  const yShift = options?.yShift ?? 0
  const nx = gridX - xShift
  const ny = gridY - yShift
  const { hitZones } = SPECIES_GESTURE_PROFILES[style]

  // Cat back-turned pose (action_0) flips its tail to the left flank
  if (style === 'cat' && options?.bodyFrame === 'action_0') {
    if (gridX <= 18 && gridY >= 24 && gridY <= 61) {
      return 'tail_rear'
    }
  }

  // Priority order: tail/rear flank -> crown/ear top -> head/cheek face -> belly torso
  if (style !== 'slime' && pointInZone(nx, ny, hitZones.tail_rear)) {
    return 'tail_rear'
  }
  if (pointInZone(nx, ny, hitZones.crown_ear)) {
    return 'crown_ear'
  }
  if (style === 'slime' && pointInZone(nx, ny, hitZones.tail_rear) && nx >= 49) {
    return 'tail_rear'
  }
  if (pointInZone(nx, ny, hitZones.head_cheek)) {
    return 'head_cheek'
  }
  if (pointInZone(nx, ny, hitZones.belly)) {
    return 'belly'
  }

  // Fallback by vertical band if point sits on dilated fringe edge
  if (ny <= hitZones.crown_ear.bottom) return 'crown_ear'
  if (ny <= hitZones.head_cheek.bottom) return 'head_cheek'
  if (nx >= hitZones.tail_rear.left) return 'tail_rear'
  return 'belly'
}
