import type { PetRendererType } from '@shared/petRendererContract'

import { Live2DRendererAdapter } from './live2d/Live2DRendererAdapter'
import { PixelPetRendererAdapter } from './pixel/PixelPetRendererAdapter'
import type { PetRendererAdapter } from './rendererContract'

export type PetRendererAdapterFactory = () => PetRendererAdapter

export class PetRendererRegistry {
  private readonly factories = new Map<PetRendererType, PetRendererAdapterFactory>()

  constructor() {
    this.register('pixel', () => new PixelPetRendererAdapter())
    this.register('live2d', () => new Live2DRendererAdapter())
  }

  register(type: PetRendererType, factory: PetRendererAdapterFactory): void {
    this.factories.set(type, factory)
  }

  has(type: PetRendererType): boolean {
    return this.factories.has(type)
  }

  listTypes(): PetRendererType[] {
    return [...this.factories.keys()]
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
