import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

  it('tracks poke combos, resets on pixelStyle switch, and forwards hover headpat interactions', () => {
    const onInteraction = vi.fn()
    let currentStyle: PixelPetStyle = 'dog'
    const bounds = { kind: 'rect' as const, left: 100, top: 200, right: 260, bottom: 400 }

    const rafCallbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const controller = useLive2DPetPointer({
      getBubbleElement: () => null,
      hitTestPet: () => true,
      getInteractiveBounds: () => bounds,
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

    // Hover strokes inside head zone sync style and forward look + headpat interactions
    onInteraction.mockClear()
    const headY = bounds.top + 30
    const flushHover = (clientX: number, clientY: number): void => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX, clientY }))
      const cb = rafCallbacks.shift()
      cb?.(performance.now())
    }

    flushHover(150, headY)
    flushHover(190, headY)
    expect(onInteraction.mock.calls.some(([e]) => e.type === 'pointer-look')).toBe(true)
    expect(onInteraction.mock.calls.some(([e]) => e.type === 'headpat')).toBe(true)

    controller.stop()
  })

  it('re-evaluates click-through cleanly after setForceInteractive(false) and async bubble dismissal', async () => {
    let bubbleRect: DOMRect | null = {
      left: 20,
      top: 10,
      right: 220,
      bottom: 80,
      width: 200,
      height: 70,
      x: 20,
      y: 10,
      toJSON: () => ({})
    } as DOMRect
    const bubbleEl = {
      getBoundingClientRect: () => bubbleRect!
    } as unknown as HTMLElement

    const hitPet = vi.fn((_x: number, y: number) => y >= 150)
    const controller = useLive2DPetPointer({
      getBubbleElement: () => (bubbleRect ? bubbleEl : null),
      hitTestPet: hitPet,
      onBubbleClick: () => {
        // Simulate Vue removing the bubble asynchronously on nextTick
        queueMicrotask(() => {
          bubbleRect = null
        })
      }
    })
    controller.start()

    // 1. Clicking bubble over transparent area restores click-through once bubble unmounts
    const down = new MouseEvent('pointerdown', {
      button: 0,
      clientX: 100,
      clientY: 40,
      screenX: 100,
      screenY: 40
    }) as PointerEvent
    Object.defineProperty(down, 'pointerId', { value: 1 })
    controller.handlePointerDown(down)

    const up = new MouseEvent('pointerup', {
      button: 0,
      clientX: 100,
      clientY: 40,
      screenX: 100,
      screenY: 40
    }) as PointerEvent
    Object.defineProperty(up, 'pointerId', { value: 1 })
    window.dispatchEvent(up)

    await nextTick()
    expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

    // 2. Closing quick reply (setForceInteractive(false)) while cursor rests on pet keeps pet clickable
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 120, clientY: 220 }))
    controller.setForceInteractive(true)
    expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

    setIgnoreMouseEvents.mockClear()
    controller.setForceInteractive(false)
    expect(setIgnoreMouseEvents).not.toHaveBeenCalledWith(true)

    // Moving cursor to transparent area and toggling forceInteractive(false) restores click-through
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 120, clientY: 30 }))
    controller.setForceInteractive(true)
    controller.setForceInteractive(false)
    expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

    controller.stop()
  })

  it('forwards resolved anatomical hitZone onto poke and headpat interactions when resolveHitZone is provided', () => {
    const onInteraction = vi.fn()
    const bounds = { kind: 'rect' as const, left: 100, top: 200, right: 260, bottom: 400 }
    const rafCallbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const controller = useLive2DPetPointer({
      getBubbleElement: () => null,
      hitTestPet: () => true,
      resolveHitZone: (_x, y) => (y > 300 ? 'tail_rear' : 'head_cheek'),
      getInteractiveBounds: () => bounds,
      getPixelStyle: () => 'cat',
      onInteraction
    })
    controller.start()

    // Tap lower tail region -> forwards hitZone: 'tail_rear'
    const down = new MouseEvent('pointerdown', {
      button: 0,
      clientX: 230,
      clientY: 340,
      screenX: 230,
      screenY: 340
    }) as PointerEvent
    Object.defineProperty(down, 'pointerId', { value: 1 })
    controller.handlePointerDown(down)
    const up = new MouseEvent('pointerup', {
      button: 0,
      clientX: 230,
      clientY: 340,
      screenX: 230,
      screenY: 340
    }) as PointerEvent
    Object.defineProperty(up, 'pointerId', { value: 1 })
    window.dispatchEvent(up)
    expect(onInteraction).toHaveBeenCalledWith({
      type: 'poke',
      comboCount: 1,
      hitZone: 'tail_rear'
    })

    // Hover stroke on head/cheek -> forwards hitZone: 'head_cheek'
    onInteraction.mockClear()
    const flushHover = (clientX: number, clientY: number): void => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX, clientY }))
      const cb = rafCallbacks.shift()
      cb?.(performance.now())
    }
    flushHover(150, 230)
    flushHover(190, 230)
    expect(onInteraction).toHaveBeenCalledWith({
      type: 'headpat',
      hitZone: 'head_cheek'
    })

    controller.stop()
  })
})
