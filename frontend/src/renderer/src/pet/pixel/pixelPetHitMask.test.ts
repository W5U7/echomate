import { describe, expect, it } from 'vitest'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'

import {
  buildMaskFromSilhouetteRect,
  computePixelInteractiveBounds,
  computePixelPetBubbleAnchor,
  computePixelPetLayout,
  computeTransformedTopRow,
  dilatePixelMask,
  hitTestPixelPet
} from './pixelPetHitMask'

describe('pixelPetHitMask', () => {
  it('computes integer pixel zoom cleanly across pet window scales (0.25x..1.5x)', () => {
    const scale100 = computePixelPetLayout(360, 520, 'pet')
    expect(scale100.bubbleReservePx).toBe(151)
    expect(scale100.zoom).toBe(4)
    expect(scale100.spriteSizeCss).toBe(256)

    const scale50 = computePixelPetLayout(180, 260, 'pet')
    expect(scale50.bubbleReservePx).toBe(75)
    expect(scale50.zoom).toBe(2)

    const scale25 = computePixelPetLayout(90, 130, 'pet')
    expect(scale25.bubbleReservePx).toBe(38)
    expect(scale25.zoom).toBe(1)
    expect(scale25.hostHeight - scale25.bubbleReservePx).toBeGreaterThan(0)

    const scale150 = computePixelPetLayout(540, 780, 'pet')
    expect(scale150.bubbleReservePx).toBe(226)
    expect(scale150.zoom).toBe(6)

    const preview = computePixelPetLayout(600, 560, 'preview')
    expect(preview.bubbleReservePx).toBe(0)
    expect(preview.zoom).toBeGreaterThanOrEqual(4)
  })

  it('returns true inside sprite silhouette and false on outer transparent corners', () => {
    const layout = computePixelPetLayout(360, 520, 'pet')
    const manifest = getPixelPetManifest('cat')
    const silhouette = manifest.silhouetteByFrame.normal_0
    const dilated = dilatePixelMask(buildMaskFromSilhouetteRect(silhouette), 2)

    const centerX = layout.spriteLeftCss + ((silhouette.left + silhouette.right) / 2) * layout.zoom
    const centerY = layout.spriteTopCss + ((silhouette.top + silhouette.bottom) / 2) * layout.zoom
    expect(hitTestPixelPet(centerX, centerY, layout, dilated)).toBe(true)

    // Dilated ergonomic edge (1 logical pixel outside silhouette) is clickable
    const edgeX = layout.spriteLeftCss + (silhouette.left - 1) * layout.zoom
    expect(hitTestPixelPet(edgeX, centerY, layout, dilated)).toBe(true)

    // Outer transparent corners remain click-through
    expect(hitTestPixelPet(2, 2, layout, dilated)).toBe(false)
    expect(hitTestPixelPet(355, 10, layout, dilated)).toBe(false)
    expect(hitTestPixelPet(4, 515, layout, dilated)).toBe(false)
  })

  it('computes bubble anchor above sprite head with safe minimum bottom margin', () => {
    const layout = computePixelPetLayout(360, 520, 'pet')
    const anchor = computePixelPetBubbleAnchor(layout, 14)
    expect(anchor.centerXRatio).toBe(0.5)
    expect(anchor.headTopPx).toBe(layout.spriteTopCss + 14 * layout.zoom)
    expect(anchor.maxBubbleBottomPx).toBe(anchor.headTopPx - 8)
    expect(anchor.maxBubbleBottomPx).toBeGreaterThan(120)

    const bounds = computePixelInteractiveBounds(
      layout,
      getPixelPetManifest('slime').silhouetteByFrame.normal_0
    )
    expect(bounds.kind).toBe('rect')
    if (bounds.kind === 'rect') {
      expect(bounds.right).toBeGreaterThan(bounds.left)
      expect(bounds.bottom).toBeGreaterThan(bounds.top)
    }
  })

  it('inverse-maps dynamic squash/stretch transforms during hitTest and projects transformed top rows', () => {
    const layout = computePixelPetLayout(360, 520, 'pet')
    const slimeSleep = getPixelPetManifest('slime').silhouetteByFrame.sleep // top=32, bottom=61
    const dilated = dilatePixelMask(buildMaskFromSilhouetteRect(slimeSleep), 2)

    // Melted puddle transform: scaleX=1.14, scaleY=0.72 around pivot (32, 60)
    const puddleTransform = { offsetX: 0, offsetY: 0, scaleX: 1.14, scaleY: 0.72 }
    const projectedTop = computeTransformedTopRow(slimeSleep.top, puddleTransform)
    // 60 + (32 - 60) * 0.72 = 39.84 -> 40
    expect(projectedTop).toBe(40)

    const centerX = layout.spriteLeftCss + 32 * layout.zoom
    // Row 34 is inside untransformed sleep mask, but ABOVE melted puddle -> must miss with transform!
    const aboveMeltedY = layout.spriteTopCss + 34 * layout.zoom
    expect(hitTestPixelPet(centerX, aboveMeltedY, layout, dilated)).toBe(true)
    expect(hitTestPixelPet(centerX, aboveMeltedY, layout, dilated, [], puddleTransform)).toBe(false)

    // Row 50 is squarely inside melted puddle -> must hit!
    const insideMeltedY = layout.spriteTopCss + 50 * layout.zoom
    expect(hitTestPixelPet(centerX, insideMeltedY, layout, dilated, [], puddleTransform)).toBe(true)

    // Upward hop offset shifts top row higher so bubble moves up to avoid covering ears
    const hoppedTop = computeTransformedTopRow(10, {
      offsetX: 0,
      offsetY: -3,
      scaleX: 0.95,
      scaleY: 1.08
    })
    expect(hoppedTop).toBeLessThan(10)

    // Transformed computePixelInteractiveBounds shrinks vertically for melted slime puddle while keeping gridTop/gridBottom invariant
    const baseBounds = computePixelInteractiveBounds(layout, slimeSleep, 6)
    const meltedBounds = computePixelInteractiveBounds(layout, slimeSleep, 6, puddleTransform)
    expect(meltedBounds.top).toBeGreaterThan(baseBounds.top)
    expect(meltedBounds.bottom - meltedBounds.top).toBeCloseTo(
      (baseBounds.bottom - baseBounds.top) * puddleTransform.scaleY,
      2
    )
    expect(meltedBounds.gridTop).toBe(baseBounds.gridTop)
    expect(meltedBounds.gridBottom).toBe(baseBounds.gridBottom)
  })
})
