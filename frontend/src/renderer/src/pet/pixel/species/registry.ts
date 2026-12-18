import type { PixelPetStyle } from '@shared/petRendererContract'

import { catProfile } from './catProfile'
import { dogProfile } from './dogProfile'
import { slimeProfile } from './slimeProfile'
import type { SpeciesProfile } from './speciesProfile'

export const SPECIES_PROFILES: Readonly<Record<PixelPetStyle, SpeciesProfile>> = {
  cat: catProfile,
  dog: dogProfile,
  slime: slimeProfile
}

export function getSpeciesProfile(style: PixelPetStyle): SpeciesProfile {
  return SPECIES_PROFILES[style]
}

export { catProfile, dogProfile, slimeProfile }
export * from './speciesProfile'
