import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

  it('treats rapid taps as poke combos when onPetDoubleClick is disabled', () => {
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
})
