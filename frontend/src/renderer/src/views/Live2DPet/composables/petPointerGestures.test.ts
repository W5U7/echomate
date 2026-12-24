import { describe, expect, it } from 'vitest'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import { resolveFaceYShift } from '@renderer/pet/pixel/pixelPetDraw'
import {
  computePixelInteractiveBounds,
  computePixelPetLayout
} from '@renderer/pet/pixel/pixelPetHitMask'

import {
  PET_HEADPAT_COOLDOWN_MS,
  PET_POKE_COMBO_WINDOW_MS,
  PetGestureTracker,
  computeNormalizedLookVector,
  hasExceededDragThreshold,
  isPointInHeadZone,
  resolveBoundsRect,
  resolvePointHitZone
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

  it('aligns head zone and gaze center to 64x64 species grid coordinates (fixing slime offset)', () => {
    const layout = computePixelPetLayout(360, 520, 'pet')
    const slimeBounds = resolveBoundsRect(
      computePixelInteractiveBounds(layout, getPixelPetManifest('slime').silhouetteByFrame.normal_0)
    )!
    const catBounds = resolveBoundsRect(
      computePixelInteractiveBounds(layout, getPixelPetManifest('cat').silhouetteByFrame.normal_0)
    )!

    const yAt60PctSlime = slimeBounds.top + (slimeBounds.bottom - slimeBounds.top) * 0.6
    const yAt60PctCat = catBounds.top + (catBounds.bottom - catBounds.top) * 0.6
    const yAtCrownSlime = slimeBounds.top + (slimeBounds.bottom - slimeBounds.top) * 0.15

    // At 60% of InteractiveBounds: inside slime's sunken gel eye/head zone, outside cat's head zone
    expect(isPointInHeadZone(180, yAt60PctSlime, slimeBounds, 'slime')).toBe(true)
    expect(isPointInHeadZone(180, yAt60PctCat, catBounds, 'cat')).toBe(false)
    // Slime's top crown (15% height) is above gel head zone
    expect(isPointInHeadZone(180, yAtCrownSlime, slimeBounds, 'slime')).toBe(false)

    // Above slime eyes (30% height < 57% eye center) yields negative dy
    const yAboveSlimeEyes = slimeBounds.top + (slimeBounds.bottom - slimeBounds.top) * 0.3
    expect(computeNormalizedLookVector(180, yAboveSlimeEyes, slimeBounds, 'slime').dy).toBeLessThan(
      -0.1
    )

    // Frame-shifted slime poses (happy_0 jump & sad melt) stay drift-free when faceYShift is present
    for (const frame of ['happy_0', 'sad'] as const) {
      const manifest = getPixelPetManifest('slime')
      const shift = resolveFaceYShift('slime', frame)
      const frameBounds = resolveBoundsRect(
        computePixelInteractiveBounds(layout, manifest.silhouetteByFrame[frame], shift)
      )!
      const eyeCenterCssY = layout.spriteTopCss + (44 + shift) * layout.zoom
      expect(isPointInHeadZone(180, eyeCenterCssY, frameBounds, 'slime')).toBe(true)
      expect(
        Math.abs(computeNormalizedLookVector(180, eyeCenterCssY, frameBounds, 'slime').dy)
      ).toBeLessThan(0.05)
    }
  })

  it('applies species-specific headpat stroke thresholds and resets combo/stroke on style switch', () => {
    const layout = computePixelPetLayout(360, 520, 'pet')
    const slimeBounds = resolveBoundsRect(
      computePixelInteractiveBounds(layout, getPixelPetManifest('slime').silhouetteByFrame.normal_0)
    )!
    const dogBounds = resolveBoundsRect(
      computePixelInteractiveBounds(layout, getPixelPetManifest('dog').silhouetteByFrame.normal_0)
    )!
    const catBounds = resolveBoundsRect(
      computePixelInteractiveBounds(layout, getPixelPetManifest('cat').silhouetteByFrame.normal_0)
    )!

    // Slime requires >= 32px stroke inside its 60% sunken head zone
    const slimeTracker = new PetGestureTracker('slime')
    const slimeHeadY = slimeBounds.top + (slimeBounds.bottom - slimeBounds.top) * 0.6
    expect(slimeTracker.recordHoverMove(150, slimeHeadY, slimeBounds, 1000).headpatTriggered).toBe(
      false
    )
    expect(slimeTracker.recordHoverMove(180, slimeHeadY, slimeBounds, 1050).headpatTriggered).toBe(
      false
    ) // 30px < 32px
    expect(slimeTracker.recordHoverMove(184, slimeHeadY, slimeBounds, 1100).headpatTriggered).toBe(
      true
    ) // 34px >= 32px

    // Dog triggers easily at >= 24px
    const dogTracker = new PetGestureTracker('dog')
    const dogHeadY = dogBounds.top + (dogBounds.bottom - dogBounds.top) * 0.25
    expect(dogTracker.recordHoverMove(150, dogHeadY, dogBounds, 1000).headpatTriggered).toBe(false)
    expect(dogTracker.recordHoverMove(174, dogHeadY, dogBounds, 1050).headpatTriggered).toBe(true)

    // Style switch clears lingering poke combo and headpat stroke accumulation
    expect(dogTracker.recordPoke(2000)).toBe(1)
    expect(dogTracker.recordPoke(2200)).toBe(2)
    // Calling setPixelStyle with the same style does NOT reset combo
    dogTracker.setPixelStyle('dog')
    expect(dogTracker.recordPoke(2400)).toBe(3)

    // Switching from dog -> cat resets combo so cat starts at 1 instead of immediately hissing
    dogTracker.setPixelStyle('cat')
    expect(dogTracker.getPixelStyle()).toBe('cat')
    expect(dogTracker.recordPoke(2500)).toBe(1)

    // Cat triggers headpat at >= 26px (not 24px)
    const catHeadY = catBounds.top + (catBounds.bottom - catBounds.top) * 0.25
    expect(dogTracker.recordHoverMove(150, catHeadY, catBounds, 3000).headpatTriggered).toBe(false)
    expect(dogTracker.recordHoverMove(174, catHeadY, catBounds, 3040).headpatTriggered).toBe(false)
    expect(dogTracker.recordHoverMove(176, catHeadY, catBounds, 3080).headpatTriggered).toBe(true)

    // Malformed / NaN grid metadata falls back cleanly without throwing or NaN output
    const malformedRect = {
      left: 100,
      top: 200,
      right: 260,
      bottom: 400,
      gridTop: Number.NaN,
      gridBottom: 10,
      faceYShift: Number.NaN
    }
    const look = computeNormalizedLookVector(180, 300, malformedRect, 'slime')
    expect(Number.isFinite(look.dx)).toBe(true)
    expect(Number.isFinite(look.dy)).toBe(true)

    // Out-of-range grid slice with 0-height clamped head zone returns false instead of matching top line
    const belowHeadRect = {
      left: 100,
      top: 200,
      right: 260,
      bottom: 400,
      gridTop: 40,
      gridBottom: 64
    }
    expect(isPointInHeadZone(180, 200, belowHeadRect, 'cat')).toBe(false)

    // Adopting an initial style on hover preserves an existing poke combo, while switching species resets it
    const lazyTracker = new PetGestureTracker()
    expect(lazyTracker.recordPoke(1000)).toBe(1)
    lazyTracker.recordHoverMove(180, catHeadY, catBounds, 1100, 'cat')
    expect(lazyTracker.recordPoke(1200)).toBe(2)
    lazyTracker.recordHoverMove(180, dogHeadY, dogBounds, 1300, 'dog')
    expect(lazyTracker.recordPoke(1400)).toBe(1)
  })

  it('OPT-SH-P3: resolves 4 anatomical hit sub-zones from normalized InteractiveBounds coordinates', () => {
    const layout = computePixelPetLayout(360, 520, 'pet')
    const catBounds = resolveBoundsRect(
      computePixelInteractiveBounds(layout, getPixelPetManifest('cat').silhouetteByFrame.normal_0)
    )!
    const px = (gx: number): number => layout.spriteLeftCss + (gx + 0.5) * layout.zoom
    const py = (gy: number): number => layout.spriteTopCss + (gy + 0.5) * layout.zoom

    expect(resolvePointHitZone(px(20), py(14), catBounds, 'cat')).toBe('crown_ear')
    expect(resolvePointHitZone(px(32), py(32), catBounds, 'cat')).toBe('head_cheek')
    expect(isPointInHeadZone(px(32), py(36), catBounds, 'cat')).toBe(true)
    expect(resolvePointHitZone(px(32), py(36), catBounds, 'cat')).toBe('head_cheek')
    expect(resolvePointHitZone(px(32), py(52), catBounds, 'cat')).toBe('belly')
    expect(resolvePointHitZone(px(54), py(42), catBounds, 'cat')).toBe('tail_rear')
    expect(resolvePointHitZone(5, 5, catBounds, 'cat')).toBeNull()
  })
})
