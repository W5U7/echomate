import { describe, expect, it } from 'vitest'

import {
  PIXEL_BODY_FRAME_KEYS,
  PIXEL_PET_GRID_SIZE,
  getPixelPetManifest
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import { LIVE2D_ACTIVITIES, LIVE2D_EMOTIONS } from '@shared/live2dModelContract'
import { PIXEL_PET_STYLES } from '@shared/petRendererContract'

import {
  computeVisualSignature,
  resolvePixelPetFramePlan,
  type PixelMouthStyle,
  type PixelPetFramePlan
} from './pixelPetAnimation'
import { IdleBehaviorDirector } from './idleBehaviorDirector'
import { applyIdleOverlayToPlan } from './PixelPetRendererAdapter'
import { renderPixelPetToContext, resolveFaceYShift } from './pixelPetDraw'

interface RecordedRect {
  x: number
  y: number
  w: number
  h: number
  color: string
}

function createRecordingContext(): {
  ctx: CanvasRenderingContext2D
  rects: RecordedRect[]
} {
  const rects: RecordedRect[] = []
  let fillStyle = '#000000'
  const ctx = {
    imageSmoothingEnabled: true,
    globalAlpha: 1,
    get fillStyle() {
      return fillStyle
    },
    set fillStyle(value: string) {
      fillStyle = value
    },
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, color: fillStyle })
    },
    drawImage() {
      // No-op when testing procedural facial & overlay layers
    },
    save() {
      // No-op stub for Canvas2D transform stack
    },
    restore() {
      // No-op stub for Canvas2D transform stack
    },
    translate() {
      // No-op stub for Canvas2D transform stack
    },
    scale() {
      // No-op stub for Canvas2D transform stack
    },
    clearRect() {
      // No-op stub
    }
  } as unknown as CanvasRenderingContext2D

  return { ctx, rects }
}

const fakeSpriteSheet = {
  complete: true,
  naturalWidth: 704,
  naturalHeight: 64
} as unknown as HTMLImageElement

describe('pixelPetDraw (Phase 1 species-safe facial rendering)', () => {
  it('renders all 60 states and all new species mouth primitives strictly inside the 64x64 grid', () => {
    const newMouthStyles: readonly PixelMouthStyle[] = [
      'dog-smile',
      'dog-pant',
      'dog-muzzle-o',
      'slime-o-jelly',
      'slime-wavy',
      'slime-grin'
    ]

    for (const style of PIXEL_PET_STYLES) {
      const manifest = getPixelPetManifest(style)

      for (const emotion of LIVE2D_EMOTIONS) {
        for (const activity of LIVE2D_ACTIVITIES) {
          for (const elapsedMs of [0, 100, 110, 220, 330, 400]) {
            const plan = resolvePixelPetFramePlan({
              style,
              emotion,
              activity,
              elapsedMs,
              lipSyncRemainingMs: activity === 'talking' ? 240 : 0
            })
            const { ctx, rects } = createRecordingContext()
            renderPixelPetToContext(ctx, {
              manifest,
              plan,
              destX: 0,
              destY: 0,
              scale: 1,
              spriteSheet: fakeSpriteSheet,
              vfxSheet: fakeSpriteSheet
            })
            expect(rects.length).toBeGreaterThan(1)
            for (const rect of rects) {
              expect(rect.x).toBeGreaterThanOrEqual(0)
              expect(rect.y).toBeGreaterThanOrEqual(0)
              expect(rect.x + rect.w).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
              expect(rect.y + rect.h).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
            }
          }
        }
      }

      for (const frame of PIXEL_BODY_FRAME_KEYS) {
        for (const mouthStyle of newMouthStyles) {
          const base = resolvePixelPetFramePlan({
            style,
            emotion: 'calm',
            activity: 'idle',
            elapsedMs: 0,
            lipSyncRemainingMs: 0
          })
          const customPlan: PixelPetFramePlan = {
            ...base,
            bodyFrame: frame,
            bodyOffsetX: 0,
            bodyOffsetY: 0,
            mouthStyle,
            visualSignature: computeVisualSignature({ ...base, bodyFrame: frame, mouthStyle })
          }
          const { ctx, rects } = createRecordingContext()
          renderPixelPetToContext(ctx, {
            manifest,
            plan: customPlan,
            destX: 0,
            destY: 0,
            scale: 1,
            spriteSheet: fakeSpriteSheet,
            vfxSheet: fakeSpriteSheet
          })
          expect(rects.length).toBeGreaterThan(1)
          for (const rect of rects) {
            expect(rect.x).toBeGreaterThanOrEqual(0)
            expect(rect.y).toBeGreaterThanOrEqual(0)
            expect(rect.x + rect.w).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
            expect(rect.y + rect.h).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
          }
        }
      }
    }
  })

  it('keeps dog sad brows clear of baked bean brows (y=24..25) and slime brows clear of baked crown (y=20..29)', () => {
    const dogManifest = getPixelPetManifest('dog')
    const dogSadPlan = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'sad',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const dogRender = createRecordingContext()
    renderPixelPetToContext(dogRender.ctx, {
      manifest: dogManifest,
      plan: { ...dogSadPlan, bodyOffsetY: 0 },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    const dogBrowRects = dogRender.rects.filter(
      (r) => r.color === dogManifest.palette.outline && r.y < dogManifest.faceAnchor.eyeY
    )
    expect(dogBrowRects.length).toBeGreaterThan(0)
    for (const rect of dogBrowRects) {
      // Baked cream bean brows occupy y = 24..25 on dog.png sad frame
      expect(rect.y).toBeGreaterThanOrEqual(26)
    }

    const slimeManifest = getPixelPetManifest('slime')
    for (const emotion of ['sad', 'angry', 'disappointed'] as const) {
      const slimePlan = resolvePixelPetFramePlan({
        style: 'slime',
        emotion,
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      const slimeRender = createRecordingContext()
      renderPixelPetToContext(slimeRender.ctx, {
        manifest: slimeManifest,
        plan: { ...slimePlan, bodyOffsetY: 0 },
        destX: 0,
        destY: 0,
        scale: 1,
        spriteSheet: fakeSpriteSheet,
        vfxSheet: fakeSpriteSheet
      })
      const yShift = resolveFaceYShift('slime', slimePlan.bodyFrame)
      const ey = slimeManifest.faceAnchor.eyeY + yShift
      const slimeBrowRects = slimeRender.rects.filter(
        (r) => r.color === slimeManifest.palette.outline && r.y < ey
      )
      expect(slimeBrowRects.length).toBeGreaterThan(0)
      for (const rect of slimeBrowRects) {
        // Baked slime crown occupies y = 20..29; refraction arcs stay strictly inside gel dome
        expect(rect.y).toBeGreaterThanOrEqual(30)
      }
    }
  })

  it('alternates dog-pant tongue length between happy_0 and happy_1 and avoids cat whisker/blush overlap', () => {
    const dogManifest = getPixelPetManifest('dog')
    const dogHappy0 = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const dogHappy1 = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 220,
      lipSyncRemainingMs: 0
    })
    expect(dogHappy0.bodyFrame).toBe('happy_0')
    expect(dogHappy1.bodyFrame).toBe('happy_1')
    expect(dogHappy0.mouthStyle).toBe('dog-pant')

    const r0 = createRecordingContext()
    renderPixelPetToContext(r0.ctx, {
      manifest: dogManifest,
      plan: { ...dogHappy0, bodyOffsetY: 0 },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    const r1 = createRecordingContext()
    renderPixelPetToContext(r1.ctx, {
      manifest: dogManifest,
      plan: { ...dogHappy1, bodyOffsetY: 0 },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })

    const tongueTip0 = r0.rects.filter(
      (r) => r.color === dogManifest.palette.mouthOpen && r.w === 2
    )
    const tongueTip1 = r1.rects.filter(
      (r) => r.color === dogManifest.palette.mouthOpen && r.w === 2
    )
    expect(tongueTip0[0]?.h).toBe(1)
    expect(tongueTip1[0]?.h).toBe(2)

    // Cat happy whiskers never intersect blush pixels
    const catManifest = getPixelPetManifest('cat')
    const catHappy = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const catRender = createRecordingContext()
    renderPixelPetToContext(catRender.ctx, {
      manifest: catManifest,
      plan: { ...catHappy, bodyOffsetY: 0 },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    const blushRects = catRender.rects.filter((r) => r.color === catManifest.palette.cheek)
    const whiskerRects = catRender.rects.filter((r) => r.color === '#C99A8E')
    expect(blushRects.length).toBe(2)
    expect(whiskerRects.length).toBe(4)
    for (const w of whiskerRects) {
      for (const b of blushRects) {
        const overlaps = w.x < b.x + b.w && w.x + w.w > b.x && w.y < b.y + b.h && w.y + w.h > b.y
        expect(overlaps).toBe(false)
      }
    }
  })

  it('suppresses happy accents during error/drag/poke_angry and stays inside [0..63] across extreme drag sway overlays', () => {
    const dogManifest = getPixelPetManifest('dog')
    const catManifest = getPixelPetManifest('cat')
    const director = new IdleBehaviorDirector({ rng: () => 0.5 })

    // Dog happy + drag_dangle with strong leftward velocity -> positive sway (+3..+4px) must NOT wag or clip past x=64
    const dogHappyBase = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    director.handleInteraction({ type: 'drag-start' }, 'dog')
    for (let step = 0; step < 15; step += 1) {
      director.handleInteraction({ type: 'drag-move', velocityX: -40 }, 'dog')
      const overlay = director.tick({ dtMs: 50, style: 'dog', emotion: 'happy', activity: 'idle' })
      const plan = applyIdleOverlayToPlan(dogHappyBase, overlay)
      const { ctx, rects } = createRecordingContext()
      renderPixelPetToContext(ctx, {
        manifest: dogManifest,
        plan,
        destX: 0,
        destY: 0,
        scale: 1,
        spriteSheet: fakeSpriteSheet,
        vfxSheet: fakeSpriteSheet,
        pupilOffsetX: overlay.pupilOffsetX,
        pupilOffsetY: overlay.pupilOffsetY
      })
      expect(rects.some((r) => r.color === '#FFE3A8')).toBe(false)
      for (const rect of rects) {
        expect(rect.x).toBeGreaterThanOrEqual(0)
        expect(rect.y).toBeGreaterThanOrEqual(0)
        expect(rect.x + rect.w).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
        expect(rect.y + rect.h).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
      }
    }

    // Dog happy + error (glitch burst bodyOffsetX=+2) must NOT wag tail
    const dogHappyError = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'error',
      elapsedMs: 100,
      lipSyncRemainingMs: 0
    })
    expect(dogHappyError.bodyOffsetX).toBe(2)
    const dogErrRender = createRecordingContext()
    renderPixelPetToContext(dogErrRender.ctx, {
      manifest: dogManifest,
      plan: dogHappyError,
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    expect(dogErrRender.rects.some((r) => r.color === '#FFE3A8')).toBe(false)

    // Cat happy + error AND cat happy + poke_angry must NOT show upturned happy whisker tips
    const catHappyError = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'error',
      elapsedMs: 100,
      lipSyncRemainingMs: 0
    })
    const catErrRender = createRecordingContext()
    renderPixelPetToContext(catErrRender.ctx, {
      manifest: catManifest,
      plan: catHappyError,
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    expect(catErrRender.rects.filter((r) => r.color === '#C99A8E')).toHaveLength(2)

    director.reset()
    const catHappyBase = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    director.handleInteraction({ type: 'poke', comboCount: 2 }, 'cat')
    const angryOverlay = director.tick({
      dtMs: 60,
      style: 'cat',
      emotion: 'happy',
      activity: 'idle'
    })
    const catAngryPlan = applyIdleOverlayToPlan(catHappyBase, angryOverlay)
    const catAngryRender = createRecordingContext()
    renderPixelPetToContext(catAngryRender.ctx, {
      manifest: catManifest,
      plan: catAngryPlan,
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    expect(catAngryRender.rects.filter((r) => r.color === '#C99A8E')).toHaveLength(2)
  })
})
