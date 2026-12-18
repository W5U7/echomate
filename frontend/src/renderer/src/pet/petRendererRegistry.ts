import type { PetRendererType } from '@shared/petRendererContract'

import { PixelPetRendererAdapter } from './pixel/PixelPetRendererAdapter'
import type { PetRendererAdapter } from './rendererContract'

export type PetRendererAdapterFactory = () => PetRendererAdapter

export class PetRendererRegistry {
  private readonly factories = new Map<PetRendererType, PetRendererAdapterFactory>()

  constructor() {
    this.register('pixel', () => new PixelPetRendererAdapter())
  }

  register(type: PetRendererType, factory: PetRendererAdapterFactory): void {
    this.factories.set(type, factory)
  }

  create(type: PetRendererType): PetRendererAdapter {
    const factory = this.factories.get(type)
    if (!factory) {
      throw new Error(`PET_RENDERER_NOT_REGISTERED:${type}`)
    }
    return factory()
  }
}

export const petRendererRegistry = new PetRendererRegistry()
