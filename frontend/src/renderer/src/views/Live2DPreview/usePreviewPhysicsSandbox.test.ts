import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PetInteractionEvent } from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import { computeSandboxBounds, usePreviewPhysicsSandbox } from './usePreviewPhysicsSandbox'

describe('usePreviewPhysicsSandbox (2D bounded collision sandbox)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 1)
    )
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('simulates real 2D wall/floor collisions, differentiates species bounciness, and settles inside bounds', () => {
    const runToss = (
      style: PixelPetStyle
    ): {
      settled: boolean
      stats: { bounces: number; wallBonks: number }
      events: PetInteractionEvent[]
    } => {
      const events: PetInteractionEvent[] = []
      const sandbox = usePreviewPhysicsSandbox({
        getPixelStyle: () => style,
        getArenaSize: () => ({ width: 520, height: 480 }),
        onInteraction: (evt) => events.push(evt)
      })
      const bounds = computeSandboxBounds(520, 480)
      sandbox.launchThrow('toss_right')
      expect(sandbox.sandboxActive.value).toBe(true)
      expect(sandbox.isSimulating.value).toBe(true)
      expect(events[0]).toMatchObject({ type: 'physics-event', phase: 'fall' })

      for (let i = 0; i < 400 && sandbox.isSimulating.value; i += 1) {
        sandbox.stepForTesting(0.016)
        expect(sandbox.offsetX.value).toBeGreaterThanOrEqual(Math.floor(bounds.minX) - 1)
        expect(sandbox.offsetX.value).toBeLessThanOrEqual(Math.ceil(bounds.maxX) + 1)
        expect(sandbox.offsetY.value).toBeGreaterThanOrEqual(Math.floor(bounds.minY) - 1)
        expect(sandbox.offsetY.value).toBeLessThanOrEqual(Math.ceil(bounds.maxY) + 1)
      }

      const result = {
        settled: !sandbox.isSimulating.value,
        stats: { ...sandbox.stats.value },
        events
      }
      sandbox.dispose()
      return result
    }

    const catResult = runToss('cat')
    const dogResult = runToss('dog')
    const slimeResult = runToss('slime')

    for (const res of [catResult, dogResult, slimeResult]) {
      expect(res.settled).toBe(true)
      expect(res.stats.wallBonks).toBeGreaterThanOrEqual(1)
      expect(res.stats.bounces).toBeGreaterThanOrEqual(1)
      expect(res.events.some((e) => e.type === 'physics-event' && e.phase === 'wall-bonk')).toBe(
        true
      )
      expect(res.events.some((e) => e.type === 'physics-event' && e.phase === 'bounce')).toBe(true)
      expect(res.events.some((e) => e.type === 'physics-event' && e.phase === 'land')).toBe(true)
    }

    // Slime's higher restitution (0.72 vs cat's 0.46) produces strictly more bounces in the same arena
    expect(slimeResult.stats.bounces).toBeGreaterThan(catResult.stats.bounces)
  })

  it('supports direct pointer drag-and-throw with DragVelocityTracker and clean reset', () => {
    const events: PetInteractionEvent[] = []
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)

    const sandbox = usePreviewPhysicsSandbox({
      getPixelStyle: () => 'dog',
      getArenaSize: () => ({ width: 520, height: 480 }),
      onInteraction: (evt) => events.push(evt)
    })

    sandbox.setSandboxActive(true)
    const down = { button: 0, pointerId: 1, clientX: 200, clientY: 220 } as PointerEvent
    expect(sandbox.handlePointerDown(down)).toBe(true)
    expect(sandbox.isDragging.value).toBe(true)
    expect(events.at(-1)).toEqual({ type: 'drag-start' })

    now = 1040
    sandbox.handlePointerMove({ pointerId: 1, clientX: 250, clientY: 180 } as PointerEvent)
    now = 1080
    sandbox.handlePointerMove({ pointerId: 1, clientX: 300, clientY: 140 } as PointerEvent)
    expect(sandbox.offsetX.value).toBeGreaterThan(0)
    expect(sandbox.offsetY.value).toBeLessThan(0)

    now = 1090
    sandbox.handlePointerUp({ pointerId: 1, clientX: 300, clientY: 140 } as PointerEvent)
    expect(sandbox.isDragging.value).toBe(false)
    expect(sandbox.isSimulating.value).toBe(true)
    expect(events.some((e) => e.type === 'physics-event' && e.phase === 'fall')).toBe(true)

    sandbox.resetSandbox()
    expect(sandbox.isSimulating.value).toBe(false)
    expect(sandbox.offsetX.value).toBe(0)
    expect(sandbox.offsetY.value).toBe(0)
    expect(sandbox.stats.value.bounces).toBe(0)
    sandbox.dispose()
  })

  it('ends drag cleanly on handlePointerCancel without flinging sideways', () => {
    const events: PetInteractionEvent[] = []
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)

    const sandbox = usePreviewPhysicsSandbox({
      getPixelStyle: () => 'cat',
      getArenaSize: () => ({ width: 520, height: 480 }),
      onInteraction: (evt) => events.push(evt)
    })

    sandbox.setSandboxActive(true)
    expect(
      sandbox.handlePointerDown({
        button: 0,
        pointerId: 3,
        clientX: 200,
        clientY: 220
      } as PointerEvent)
    ).toBe(true)
    now = 1030
    sandbox.handlePointerMove({ pointerId: 3, clientX: 280, clientY: 160 } as PointerEvent)

    // Mismatched pointerId is ignored
    expect(sandbox.handlePointerCancel({ pointerId: 99 } as PointerEvent)).toBe(false)
    expect(sandbox.isDragging.value).toBe(true)

    // Matching pointercancel drops with zero horizontal fling velocity (vx === 0, vy === 0)
    expect(sandbox.handlePointerCancel({ pointerId: 3 } as PointerEvent)).toBe(true)
    expect(sandbox.isDragging.value).toBe(false)
    const fallEvent = events.at(-1)
    expect(fallEvent).toMatchObject({ type: 'physics-event', phase: 'fall', vx: 0, vy: 0 })

    sandbox.dispose()
  })

  it('emits drag-end when resetSandbox or cancelActiveDrag runs while dragging', () => {
    const events: PetInteractionEvent[] = []
    const sandbox = usePreviewPhysicsSandbox({
      getPixelStyle: () => 'slime',
      getArenaSize: () => ({ width: 520, height: 480 }),
      onInteraction: (evt) => events.push(evt)
    })

    sandbox.setSandboxActive(true)
    // 1. resetSandbox during active drag emits drag-end so SpeciesStateMachine exits drag state
    expect(
      sandbox.handlePointerDown({
        button: 0,
        pointerId: 10,
        clientX: 200,
        clientY: 220
      } as PointerEvent)
    ).toBe(true)
    expect(sandbox.isDragging.value).toBe(true)

    sandbox.resetSandbox()
    expect(sandbox.isDragging.value).toBe(false)
    expect(events.at(-1)).toEqual({ type: 'drag-end' })

    // 2. cancelActiveDrag ends drag cleanly without needing a PointerEvent (e.g. window blur)
    events.length = 0
    expect(sandbox.cancelActiveDrag()).toBe(false)
    expect(
      sandbox.handlePointerDown({
        button: 0,
        pointerId: 11,
        clientX: 200,
        clientY: 220
      } as PointerEvent)
    ).toBe(true)
    sandbox.handlePointerMove({ pointerId: 11, clientX: 240, clientY: 160 } as PointerEvent)
    expect(sandbox.cancelActiveDrag()).toBe(true)
    expect(sandbox.isDragging.value).toBe(false)
    expect(events.at(-1)).toMatchObject({ type: 'physics-event', phase: 'fall', vx: 0, vy: 0 })

    sandbox.dispose()
  })
})
