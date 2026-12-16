import { describe, expect, it } from 'vitest'

import {
  PET_HEADPAT_COOLDOWN_MS,
  PET_POKE_COMBO_WINDOW_MS,
  PetGestureTracker,
  computeNormalizedLookVector,
  hasExceededDragThreshold,
  isPointInHeadZone
} from './petPointerGestures'

describe('petPointerGestures (Phase 2)', () => {
  const rect = { left: 100, top: 200, right: 260, bottom: 400 }

  it('distinguishes tap/poke from drag using the 4px threshold', () => {
    expect(hasExceededDragThreshold(100, 100, 102, 102)).toBe(false)
    expect(hasExceededDragThreshold(100, 100, 104, 100)).toBe(false)
    expect(hasExceededDragThreshold(100, 100, 105, 100)).toBe(true)
    expect(hasExceededDragThreshold(100, 100, 103, 103)).toBe(true)
  })

  it('tracks poke combo within window and resets after window expires', () => {
    const tracker = new PetGestureTracker()
    expect(tracker.recordPoke(1000)).toBe(1)
    expect(tracker.recordPoke(1800)).toBe(2)
    expect(tracker.recordPoke(2400)).toBe(3)
    expect(tracker.recordPoke(2400 + PET_POKE_COMBO_WINDOW_MS + 10)).toBe(1)
  })

  it('detects headpat horizontal strokes only in head zone and enforces cooldown', () => {
    const tracker = new PetGestureTracker()
    expect(isPointInHeadZone(180, 230, rect)).toBe(true)
    expect(isPointInHeadZone(180, 360, rect)).toBe(false)

    // Stroking lower belly never triggers headpat
    expect(tracker.recordHoverMove(140, 360, rect, 1000).headpatTriggered).toBe(false)
    expect(tracker.recordHoverMove(200, 360, rect, 1050).headpatTriggered).toBe(false)

    // Stroking across head triggers headpat once accumulated >= 28px
    expect(tracker.recordHoverMove(150, 230, rect, 2000).headpatTriggered).toBe(false)
    expect(tracker.recordHoverMove(170, 232, rect, 2080).headpatTriggered).toBe(false)
    expect(tracker.recordHoverMove(190, 230, rect, 2140).headpatTriggered).toBe(true)

    // Immediately stroking again inside cooldown does not spam
    expect(tracker.recordHoverMove(150, 230, rect, 2200).headpatTriggered).toBe(false)

    // After cooldown expires, stroking triggers another headpat
    const afterCooldown = 2140 + PET_HEADPAT_COOLDOWN_MS + 20
    expect(tracker.recordHoverMove(150, 230, rect, afterCooldown).headpatTriggered).toBe(false)
    expect(tracker.recordHoverMove(185, 230, rect, afterCooldown + 50).headpatTriggered).toBe(true)
  })

  it('computes normalized clamped cursor look-at vector around pet center', () => {
    const center = computeNormalizedLookVector(180, 284, rect)
    expect(Math.abs(center.dx)).toBeLessThan(0.05)
    expect(Math.abs(center.dy)).toBeLessThan(0.05)

    const farRight = computeNormalizedLookVector(500, 284, rect)
    expect(farRight.dx).toBe(1)

    const farLeftUp = computeNormalizedLookVector(-50, 0, rect)
    expect(farLeftUp.dx).toBe(-1)
    expect(farLeftUp.dy).toBe(-1)
  })
})
