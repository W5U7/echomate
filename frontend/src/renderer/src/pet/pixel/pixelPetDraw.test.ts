import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'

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
import { SpeciesStateMachine } from './speciesStateMachine'
import { applyIdleOverlayToPlan } from './PixelPetRendererAdapter'
import {
  clampPixelPetTransform,
  renderPixelPetThumbnail,
  renderPixelPetToContext,
  resolveFaceYShift,
  resolvePixelPetThumbnailPose
} from './pixelPetDraw'
import { drawBaseSpeciesAttachmentsForMask } from './pixelPetExpressionPrimitives'
import {
  MAX_PIXEL_PARTICLES,
  pushPixelParticle,
  renderPixelParticles,
  stepPixelParticles,
  type PixelParticle
} from './pixelPetParticles'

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
  naturalWidth: 832,
  naturalHeight: 64
} as unknown as HTMLImageElement

interface DecodedPng {
  width: number
  height: number
  rgba: Uint8Array
}

function decodePngRgba(filePath: string): DecodedPng {
  const buf = readFileSync(filePath)
  // PNG signature check
  expect(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true)

  let offset = 8
  let width = 0
  let height = 0
  let colorType = 6
  const idatChunks: Buffer[] = []

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset)
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii')
    const data = buf.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      colorType = data[9]
    } else if (type === 'IDAT') {
      idatChunks.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }

  expect(colorType).toBe(6) // RGBA
  const raw = inflateSync(Buffer.concat(idatChunks))
  const bpp = 4
  const stride = width * bpp
  const rgba = new Uint8Array(width * height * bpp)

  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    if (pa <= pb && pa <= pc) return a
    if (pb <= pc) return b
    return c
  }

  let src = 0
  for (let y = 0; y < height; y += 1) {
    const filter = raw[src++]
    const rowStart = y * stride
    for (let x = 0; x < stride; x += 1) {
      const val = raw[src++]
      const left = x >= bpp ? rgba[rowStart + x - bpp] : 0
      const up = y > 0 ? rgba[rowStart - stride + x] : 0
      const upLeft = y > 0 && x >= bpp ? rgba[rowStart - stride + x - bpp] : 0
      let recon = val
      if (filter === 1) recon = (val + left) & 0xff
      else if (filter === 2) recon = (val + up) & 0xff
      else if (filter === 3) recon = (val + ((left + up) >> 1)) & 0xff
      else if (filter === 4) recon = (val + paeth(left, up, upLeft)) & 0xff
      rgba[rowStart + x] = recon
    }
  }

  return { width, height, rgba }
}

function getPngPixelHex(png: DecodedPng, cellIndex: number, x: number, y: number): string | null {
  const pxIndex = (y * png.width + (cellIndex * PIXEL_PET_GRID_SIZE + x)) * 4
  const a = png.rgba[pxIndex + 3]
  if (a === 0) return null
  const r = png.rgba[pxIndex].toString(16).padStart(2, '0')
  const g = png.rgba[pxIndex + 1].toString(16).padStart(2, '0')
  const b = png.rgba[pxIndex + 2].toString(16).padStart(2, '0')
  return `#${r}${g}${b}`.toUpperCase()
}

const PIXEL_ASSETS_DIR = resolve(__dirname, '../../assets/pixel-pets')

describe('pixelPetDraw (Phase 2 modular anatomy & expression rendering)', () => {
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

  it('verifies modular PNG base assets have stripped static ears, dog bean brows/nose, and slime crown across all 13 frames (zero ghost artifacts)', () => {
    const catPng = decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'cat.png'))
    const dogPng = decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'dog.png'))
    const slimePng = decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'slime.png'))

    expect([catPng.width, catPng.height]).toEqual([832, 64])
    expect([dogPng.width, dogPng.height]).toEqual([832, 64])
    expect([slimePng.width, slimePng.height]).toEqual([832, 64])

    // Cat: static ear tips above headTop are completely transparent across all 13 frames (0..10 base + 11..12 Phase 4 actions)
    const catHeadTops = [16, 16, 16, 14, 16, 16, 18, 16, 16, 14, 20, 18, 20]
    for (let cell = 0; cell < catHeadTops.length; cell += 1) {
      for (let y = 0; y < catHeadTops[cell]; y += 1) {
        for (let x = 0; x < 64; x += 1) {
          expect(getPngPixelHex(catPng, cell, x, y)).toBeNull()
        }
      }
    }
    // Cat cell 11 (action_0 back-turned refusal) must contain zero front pink nose pixels (#F07F9B)
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        expect(getPngPixelHex(catPng, 11, x, y)).not.toBe('#F07F9B')
      }
    }

    // Dog: static ears above headTop, baked 4x2 cream bean brows, and baked 4x2 dark nose are stripped across all 13 frames
    const dogHeadTops = [16, 16, 16, 14, 16, 16, 18, 16, 16, 14, 20, 20, 18]
    const dogXOffsets = [0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, -2, 0]
    for (let cell = 0; cell < dogHeadTops.length; cell += 1) {
      const htop = dogHeadTops[cell]
      const xOff = dogXOffsets[cell]
      for (let y = 0; y < htop; y += 1) {
        for (let x = 0; x < 64; x += 1) {
          expect(getPngPixelHex(dogPng, cell, x, y)).toBeNull()
        }
      }
      // Forehead brow band (htop+8..htop+9) must contain zero baked #FFF7EA cream bean pixels
      for (let y = htop + 8; y <= htop + 9; y += 1) {
        for (let x = 20 + xOff; x <= 43 + xOff; x += 1) {
          expect(getPngPixelHex(dogPng, cell, x, y)).not.toBe('#FFF7EA')
        }
      }
      // Muzzle nose band (htop+16..htop+17, x=30..33) must contain zero baked #3D261C dark nose pixels
      for (let y = htop + 16; y <= htop + 17; y += 1) {
        for (let x = 30 + xOff; x <= 33 + xOff; x += 1) {
          expect(getPngPixelHex(dogPng, cell, x, y)).toBe('#FFF7EA')
        }
      }
    }

    // Slime: baked mini-crown is 100% transparent above domeTop across all 13 frames,
    // and interior translucent gel pixels must never leak opaque alpha=255
    const slimeDomeTops = [30, 32, 24, 34, 38, 28, 36, 28, 32, 30, 40, 36, 24]
    for (let cell = 0; cell < slimeDomeTops.length; cell += 1) {
      for (let y = 0; y < slimeDomeTops[cell]; y += 1) {
        for (let x = 0; x < 64; x += 1) {
          expect(getPngPixelHex(slimePng, cell, x, y)).toBeNull()
        }
      }
      for (let y = slimeDomeTops[cell]; y < 64; y += 1) {
        for (let x = 0; x < 64; x += 1) {
          const i = (y * slimePng.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4
          const r = slimePng.rgba[i]
          const g = slimePng.rgba[i + 1]
          const b = slimePng.rgba[i + 2]
          const a = slimePng.rgba[i + 3]
          const isGelFill =
            (r === 168 && g === 240 && b === 255) || (r === 87 && g === 208 && b === 255)
          if (isGelFill) {
            expect(a).toBeLessThan(255)
          }
        }
      }
    }
  })

  it('renders Phase 2 dog dynamic bean brows/wet nose at migrated faceAnchor and keeps slime refraction arcs inside gel dome', () => {
    const dogManifest = getPixelPetManifest('dog')
    expect(dogManifest.faceAnchor.eyeY).toBe(26)
    expect(dogManifest.faceAnchor.leftEyeX).toBe(21)
    expect(dogManifest.faceAnchor.rightEyeX).toBe(39)
    expect(dogManifest.faceAnchor.mouthY).toBe(35)
    expect(dogManifest.faceAnchor.browY).toBe(21)

    const renderDog = (
      emotion: 'calm' | 'happy' | 'sad' | 'angry' | 'disappointed',
      activity: 'idle' | 'thinking'
    ): { plan: PixelPetFramePlan; rects: RecordedRect[] } => {
      const plan = resolvePixelPetFramePlan({
        style: 'dog',
        emotion,
        activity,
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      const rec = createRecordingContext()
      renderPixelPetToContext(rec.ctx, {
        manifest: dogManifest,
        plan: { ...plan, bodyOffsetX: 0, bodyOffsetY: 0 },
        destX: 0,
        destY: 0,
        scale: 1,
        spriteSheet: fakeSpriteSheet,
        vfxSheet: fakeSpriteSheet
      })
      return { plan, rects: rec.rects }
    }

    // Dog calm renders centered 2x2 cream bean brows at y=21 and glossy wet nose at y=31
    const dogCalm = renderDog('calm', 'idle')
    const calmBeans = dogCalm.rects.filter(
      (r) =>
        r.color === '#FFF7EA' &&
        r.y >= 18 &&
        r.y < dogManifest.faceAnchor.eyeY &&
        r.x >= 20 &&
        r.x <= 44
    )
    expect(calmBeans.length).toBe(2)
    expect(calmBeans.every((b) => b.y === 21 && b.w === 2 && b.h === 2)).toBe(true)
    expect(
      dogCalm.rects.some((r) => r.color === '#B89B8B' && r.y === dogManifest.faceAnchor.noseY)
    ).toBe(true)

    // Dog thinking tilts bean brows asymmetrically (left brow higher than right brow)
    const dogThink = renderDog('calm', 'thinking')
    const thinkBeans = dogThink.rects.filter(
      (r) =>
        r.color === '#FFF7EA' &&
        r.y >= 18 &&
        r.y < dogManifest.faceAnchor.eyeY &&
        r.x >= 20 &&
        r.x <= 46
    )
    expect(thinkBeans.length).toBe(2)
    expect(thinkBeans[0].y).toBeLessThan(thinkBeans[1].y)

    // Dog sad & angry bean brows stay strictly inside forehead (y < eyeY) and never collide with eyes
    for (const emotion of ['sad', 'angry', 'disappointed'] as const) {
      const { rects } = renderDog(emotion, 'idle')
      const yShift = resolveFaceYShift('dog', emotion)
      const ey = dogManifest.faceAnchor.eyeY + yShift
      const beans = rects.filter(
        (r) => r.color === '#FFF7EA' && r.y >= 16 + yShift && r.y < ey && r.x >= 20 && r.x <= 45
      )
      expect(beans.length).toBeGreaterThanOrEqual(2)
      for (const b of beans) {
        expect(b.y + b.h).toBeLessThanOrEqual(ey)
      }
    }

    // Slime dynamic crown sits at crownY=20 on normal_0 and refraction arcs stay inside gel dome (y >= 30)
    const slimeManifest = getPixelPetManifest('slime')
    expect(slimeManifest.faceAnchor.crownY).toBe(20)
    const slimeCalm = createRecordingContext()
    renderPixelPetToContext(slimeCalm.ctx, {
      manifest: slimeManifest,
      plan: {
        ...resolvePixelPetFramePlan({
          style: 'slime',
          emotion: 'calm',
          activity: 'idle',
          elapsedMs: 0,
          lipSyncRemainingMs: 0
        }),
        bodyOffsetY: 0
      },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    const crownGold = slimeCalm.rects.filter((r) => r.color === '#FFE066')
    expect(crownGold.length).toBeGreaterThan(0)
    expect(Math.min(...crownGold.map((r) => r.y))).toBe(22)
    expect(Math.max(...crownGold.map((r) => r.y + r.h))).toBeLessThanOrEqual(30)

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
      const expectedRefraction =
        emotion === 'angry' ? 'rgba(255, 226, 234, 0.82)' : 'rgba(216, 247, 255, 0.82)'
      const slimeRefractionRects = slimeRender.rects.filter(
        (r) => r.color === expectedRefraction && r.y < ey
      )
      expect(slimeRefractionRects.length).toBeGreaterThan(0)
      for (const rect of slimeRefractionRects) {
        // Translucent liquid refraction arcs stay strictly inside gel dome below the dynamic crown
        expect(rect.y).toBeGreaterThanOrEqual(30)
        expect(rect.h).toBe(1)
      }
      // Must never draw dark navy outline eyebrows on top of the red angry slime dome
      expect(
        slimeRender.rects.some((r) => r.color === slimeManifest.palette.outline && r.y < ey)
      ).toBe(false)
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
    const dogMachine = new SpeciesStateMachine('dog', { rng: () => 0.5 })

    // Dog happy + drag_paddle with strong leftward velocity -> positive sway (+3..+4px) must suppress outer tail wag when near edge and never clip past x=64
    const dogHappyBase = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    dogMachine.handleInteraction({ type: 'drag-start' })
    let sawStrongSway = false
    for (let step = 0; step < 15; step += 1) {
      dogMachine.handleInteraction({ type: 'drag-move', velocityX: -40 })
      const overlay = dogMachine.tick({ dtMs: 50, emotion: 'happy', activity: 'idle' })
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
      if (plan.bodyOffsetX > 2) {
        sawStrongSway = true
        expect(rects.some((r) => r.color === '#FFE3A8')).toBe(false)
      }
      for (const rect of rects) {
        expect(rect.x).toBeGreaterThanOrEqual(0)
        expect(rect.y).toBeGreaterThanOrEqual(0)
        expect(rect.x + rect.w).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
        expect(rect.y + rect.h).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
      }
    }
    expect(sawStrongSway).toBe(true)

    // Dog happy + poke_flustered (4-combo) must suppress happy wag accents
    dogMachine.reset()
    dogMachine.handleInteraction({ type: 'poke', comboCount: 4 })
    const dogFlusteredOverlay = dogMachine.tick({ dtMs: 60, emotion: 'happy', activity: 'idle' })
    const dogFlusteredPlan = applyIdleOverlayToPlan(dogHappyBase, dogFlusteredOverlay)
    const dogFlusteredRender = createRecordingContext()
    renderPixelPetToContext(dogFlusteredRender.ctx, {
      manifest: dogManifest,
      plan: dogFlusteredPlan,
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    expect(dogFlusteredRender.rects.some((r) => r.color === '#FFE3A8')).toBe(false)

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

    const catMachine = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    const catHappyBase = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    catMachine.handleInteraction({ type: 'poke', comboCount: 2 })
    const angryOverlay = catMachine.tick({
      dtMs: 60,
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

  it('renders distinct portrait signature poses for thumbnails at elapsedMs=0 and respects neutral/live overrides', () => {
    const catPortrait = resolvePixelPetThumbnailPose('cat')
    const dogPortrait = resolvePixelPetThumbnailPose('dog')
    const slimePortrait = resolvePixelPetThumbnailPose('slime')

    // At least 2 of 3 pets depart from normal_0 standing pose in default portrait mode
    const nonNormalFrames = [catPortrait, dogPortrait, slimePortrait].filter(
      (p) => p.plan.bodyFrame !== 'normal_0'
    )
    expect(nonNormalFrames.length).toBeGreaterThanOrEqual(2)

    expect(catPortrait.plan.bodyFrame).toBe('normal_0')
    expect(catPortrait.pupilOffsetX).toBe(1)
    expect(catPortrait.plan.mouthStyle).toBe('cat-w')
    expect(catPortrait.plan.anatomyState).toBe('ears-twitch:whiskers-up:pupil-slit')

    expect(dogPortrait.plan.bodyFrame).toBe('special_0')
    expect(dogPortrait.plan.mouthStyle).toBe('dog-pant')
    expect(dogPortrait.plan.anatomyState).toBe('shiba-ears-tilt:beans-high:nose-gloss')

    expect(slimePortrait.plan.bodyFrame).toBe('happy_1')
    expect(slimePortrait.plan.mouthStyle).toBe('slime-grin')
    expect(slimePortrait.particles.length).toBe(1)
    expect(slimePortrait.particles[0].kind).toBe('bubble')

    // Neutral mode restores plain normal_0 poses without extra particles
    expect(resolvePixelPetThumbnailPose('dog', { signaturePose: 'neutral' }).plan.bodyFrame).toBe(
      'normal_0'
    )
    expect(resolvePixelPetThumbnailPose('slime', { signaturePose: 'neutral' }).particles).toEqual(
      []
    )
    // Non-calm emotion reflects live emotion rather than locking to portrait
    expect(resolvePixelPetThumbnailPose('dog', { emotion: 'angry' }).plan.bodyFrame).toBe('angry')

    // Rendering portrait thumbnails onto a 64x64 canvas stays strictly within [0..63]
    for (const style of PIXEL_PET_STYLES) {
      const { ctx, rects } = createRecordingContext()
      const fakeCanvas = {
        width: 64,
        height: 64,
        getContext: () => ctx
      } as unknown as HTMLCanvasElement
      renderPixelPetThumbnail(fakeCanvas, style)
      expect(rects.length).toBeGreaterThan(4)
      for (const rect of rects) {
        expect(rect.x).toBeGreaterThanOrEqual(0)
        expect(rect.y).toBeGreaterThanOrEqual(0)
        expect(rect.x + rect.w).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
        expect(rect.y + rect.h).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
      }
    }
  })

  it('paints stripped procedural ears/crown into hit-mask canvas and renders paw_note/gel_drop particles within cost cap', () => {
    // Hit-mask helper covers cat ear tips (y=10), dog ears (y=12), and slime crown (y=20)
    const expectedTopRows: Record<(typeof PIXEL_PET_STYLES)[number], number> = {
      cat: 10,
      dog: 12,
      slime: 20
    }
    for (const style of PIXEL_PET_STYLES) {
      const { ctx, rects } = createRecordingContext()
      drawBaseSpeciesAttachmentsForMask(ctx, getPixelPetManifest(style), 'normal_0')
      expect(rects.length).toBeGreaterThan(4)
      expect(Math.min(...rects.map((r) => r.y))).toBe(expectedTopRows[style])
    }

    // New paw_note and gel_drop particle kinds obey <= 8 px() calls, gravity/sway motion, and MAX_PIXEL_PARTICLES = 8
    for (const kind of ['paw_note', 'gel_drop'] as const) {
      const particles: PixelParticle[] = []
      pushPixelParticle(particles, { kind, x: 30, y: 24 })
      stepPixelParticles(particles, 200)
      expect(particles.length).toBe(1)

      const { ctx, rects } = createRecordingContext()
      renderPixelParticles(ctx, particles, 0, 0, 1)
      expect(rects.length).toBeGreaterThan(0)
      expect(rects.length).toBeLessThanOrEqual(8)

      if (kind === 'gel_drop') {
        const vyBefore = particles[0].vy
        stepPixelParticles(particles, 150)
        expect(particles[0].vy).toBeGreaterThan(vyBefore) // Gravity arc acceleration
      }

      stepPixelParticles(particles, 2000)
      expect(particles.length).toBe(0)
    }

    // Cap stays strictly bounded at MAX_PIXEL_PARTICLES = 8
    const pool: PixelParticle[] = []
    for (let i = 0; i < MAX_PIXEL_PARTICLES + 5; i += 1) {
      pushPixelParticle(pool, { kind: i % 2 === 0 ? 'paw_note' : 'gel_drop', x: 20, y: 20 })
    }
    expect(pool.length).toBe(MAX_PIXEL_PARTICLES)
  })

  it('matches real decoded PNG + procedural attachment hit-mask bounds to manifest.silhouetteByFrame across all 39 cells', () => {
    const pngs = {
      cat: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'cat.png')),
      dog: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'dog.png')),
      slime: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'slime.png'))
    }

    for (const style of PIXEL_PET_STYLES) {
      const manifest = getPixelPetManifest(style)
      const png = pngs[style]

      for (const frame of PIXEL_BODY_FRAME_KEYS) {
        const cell = manifest.frameIndexByKey[frame]
        const mask = new Uint8Array(PIXEL_PET_GRID_SIZE * PIXEL_PET_GRID_SIZE)
        for (let y = 0; y < PIXEL_PET_GRID_SIZE; y += 1) {
          for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
            const alpha = png.rgba[(y * png.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4 + 3]
            if (alpha > 0) mask[y * PIXEL_PET_GRID_SIZE + x] = 1
          }
        }
        const maskCtx = {
          fillStyle: '',
          fillRect(x: number, y: number, w: number, h: number) {
            for (let yy = Math.floor(y); yy < Math.ceil(y + h); yy += 1) {
              for (let xx = Math.floor(x); xx < Math.ceil(x + w); xx += 1) {
                expect(xx).toBeGreaterThanOrEqual(0)
                expect(xx).toBeLessThan(PIXEL_PET_GRID_SIZE)
                expect(yy).toBeGreaterThanOrEqual(0)
                expect(yy).toBeLessThan(PIXEL_PET_GRID_SIZE)
                mask[yy * PIXEL_PET_GRID_SIZE + xx] = 1
              }
            }
          }
        } as unknown as CanvasRenderingContext2D

        drawBaseSpeciesAttachmentsForMask(maskCtx, manifest, frame)

        let minX = PIXEL_PET_GRID_SIZE
        let maxX = -1
        let minY = PIXEL_PET_GRID_SIZE
        let maxY = -1
        for (let y = 0; y < PIXEL_PET_GRID_SIZE; y += 1) {
          for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
            if (mask[y * PIXEL_PET_GRID_SIZE + x]) {
              if (x < minX) minX = x
              if (x > maxX) maxX = x
              if (y < minY) minY = y
              if (y > maxY) maxY = y
            }
          }
        }

        expect({ left: minX, top: minY, right: maxX, bottom: maxY }).toEqual(
          manifest.silhouetteByFrame[frame]
        )
      }
    }
  })

  it('clamps compound squash/stretch and offset transforms strictly inside [0..64] with real Canvas2D transforms', () => {
    const pngs = {
      cat: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'cat.png')),
      dog: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'dog.png')),
      slime: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'slime.png'))
    }

    const measureTransformedBounds = (
      style: (typeof PIXEL_PET_STYLES)[number],
      plan: PixelPetFramePlan,
      scaleX = 1,
      scaleY = 1
    ): { minX: number; maxX: number; minY: number; maxY: number } => {
      const manifest = getPixelPetManifest(style)
      const png = pngs[style]
      const cell = manifest.frameIndexByKey[plan.bodyFrame]
      let tx = 0
      let ty = 0
      let sx = 1
      let sy = 1
      const stack: Array<[number, number, number, number]> = []
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity

      const recordBox = (x: number, y: number, w: number, h: number): void => {
        const x1 = tx + x * sx
        const y1 = ty + y * sy
        const x2 = tx + (x + w) * sx
        const y2 = ty + (y + h) * sy
        if (x1 < minX) minX = x1
        if (x2 > maxX) maxX = x2
        if (y1 < minY) minY = y1
        if (y2 > maxY) maxY = y2
      }

      const ctx = {
        imageSmoothingEnabled: true,
        globalAlpha: 1,
        fillStyle: '',
        save() {
          stack.push([tx, ty, sx, sy])
        },
        restore() {
          const prev = stack.pop()
          if (prev) [tx, ty, sx, sy] = prev
        },
        translate(dx: number, dy: number) {
          tx += dx * sx
          ty += dy * sy
        },
        scale(kx: number, ky: number) {
          sx *= kx
          sy *= ky
        },
        fillRect(x: number, y: number, w: number, h: number) {
          recordBox(x, y, w, h)
        },
        drawImage(
          _img: unknown,
          _sx: number,
          _sy: number,
          sw: number,
          _sh: number,
          dx: number,
          dy: number
        ) {
          if (sw !== PIXEL_PET_GRID_SIZE) return
          let pMinX = PIXEL_PET_GRID_SIZE
          let pMaxX = -1
          let pMinY = PIXEL_PET_GRID_SIZE
          let pMaxY = -1
          for (let y = 0; y < PIXEL_PET_GRID_SIZE; y += 1) {
            for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
              if (png.rgba[(y * png.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4 + 3] > 0) {
                if (x < pMinX) pMinX = x
                if (x > pMaxX) pMaxX = x
                if (y < pMinY) pMinY = y
                if (y > pMaxY) pMaxY = y
              }
            }
          }
          recordBox(dx + pMinX, dy + pMinY, pMaxX - pMinX + 1, pMaxY - pMinY + 1)
        },
        clearRect() {
          // No-op stub
        }
      } as unknown as CanvasRenderingContext2D

      renderPixelPetToContext(ctx, {
        manifest,
        plan,
        destX: 0,
        destY: 0,
        scale: 1,
        spriteSheet: fakeSpriteSheet,
        vfxSheet: fakeSpriteSheet,
        scaleX,
        scaleY
      })
      return { minX, maxX, minY, maxY }
    }

    // Disappointed bottom=63 frames with +1 offset, slime sad+error, and extreme drag/poke overlays never clip
    for (const style of PIXEL_PET_STYLES) {
      for (const emotion of LIVE2D_EMOTIONS) {
        for (const activity of LIVE2D_ACTIVITIES) {
          const plan = resolvePixelPetFramePlan({
            style,
            emotion,
            activity,
            elapsedMs: 100,
            lipSyncRemainingMs: activity === 'talking' ? 240 : 0
          })
          const bounds = measureTransformedBounds(style, plan)
          expect(bounds.minX).toBeGreaterThanOrEqual(-0.01)
          expect(bounds.minY).toBeGreaterThanOrEqual(-0.01)
          expect(bounds.maxX).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE + 0.01)
          expect(bounds.maxY).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE + 0.01)
        }
      }

      // Extreme compound drag + error AND poke_angry squash/stretch stay strictly inside [0..64]
      const machine = new SpeciesStateMachine(style, { rng: () => 0.5 })
      const errBase = resolvePixelPetFramePlan({
        style,
        emotion: 'happy',
        activity: 'error',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      machine.handleInteraction({ type: 'drag-start' })
      for (let i = 0; i < 6; i += 1) {
        machine.handleInteraction({ type: 'drag-move', velocityX: -40 })
      }
      const dragOv = machine.tick({ dtMs: 50, emotion: 'happy', activity: 'error' })
      const dragPlan = applyIdleOverlayToPlan(errBase, dragOv)
      const dragBounds = measureTransformedBounds(style, dragPlan, dragOv.scaleX, dragOv.scaleY)
      expect(dragBounds.minX).toBeGreaterThanOrEqual(-0.01)
      expect(dragBounds.minY).toBeGreaterThanOrEqual(-0.01)
      expect(dragBounds.maxX).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE + 0.01)
      expect(dragBounds.maxY).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE + 0.01)

      machine.reset()
      const calmBase = resolvePixelPetFramePlan({
        style,
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      machine.handleInteraction({ type: 'poke', comboCount: 3 })
      for (const dt of [50, 300, 600]) {
        const pokeOv = machine.tick({ dtMs: dt, emotion: 'calm', activity: 'idle' })
        const pokePlan = applyIdleOverlayToPlan(calmBase, pokeOv)
        const pokeBounds = measureTransformedBounds(style, pokePlan, pokeOv.scaleX, pokeOv.scaleY)
        expect(pokeBounds.minX).toBeGreaterThanOrEqual(-0.01)
        expect(pokeBounds.minY).toBeGreaterThanOrEqual(-0.01)
        expect(pokeBounds.maxX).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE + 0.01)
        expect(pokeBounds.maxY).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE + 0.01)
      }
    }

    // Identity check: normal calm idle transforms pass through clampPixelPetTransform untouched
    const normalCat = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(clampPixelPetTransform(getPixelPetManifest('cat'), normalCat, 1, 1)).toEqual({
      offsetX: 0,
      offsetY: 0,
      scaleX: 1,
      scaleY: 1
    })
  })

  it('renders Phase 4 native action frames with back-facing ear anatomy for cat action_0 and aligned dog/slime anchors', () => {
    // 1. Cat back-turned refusal (action_0): draws back-view calico ears only, suppressing front eyes/whiskers/blush/pink ear canal
    const catManifest = getPixelPetManifest('cat')
    const catBase = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'angry',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const catBackPlan: PixelPetFramePlan = {
      ...catBase,
      bodyFrame: 'action_0',
      showCheeks: true,
      anatomyState: 'ears-airplane:whiskers-droop:pupil-sharp',
      visualSignature: computeVisualSignature({ ...catBase, bodyFrame: 'action_0' })
    }
    const catBack = createRecordingContext()
    renderPixelPetToContext(catBack.ctx, {
      manifest: catManifest,
      plan: catBackPlan,
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    expect(catBack.rects.length).toBeGreaterThan(10)
    expect(catBack.rects.some((r) => r.color === catManifest.palette.eye)).toBe(false)
    expect(catBack.rects.some((r) => r.color === catManifest.palette.cheek)).toBe(false)
    expect(catBack.rects.some((r) => r.color === '#C99A8E')).toBe(false)
    expect(catBack.rects.some((r) => r.color === '#F07F9B')).toBe(false)
    expect(catBack.rects.some((r) => r.color === '#FFA5BB')).toBe(false)
    // Mirrored calico back ears: orange on left side (x < 32), brown on right side (x >= 32)
    expect(catBack.rects.some((r) => r.color === '#F6AC63' && r.x < 32)).toBe(true)
    expect(catBack.rects.some((r) => r.color === '#7A5348' && r.x >= 32)).toBe(true)

    // 2. Dog play-bow (action_0): head shifted left (xShift=-2, yShift=+4) with raised-tail wag glints cleanly inside [0..63]
    const dogManifest = getPixelPetManifest('dog')
    const dogBase = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const dogBowPlan: PixelPetFramePlan = {
      ...dogBase,
      bodyFrame: 'action_0',
      bodyOffsetX: 0,
      bodyOffsetY: 0,
      mouthStyle: 'dog-smile',
      anatomyState: 'shiba-ears-perk:beans-high:nose-wag',
      visualSignature: computeVisualSignature({ ...dogBase, bodyFrame: 'action_0' })
    }
    const dogBow = createRecordingContext()
    renderPixelPetToContext(dogBow.ctx, {
      manifest: dogManifest,
      plan: dogBowPlan,
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    // Dynamic nose shifts left by 2px (mouthX=31 -> mx=29, nose at x=28, y=35) and wag glint hovers above tucked raised tail at y=21..22
    expect(
      dogBow.rects.some((r) => r.color === '#3D261C' && r.x === 28 && r.y === 35 && r.w === 4)
    ).toBe(true)
    expect(dogBow.rects.some((r) => r.color === '#FFE3A8' && r.x === 50 && r.y === 22)).toBe(true)
    // Dog action_0 with nose-wag keeps zero horizontal clamping drift during play-bow & stretch squash
    expect(clampPixelPetTransform(dogManifest, dogBowPlan, 1.08, 0.92)).toEqual({
      offsetX: 0,
      offsetY: 0,
      scaleX: 1.08,
      scaleY: 0.92
    })
    for (const rect of dogBow.rects) {
      expect(rect.x).toBeGreaterThanOrEqual(0)
      expect(rect.y).toBeGreaterThanOrEqual(0)
      expect(rect.x + rect.w).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
      expect(rect.y + rect.h).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
    }

    // 3. Slime squish (action_0, domeTop=36) & teardrop (action_1, domeTop=24): crown & refraction arcs align cleanly
    const slimeManifest = getPixelPetManifest('slime')
    const slimeBase = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'sad',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    // Narrow teardrop action_1 crown-slip perches on the upper-right gel shoulder (x <= 44, no overhang past 44)
    const teardropSlip = createRecordingContext()
    renderPixelPetToContext(teardropSlip.ctx, {
      manifest: slimeManifest,
      plan: {
        ...slimeBase,
        bodyFrame: 'action_1',
        bodyOffsetX: 0,
        bodyOffsetY: 0,
        anatomyState: 'crown-slip:core-float',
        visualSignature: computeVisualSignature({ ...slimeBase, bodyFrame: 'action_1' })
      },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    const slipCrownGold = teardropSlip.rects.filter((r) => r.color === '#FFE066')
    expect(slipCrownGold.length).toBeGreaterThan(0)
    expect(Math.max(...slipCrownGold.map((r) => r.x + r.w))).toBeLessThanOrEqual(42)

    const expectedSlimeCrowns: ReadonlyArray<['action_0' | 'action_1', number, number]> = [
      ['action_0', 26, 36],
      ['action_1', 14, 24]
    ]
    for (const [frame, expectedCrownTop, domeTop] of expectedSlimeCrowns) {
      const { ctx: maskCtx, rects: maskRects } = createRecordingContext()
      drawBaseSpeciesAttachmentsForMask(maskCtx, slimeManifest, frame)
      expect(Math.min(...maskRects.map((r) => r.y))).toBe(expectedCrownTop)

      const plan: PixelPetFramePlan = {
        ...slimeBase,
        bodyFrame: frame,
        bodyOffsetX: 0,
        bodyOffsetY: 0,
        visualSignature: computeVisualSignature({ ...slimeBase, bodyFrame: frame })
      }
      const rendered = createRecordingContext()
      renderPixelPetToContext(rendered.ctx, {
        manifest: slimeManifest,
        plan,
        destX: 0,
        destY: 0,
        scale: 1,
        spriteSheet: fakeSpriteSheet,
        vfxSheet: fakeSpriteSheet
      })
      const refractionRects = rendered.rects.filter(
        (r) => r.color === 'rgba(216, 247, 255, 0.82)' && r.h === 1
      )
      expect(refractionRects.length).toBeGreaterThan(0)
      for (const rect of refractionRects) {
        expect(rect.y).toBeGreaterThanOrEqual(domeTop)
      }
    }
  })
})
