import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import {
  computePixelInteractiveBounds,
  computePixelPetLayout
} from '@renderer/pet/pixel/pixelPetHitMask'
import type { PixelPetStyle } from '@shared/petRendererContract'

import { useLive2DPetPointer } from './useLive2DPetPointer'

describe('useLive2DPetPointer multi-pointer and blur safety', () => {
  const setIgnoreMouseEvents = vi.fn()
  const startDrag = vi.fn()
  const moveDrag = vi.fn()
  const endDrag = vi.fn()
  const showContextMenu = vi.fn()

  beforeEach(() => {
    setIgnoreMouseEvents.mockClear()
    startDrag.mockClear()
    moveDrag.mockClear()
    endDrag.mockClear()
    showContextMenu.mockClear()
    vi.stubGlobal('window', window)
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        live2dPet: {
          setIgnoreMouseEvents,
          startDrag,
          moveDrag,
          endDrag,
          showContextMenu
        }
      }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps pointerup listener active when a different pointerId releases first', () => {
    const controller = useLive2DPetPointer({
      getBubbleElement: () => null,
      hitTestPet: () => true
    })
    controller.start()

    const downEvent = new MouseEvent('pointerdown', {
      button: 0,
      clientX: 100,
      clientY: 100,
      screenX: 100,
      screenY: 100
    }) as PointerEvent
    Object.defineProperty(downEvent, 'pointerId', { value: 1 })
    controller.handlePointerDown(downEvent)

    const moveEvent = new MouseEvent('pointermove', {
      clientX: 120,
      clientY: 120,
      screenX: 120,
      screenY: 120
    }) as PointerEvent
    Object.defineProperty(moveEvent, 'pointerId', { value: 1 })
    window.dispatchEvent(moveEvent)
    expect(controller.isDragging.value).toBe(true)

    // Secondary pointer releases first — must NOT drop listener for pointerId 1
    const otherUp = new MouseEvent('pointerup', { clientX: 50, clientY: 50 }) as PointerEvent
    Object.defineProperty(otherUp, 'pointerId', { value: 2 })
    window.dispatchEvent(otherUp)
    expect(controller.isDragging.value).toBe(true)

    // Primary pointer releases — drag ends cleanly
    const primaryUp = new MouseEvent('pointerup', { clientX: 120, clientY: 120 }) as PointerEvent
    Object.defineProperty(primaryUp, 'pointerId', { value: 1 })
    window.dispatchEvent(primaryUp)
    expect(controller.isDragging.value).toBe(false)
    expect(endDrag).toHaveBeenCalledTimes(1)

    controller.stop()
  })

  it('cancels active drag and restores click-through when window loses focus', () => {
    const controller = useLive2DPetPointer({
      getBubbleElement: () => null,
      hitTestPet: () => true
    })
    controller.start()

    const downEvent = new MouseEvent('pointerdown', {
      button: 0,
      clientX: 100,
      clientY: 100,
      screenX: 100,
      screenY: 100
    }) as PointerEvent
    Object.defineProperty(downEvent, 'pointerId', { value: 1 })
    controller.handlePointerDown(downEvent)

    const moveEvent = new MouseEvent('pointermove', {
      clientX: 130,
      clientY: 130,
      screenX: 130,
      screenY: 130
    }) as PointerEvent
    Object.defineProperty(moveEvent, 'pointerId', { value: 1 })
    window.dispatchEvent(moveEvent)
    expect(controller.isDragging.value).toBe(true)

    window.dispatchEvent(new Event('blur'))
    expect(controller.isDragging.value).toBe(false)
    expect(endDrag).toHaveBeenCalledTimes(1)
    expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

    controller.stop()
  })

  it('treats rapid taps on the pet as poke combos', () => {
    const onInteraction = vi.fn()
    const controller = useLive2DPetPointer({
      getBubbleElement: () => null,
      hitTestPet: () => true,
      onInteraction
    })
    controller.start()

    for (let tap = 1; tap <= 2; tap += 1) {
      const downEvent = new MouseEvent('pointerdown', {
        button: 0,
        clientX: 100,
        clientY: 100,
        screenX: 100,
        screenY: 100
      }) as PointerEvent
      Object.defineProperty(downEvent, 'pointerId', { value: tap })
      controller.handlePointerDown(downEvent)

      const upEvent = new MouseEvent('pointerup', {
        button: 0,
        clientX: 100,
        clientY: 100,
        screenX: 100,
        screenY: 100
      }) as PointerEvent
      Object.defineProperty(upEvent, 'pointerId', { value: tap })
      window.dispatchEvent(upEvent)
    }

    expect(onInteraction).toHaveBeenCalledTimes(2)
    expect(onInteraction).toHaveBeenNthCalledWith(1, { type: 'poke', comboCount: 1 })
    expect(onInteraction).toHaveBeenNthCalledWith(2, { type: 'poke', comboCount: 2 })

    controller.stop()
  })

  it('resets poke combo on pixelStyle switch and applies slime head zone during hover strokes', () => {
    const onInteraction = vi.fn()
    let currentStyle: PixelPetStyle = 'dog'
    const layout = computePixelPetLayout(360, 520, 'pet')
    const slimeBounds = computePixelInteractiveBounds(
      layout,
      getPixelPetManifest('slime').silhouetteByFrame.normal_0
    )

    const rafCallbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const controller = useLive2DPetPointer({
      getBubbleElement: () => null,
      hitTestPet: () => true,
      getInteractiveBounds: () => slimeBounds,
      getPixelStyle: () => currentStyle,
      onInteraction
    })
    controller.start()

    const tapOnce = (pointerId: number): void => {
      const down = new MouseEvent('pointerdown', {
        button: 0,
        clientX: 180,
        clientY: 320,
        screenX: 180,
        screenY: 320
      }) as PointerEvent
      Object.defineProperty(down, 'pointerId', { value: pointerId })
      controller.handlePointerDown(down)

      const up = new MouseEvent('pointerup', {
        button: 0,
        clientX: 180,
        clientY: 320,
        screenX: 180,
        screenY: 320
      }) as PointerEvent
      Object.defineProperty(up, 'pointerId', { value: pointerId })
      window.dispatchEvent(up)
    }

    // Two taps on dog -> comboCount 1, 2
    tapOnce(1)
    tapOnce(2)
    expect(onInteraction).toHaveBeenNthCalledWith(1, { type: 'poke', comboCount: 1 })
    expect(onInteraction).toHaveBeenNthCalledWith(2, { type: 'poke', comboCount: 2 })

    // Switch style to cat -> combo resets cleanly back to 1
    currentStyle = 'cat'
    controller.setPixelStyle('cat')
    tapOnce(3)
    expect(onInteraction).toHaveBeenNthCalledWith(3, { type: 'poke', comboCount: 1 })

    // Switch to slime via getPixelStyle sync and stroke across 60% sunken eye zone (>= 32px)
    currentStyle = 'slime'
    onInteraction.mockClear()
    const slimeHeadY = slimeBounds.top + (slimeBounds.bottom - slimeBounds.top) * 0.6
    const flushHover = (clientX: number, clientY: number): void => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX, clientY }))
      const cb = rafCallbacks.shift()
      cb?.(performance.now())
    }

    flushHover(150, slimeHeadY)
    flushHover(175, slimeHeadY) // 25px < 32px
    expect(onInteraction.mock.calls.some(([e]) => e.type === 'headpat')).toBe(false)

    flushHover(190, slimeHeadY) // +15px -> 40px >= 32px
    expect(onInteraction.mock.calls.some(([e]) => e.type === 'headpat')).toBe(true)

    controller.stop()
  })
})
