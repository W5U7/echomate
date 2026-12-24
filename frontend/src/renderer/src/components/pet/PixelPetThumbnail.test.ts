// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import PixelPetThumbnail from './PixelPetThumbnail.vue'

describe('PixelPetThumbnail DPR scaling and crisp buffer sizing', () => {
  const originalDprDescriptor = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio')

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'high',
      fillStyle: '#000000',
      globalAlpha: 1,
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn()
    } as unknown as CanvasRenderingContext2D)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (originalDprDescriptor) {
      Object.defineProperty(window, 'devicePixelRatio', originalDprDescriptor)
    } else {
      Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true })
    }
  })

  it.each([
    { size: 44, dpr: 1, expectedPx: 44 },
    { size: 44, dpr: 1.5, expectedPx: 66 },
    { size: 44, dpr: 2, expectedPx: 88 },
    { size: 48, dpr: 1, expectedPx: 48 },
    { size: 48, dpr: 1.5, expectedPx: 72 },
    { size: 48, dpr: 2, expectedPx: 96 }
  ])(
    'multiplies canvas backing store by DPR ($dpr) for size=$size while preserving CSS dimensions',
    async ({ size, dpr, expectedPx }) => {
      Object.defineProperty(window, 'devicePixelRatio', {
        value: dpr,
        configurable: true
      })

      const wrapper = mount(PixelPetThumbnail, {
        props: {
          styleId: 'cat',
          size
        }
      })
      await nextTick()

      const canvas = wrapper.find('canvas').element as HTMLCanvasElement
      expect(canvas.width).toBe(expectedPx)
      expect(canvas.height).toBe(expectedPx)
      expect(canvas.style.width).toBe(`${size}px`)
      expect(canvas.style.height).toBe(`${size}px`)

      wrapper.unmount()
    }
  )

  it('tracks monitor DPR changes via matchMedia even without a window resize event', async () => {
    const listenerBox: { current: (() => void) | null } = { current: null }
    const removeListenerSpy = vi.fn(() => {
      listenerBox.current = null
    })
    const origMatchMedia = window.matchMedia
    Object.defineProperty(window, 'devicePixelRatio', { value: 1, configurable: true })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({
        matches: true,
        addEventListener: (_event: string, listener: () => void) => {
          listenerBox.current = listener
        },
        removeEventListener: removeListenerSpy
      }))
    })

    try {
      const wrapper = mount(PixelPetThumbnail, {
        props: { styleId: 'dog', size: 48 }
      })
      await nextTick()
      const canvas = wrapper.find('canvas').element as HTMLCanvasElement
      expect(canvas.width).toBe(48)

      Object.defineProperty(window, 'devicePixelRatio', { value: 1.5, configurable: true })
      listenerBox.current?.()
      await nextTick()
      expect(canvas.width).toBe(72)
      expect(canvas.height).toBe(72)

      wrapper.unmount()
      expect(removeListenerSpy).toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: origMatchMedia
      })
    }
  })
})
