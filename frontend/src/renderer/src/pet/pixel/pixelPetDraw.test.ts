import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import {
  PIXEL_BODY_FRAME_KEYS,
  PIXEL_PET_GRID_SIZE,
  PIXEL_VFX_CELL_KEYS,
  PIXEL_VFX_CELL_SIZE,
  PIXEL_VFX_INDEX_BY_KEY,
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
  resolveAdaptiveVfxPosition,
  resolveEffectivePalette,
  resolvePixelPetThumbnailPose,
  resolveQuantizedRenderTransform,
  resolveSpeciesAdaptedVfxSheet,
  resolveUnitOffsetBounds
} from './pixelPetDraw'
import {
  drawBaseSpeciesAttachmentsForMask,
  drawCatSideGlanceOverlay,
  drawEyePair,
  drawMouth,
  drawSpeciesAnatomyLayer,
  drawSpeciesCheeks,
  resolveFaceAnchors,
  resolveFaceYShift,
  resolveSlimeCrownY
} from './pixelPetExpressionPrimitives'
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

  expect(colorType).toBe(6)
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

const PIXEL_ASSETS_DIR = resolve(__dirname, '../../assets/pixel-pets')

function expectRectsInsideGrid(rects: readonly RecordedRect[]): void {
  const outOfBounds = rects.find(
    (rect) =>
      rect.x < 0 ||
      rect.y < 0 ||
      rect.x + rect.w > PIXEL_PET_GRID_SIZE ||
      rect.y + rect.h > PIXEL_PET_GRID_SIZE
  )
  expect(outOfBounds).toBeUndefined()
}

describe('pixelPetDraw core rendering & bounds invariants', () => {
  it('renders all 60 states and all species mouth primitives strictly inside the 64x64 grid', () => {
    const mouthStyles: readonly PixelMouthStyle[] = [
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
            expectRectsInsideGrid(rects)
          }
        }
      }

      for (const frame of PIXEL_BODY_FRAME_KEYS) {
        for (const mouthStyle of mouthStyles) {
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
          expectRectsInsideGrid(rects)
        }
      }
    }

    // Back-turned cat action_0 renders back geometry inside [0..64] without front eyes or cheeks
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
    expect(catBack.rects.length).toBeGreaterThan(1)
    expectRectsInsideGrid(catBack.rects)
    expect(catBack.rects.some((r) => r.color === catManifest.palette.eye)).toBe(false)
    expect(catBack.rects.some((r) => r.color === catManifest.palette.cheek)).toBe(false)
  })

  it('renders thumbnails inside the 64x64 grid and respects neutral/live emotion overrides', () => {
    expect(resolvePixelPetThumbnailPose('dog', { signaturePose: 'neutral' }).plan.bodyFrame).toBe(
      'normal_0'
    )
    expect(resolvePixelPetThumbnailPose('slime', { signaturePose: 'neutral' }).particles).toEqual(
      []
    )
    expect(resolvePixelPetThumbnailPose('dog', { emotion: 'angry' }).plan.bodyFrame).toBe('angry')

    for (const style of PIXEL_PET_STYLES) {
      const { ctx, rects } = createRecordingContext()
      const fakeCanvas = {
        width: 64,
        height: 64,
        getContext: () => ctx
      } as unknown as HTMLCanvasElement
      renderPixelPetThumbnail(fakeCanvas, style)
      expect(rects.length).toBeGreaterThan(4)
      expectRectsInsideGrid(rects)
    }
  })

  it('paints procedural attachments into hit-mask inside [0..64] and keeps particles within cost and pool caps', () => {
    for (const style of PIXEL_PET_STYLES) {
      const { ctx, rects } = createRecordingContext()
      drawBaseSpeciesAttachmentsForMask(ctx, getPixelPetManifest(style), 'normal_0')
      expect(rects.length).toBeGreaterThan(4)
      expectRectsInsideGrid(rects)
    }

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
        expect(particles[0].vy).toBeGreaterThan(vyBefore)
      }

      stepPixelParticles(particles, 2000)
      expect(particles.length).toBe(0)
    }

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

  it('clips dangerTint strictly to opaque sprite pixels via source-atop (zero red alpha outside contour) and scales 3-band ellipse shadow with lift', () => {
    const pngs = {
      cat: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'cat.png')),
      dog: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'dog.png')),
      slime: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'slime.png'))
    }

    // Software RGBA 64x64 scratch canvas verifying real source-atop compositing against decoded PNG bytes
    const createRgbaScratchCanvas = (
      png: DecodedPng
    ): { canvas: HTMLCanvasElement; rgba: Uint8Array } => {
      const rgba = new Uint8Array(PIXEL_PET_GRID_SIZE * PIXEL_PET_GRID_SIZE * 4)
      let compositeOp = 'source-over'
      let fillStyle = '#000000'
      const parseRgba = (color: string): [number, number, number, number] => {
        const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/.exec(color)
        if (!match) return [0, 0, 0, 1]
        return [
          Number(match[1]),
          Number(match[2]),
          Number(match[3]),
          match[4] !== undefined ? Number(match[4]) : 1
        ]
      }
      const scratchCtx = {
        imageSmoothingEnabled: false,
        get globalCompositeOperation() {
          return compositeOp
        },
        set globalCompositeOperation(op: string) {
          compositeOp = op
        },
        get fillStyle() {
          return fillStyle
        },
        set fillStyle(color: string) {
          fillStyle = color
        },
        clearRect() {
          rgba.fill(0)
        },
        drawImage(
          _img: unknown,
          sx: number,
          sy: number,
          sw: number,
          sh: number,
          dx: number,
          dy: number
        ) {
          for (let y = 0; y < sh; y += 1) {
            for (let x = 0; x < sw; x += 1) {
              const srcIdx = ((sy + y) * png.width + (sx + x)) * 4
              const dstIdx = ((dy + y) * PIXEL_PET_GRID_SIZE + (dx + x)) * 4
              rgba[dstIdx] = png.rgba[srcIdx]
              rgba[dstIdx + 1] = png.rgba[srcIdx + 1]
              rgba[dstIdx + 2] = png.rgba[srcIdx + 2]
              rgba[dstIdx + 3] = png.rgba[srcIdx + 3]
            }
          }
        },
        fillRect(x: number, y: number, w: number, h: number) {
          const [sr, sg, sb, sa] = parseRgba(fillStyle)
          for (
            let yy = Math.max(0, Math.floor(y));
            yy < Math.min(PIXEL_PET_GRID_SIZE, Math.ceil(y + h));
            yy += 1
          ) {
            for (
              let xx = Math.max(0, Math.floor(x));
              xx < Math.min(PIXEL_PET_GRID_SIZE, Math.ceil(x + w));
              xx += 1
            ) {
              const idx = (yy * PIXEL_PET_GRID_SIZE + xx) * 4
              const dstA = rgba[idx + 3]
              if (compositeOp === 'source-atop') {
                if (dstA === 0) continue
                rgba[idx] = Math.round(sr * sa + rgba[idx] * (1 - sa))
                rgba[idx + 1] = Math.round(sg * sa + rgba[idx + 1] * (1 - sa))
                rgba[idx + 2] = Math.round(sb * sa + rgba[idx + 2] * (1 - sa))
                // source-atop preserves exact destination alpha
              } else {
                rgba[idx] = sr
                rgba[idx + 1] = sg
                rgba[idx + 2] = sb
                rgba[idx + 3] = Math.round(sa * 255)
              }
            }
          }
        }
      } as unknown as CanvasRenderingContext2D

      const canvas = {
        width: PIXEL_PET_GRID_SIZE,
        height: PIXEL_PET_GRID_SIZE,
        getContext: () => scratchCtx
      } as unknown as HTMLCanvasElement
      return { canvas, rgba }
    }

    for (const style of PIXEL_PET_STYLES) {
      const manifest = getPixelPetManifest(style)
      const png = pngs[style]
      const plan = resolvePixelPetFramePlan({
        style,
        emotion: 'calm',
        activity: 'error',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      expect(plan.dangerTint).toBe(true)

      const scratch = createRgbaScratchCanvas(png)
      const { ctx, rects } = createRecordingContext()
      renderPixelPetToContext(ctx, {
        manifest,
        plan,
        destX: 0,
        destY: 0,
        scale: 1,
        spriteSheet: fakeSpriteSheet,
        vfxSheet: fakeSpriteSheet,
        scratchCanvas: scratch.canvas
      })

      // Must NOT paint a red rectangle directly onto main ctx
      expect(rects.some((r) => r.color.includes('198, 66, 66'))).toBe(false)

      const cell = manifest.frameIndexByKey[plan.bodyFrame]
      let opaqueTintedCount = 0
      for (let y = 0; y < PIXEL_PET_GRID_SIZE; y += 1) {
        for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
          const srcIdx = (y * png.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4
          const dstIdx = (y * PIXEL_PET_GRID_SIZE + x) * 4
          const srcA = png.rgba[srcIdx + 3]
          const dstA = scratch.rgba[dstIdx + 3]
          if (srcA === 0) {
            expect(dstA).toBe(0)
            expect(scratch.rgba[dstIdx]).toBe(0)
          } else {
            expect(dstA).toBe(srcA)
            if (
              scratch.rgba[dstIdx] !== png.rgba[srcIdx] ||
              scratch.rgba[dstIdx + 1] !== png.rgba[srcIdx + 1]
            ) {
              opaqueTintedCount += 1
            }
          }
        }
      }
      expect(opaqueTintedCount).toBeGreaterThan(100)
    }

    // 3-stepped pixel ellipse shadow attenuates width and alpha when pet lifts upward (bodyOffsetY < 0)
    const catManifest = getPixelPetManifest('cat')
    const basePlan = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const grounded = createRecordingContext()
    renderPixelPetToContext(grounded.ctx, {
      manifest: catManifest,
      plan: { ...basePlan, bodyOffsetY: 0, shadowScaleX: 1 },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    const lifted = createRecordingContext()
    renderPixelPetToContext(lifted.ctx, {
      manifest: catManifest,
      plan: { ...basePlan, bodyOffsetY: -6, shadowScaleX: 1 },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })

    const groundedShadowRects = grounded.rects.filter(
      (r) => r.y >= 60 && r.color.startsWith('rgba(24, 34, 64')
    )
    const liftedShadowRects = lifted.rects.filter(
      (r) => r.y >= 60 && r.color.startsWith('rgba(24, 34, 64')
    )
    expect(groundedShadowRects.length).toBe(4)
    expect(new Set(groundedShadowRects.map((r) => r.y))).toEqual(new Set([60, 61, 62]))
    const maxGroundedW = Math.max(...groundedShadowRects.map((r) => r.w))
    const maxLiftedW = Math.max(...liftedShadowRects.map((r) => r.w))
    expect(maxLiftedW).toBeLessThan(maxGroundedW)

    // Horizontal offset tracks bodyOffsetX while staying strictly inside [0..64]
    const shiftedRight = createRecordingContext()
    renderPixelPetToContext(shiftedRight.ctx, {
      manifest: catManifest,
      plan: { ...basePlan, bodyOffsetX: 4, bodyOffsetY: 0, shadowScaleX: 1 },
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: fakeSpriteSheet,
      vfxSheet: fakeSpriteSheet
    })
    const groundedCenterX = Math.min(...groundedShadowRects.map((r) => r.x))
    const shiftedShadowRects = shiftedRight.rects.filter(
      (r) => r.y >= 60 && r.color.startsWith('rgba(24, 34, 64')
    )
    expect(Math.min(...shiftedShadowRects.map((r) => r.x))).toBeGreaterThan(groundedCenterX)
    for (const rect of shiftedShadowRects) {
      expect(rect.x).toBeGreaterThanOrEqual(0)
      expect(rect.x + rect.w).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE)
    }
  })

  it('uses integer offscreen upscaling + high-quality smoothing for non-integer thumbnails and recovers after null getContext', async () => {
    const { renderPixelPetThumbnail } = await import('./pixelPetDraw')

    const createdCanvases: Array<{
      width: number
      height: number
      smoothingStates: boolean[]
      drawCalls: unknown[][]
    }> = []

    const origDocument = globalThis.document
    ;(globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => null
      })
    }

    const workingCreateElement = (): {
      width: number
      height: number
      getContext: () => CanvasRenderingContext2D
    } => {
      const record = {
        width: 0,
        height: 0,
        smoothingStates: [] as boolean[],
        drawCalls: [] as unknown[][]
      }
      createdCanvases.push(record)
      let smoothing = false
      const noop = (): undefined => undefined
      const offCtx = {
        get imageSmoothingEnabled() {
          return smoothing
        },
        set imageSmoothingEnabled(v: boolean) {
          smoothing = v
          record.smoothingStates.push(v)
        },
        fillStyle: '#000000',
        globalAlpha: 1,
        clearRect: noop,
        fillRect: noop,
        drawImage(...args: unknown[]) {
          record.drawCalls.push(args)
        },
        save: noop,
        restore: noop,
        translate: noop,
        scale: noop
      } as unknown as CanvasRenderingContext2D
      return {
        get width() {
          return record.width
        },
        set width(v: number) {
          record.width = v
        },
        get height() {
          return record.height
        },
        set height(v: number) {
          record.height = v
        },
        getContext: () => offCtx
      }
    }

    const makeTargetCanvas = (
      size: number
    ): {
      canvas: HTMLCanvasElement
      drawImages: Array<{ smoothing: boolean; quality: string; args: unknown[] }>
    } => {
      let smoothing = false
      let quality = 'low'
      const noop = (): undefined => undefined
      const drawImages: Array<{ smoothing: boolean; quality: string; args: unknown[] }> = []
      const targetCtx = {
        get imageSmoothingEnabled() {
          return smoothing
        },
        set imageSmoothingEnabled(v: boolean) {
          smoothing = v
        },
        get imageSmoothingQuality() {
          return quality
        },
        set imageSmoothingQuality(v: string) {
          quality = v
        },
        fillStyle: '#000000',
        globalAlpha: 1,
        clearRect: noop,
        fillRect: noop,
        drawImage(...args: unknown[]) {
          drawImages.push({ smoothing, quality, args })
        },
        save: noop,
        restore: noop,
        translate: noop,
        scale: noop
      }
      const canvas = {
        width: size,
        height: size,
        getContext: () => targetCtx
      } as unknown as HTMLCanvasElement
      return { canvas, drawImages }
    }

    try {
      // 1. First call encounters null offscreen getContext -> falls back cleanly WITHOUT permanently locking null
      const first48 = makeTargetCanvas(48)
      renderPixelPetThumbnail(first48.canvas, 'cat')
      expect(createdCanvases).toHaveLength(0)

      // 2. Subsequent environment/mock providing a real 2D context recovers, renders to 128x128 integer buffer, then high-quality blits to 48x48
      ;(globalThis as unknown as { document: unknown }).document = {
        createElement: workingCreateElement
      }
      const second48 = makeTargetCanvas(48)
      renderPixelPetThumbnail(second48.canvas, 'cat')
      expect(createdCanvases).toHaveLength(1)
      expect(createdCanvases[0].width).toBe(128)
      expect(createdCanvases[0].height).toBe(128)
      expect(second48.drawImages).toHaveLength(1)
      expect(second48.drawImages[0].smoothing).toBe(true)
      expect(second48.drawImages[0].quality).toBe('high')
      expect(second48.drawImages[0].args.slice(1)).toEqual([0, 0, 128, 128, 0, 0, 48, 48])

      // 3. Exact integer multiple (128x128) renders directly crisp without offscreen downsample blit
      const exact128 = makeTargetCanvas(128)
      renderPixelPetThumbnail(exact128.canvas, 'cat')
      expect(exact128.drawImages.some((call) => call.smoothing)).toBe(false)
    } finally {
      ;(globalThis as unknown as { document: unknown }).document = origDocument
    }
  })
})

function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return 0
  const n = Number.parseInt(m[1], 16)
  const toLinear = (channel: number): number => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  const r = toLinear((n >> 16) & 0xff)
  const g = toLinear((n >> 8) & 0xff)
  const b = toLinear(n & 0xff)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function wcagContrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA)
  const lb = relativeLuminance(hexB)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

describe('Phase 1 pixel upgrade & objective metrics (METRIC-P1..P7)', () => {
  const pngs = {
    cat: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'cat.png')),
    dog: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'dog.png')),
    slime: decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'slime.png'))
  }
  const vfxPng = decodePngRgba(resolve(PIXEL_ASSETS_DIR, 'vfx-sheet.png'))

  it('METRIC-P1 & METRIC-P2: enforces zero redundant dead frames and meaningful non-tail body/head/limb pose differentiation', () => {
    for (const style of PIXEL_PET_STYLES) {
      const png = pngs[style]
      const manifest = getPixelPetManifest(style)
      const count = PIXEL_BODY_FRAME_KEYS.length

      // METRIC-P1: 0 pairs of 100% identical frames across all 78 cell pairs per species
      for (let i = 0; i < count; i += 1) {
        const cellA = manifest.frameIndexByKey[PIXEL_BODY_FRAME_KEYS[i]]
        for (let j = i + 1; j < count; j += 1) {
          const cellB = manifest.frameIndexByKey[PIXEL_BODY_FRAME_KEYS[j]]
          let diffPx = 0
          for (let y = 0; y < PIXEL_PET_GRID_SIZE; y += 1) {
            for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
              const idxA = (y * png.width + (cellA * PIXEL_PET_GRID_SIZE + x)) * 4
              const idxB = (y * png.width + (cellB * PIXEL_PET_GRID_SIZE + x)) * 4
              if (
                png.rgba[idxA] !== png.rgba[idxB] ||
                png.rgba[idxA + 1] !== png.rgba[idxB + 1] ||
                png.rgba[idxA + 2] !== png.rgba[idxB + 2] ||
                png.rgba[idxA + 3] !== png.rgba[idxB + 3]
              ) {
                diffPx += 1
              }
            }
          }
          expect(
            diffPx,
            `${style} ${PIXEL_BODY_FRAME_KEYS[i]} vs ${PIXEL_BODY_FRAME_KEYS[j]} must not be identical`
          ).toBeGreaterThanOrEqual(120)
        }
      }

      // METRIC-P2 / METRIC-A1: Core frames must genuinely change in torso/head/limb zone (x=10..46),
      // distinguishing gentle 2x2 breathing/accent frames from full posture-shift frames
      const normalCell = manifest.frameIndexByKey.normal_0
      const gentleTorsoFrames = ['normal_1', 'happy_0', 'sad', 'special_0'] as const
      const strongPoseFrames = ['thinking', 'special_1', 'sleep', 'action_0', 'action_1'] as const
      const measureTorsoDiff = (frame: (typeof PIXEL_BODY_FRAME_KEYS)[number]): number => {
        const cell = manifest.frameIndexByKey[frame]
        let torsoDiff = 0
        for (let y = 0; y < PIXEL_PET_GRID_SIZE; y += 1) {
          for (let x = 10; x <= 46; x += 1) {
            const idxA = (y * png.width + (normalCell * PIXEL_PET_GRID_SIZE + x)) * 4
            const idxB = (y * png.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4
            if (
              png.rgba[idxA] !== png.rgba[idxB] ||
              png.rgba[idxA + 1] !== png.rgba[idxB + 1] ||
              png.rgba[idxA + 2] !== png.rgba[idxB + 2] ||
              png.rgba[idxA + 3] !== png.rgba[idxB + 3]
            ) {
              torsoDiff += 1
            }
          }
        }
        return torsoDiff
      }
      for (const frame of gentleTorsoFrames) {
        expect(
          measureTorsoDiff(frame),
          `${style}:${frame} must have gentle non-tail torso/paw/accessory motion (x=10..46 >= 48px)`
        ).toBeGreaterThanOrEqual(48)
      }
      for (const frame of strongPoseFrames) {
        expect(
          measureTorsoDiff(frame),
          `${style}:${frame} must differ substantially in torso/head/limbs (x=10..46 >= 150px)`
        ).toBeGreaterThanOrEqual(150)
      }
    }
  })

  it('METRIC-P3 / METRIC-A1: verifies strict retro 2x2 block uniformity across all 39 cells, low-zoom anti-crawl quantization, and species VFX outline adaptation', () => {
    for (const style of PIXEL_PET_STYLES) {
      const png = pngs[style]
      const manifest = getPixelPetManifest(style)
      for (const frame of PIXEL_BODY_FRAME_KEYS) {
        const cell = manifest.frameIndexByKey[frame]
        let nonUniformBlocks = 0
        for (let by = 0; by < PIXEL_PET_GRID_SIZE; by += 2) {
          for (let bx = 0; bx < PIXEL_PET_GRID_SIZE; bx += 2) {
            const keys = new Set<string>()
            for (let dy = 0; dy < 2; dy += 1) {
              for (let dx = 0; dx < 2; dx += 1) {
                const idx = ((by + dy) * png.width + (cell * PIXEL_PET_GRID_SIZE + bx + dx)) * 4
                keys.add(
                  `${png.rgba[idx]},${png.rgba[idx + 1]},${png.rgba[idx + 2]},${png.rgba[idx + 3]}`
                )
              }
            }
            if (keys.size > 1) nonUniformBlocks += 1
          }
        }
        expect(
          nonUniformBlocks,
          `${style}:${frame} must maintain strict retro 2x2 logical block uniformity`
        ).toBe(0)
      }
    }

    // Low-zoom (scale <= 2) micro-breathing snaps scale to (1,1) to eliminate pixel crawling
    // while converting noticeable breathing amplitude (|scaleY - 1| >= 0.012) into a crisp integer 1px vertical pulse
    const lowZoomBreath = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: 0, scaleX: 0.99, scaleY: 1.018 },
      2
    )
    expect(lowZoomBreath.scaleX).toBe(1)
    expect(lowZoomBreath.scaleY).toBe(1)
    expect(lowZoomBreath.offsetY).toBe(-1)
    expect(lowZoomBreath.antiCrawlSnapped).toBe(true)

    // Large intentional deformation (slime pancake 1.22 / 0.72) is preserved & quantized cleanly at both low & high zoom
    const lowZoomSquish = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: 0, scaleX: 1.22, scaleY: 0.72 },
      2
    )
    expect(lowZoomSquish.scaleX).toBeGreaterThan(1.18)
    expect(lowZoomSquish.scaleX).toBeLessThanOrEqual(1.22)
    expect(lowZoomSquish.scaleY).toBeLessThan(0.76)
    expect(lowZoomSquish.scaleY).toBeGreaterThanOrEqual(0.72)

    const highZoomBreath = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: 0, scaleX: 0.985, scaleY: 1.022 },
      4
    )
    expect(highZoomBreath.scaleY).toBeGreaterThan(1)
    expect(highZoomBreath.scaleY).toBeLessThanOrEqual(1.022)
    expect(highZoomBreath.antiCrawlSnapped).toBe(false)

    // Species VFX outline recoloring replaces #252B3B with target species outline color (e.g. cat #3B2830)
    const fakeVfx = {
      complete: true,
      naturalWidth: vfxPng.width,
      naturalHeight: vfxPng.height
    } as unknown as HTMLImageElement
    const rgbaCopy = new Uint8ClampedArray(vfxPng.rgba)
    const origDocument = globalThis.document
    ;(globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({
        width: vfxPng.width,
        height: vfxPng.height,
        getContext: () => ({
          imageSmoothingEnabled: false,
          clearRect: () => undefined,
          drawImage: () => undefined,
          getImageData: () => ({ data: rgbaCopy }),
          putImageData(imgData: { data: Uint8ClampedArray }) {
            rgbaCopy.set(imgData.data)
          }
        })
      })
    }
    try {
      const catOutline = getPixelPetManifest('cat').palette.outline
      const adapted = resolveSpeciesAdaptedVfxSheet(fakeVfx, catOutline)
      expect(adapted).not.toBe(fakeVfx)
      // Dynamically verify #252B3B pixels were recolored to active cat outline (Route A: #3B2830)
      const catHex = Number.parseInt(catOutline.replace('#', ''), 16)
      const expectedR = (catHex >> 16) & 0xff
      const expectedG = (catHex >> 8) & 0xff
      const expectedB = catHex & 0xff
      let catOutlineHits = 0
      let remainingSlateHits = 0
      for (let i = 0; i < rgbaCopy.length; i += 4) {
        if (rgbaCopy[i + 3] === 0) continue
        if (
          rgbaCopy[i] === expectedR &&
          rgbaCopy[i + 1] === expectedG &&
          rgbaCopy[i + 2] === expectedB
        ) {
          catOutlineHits += 1
        }
        if (rgbaCopy[i] === 0x25 && rgbaCopy[i + 1] === 0x2b && rgbaCopy[i + 2] === 0x3b) {
          remainingSlateHits += 1
        }
      }
      expect(catOutlineHits).toBeGreaterThan(100)
      expect(remainingSlateHits).toBe(0)
    } finally {
      ;(globalThis as unknown as { document: unknown }).document = origDocument
    }
  })

  it('METRIC-P5: guarantees 0 px overlap between Layer 4 VFX badges and body+ears/crown across all 39 frames x all anatomy poses x all 8 VFX cells', () => {
    const anatomyPosesByStyle = {
      cat: [
        'ears-upright:whiskers-level:pupil-slit',
        'ears-twitch:whiskers-level:pupil-slit',
        'ears-perked:whiskers-up:pupil-dilated',
        'ears-airplane:whiskers-bristle:pupil-sharp',
        'ears-droop:whiskers-droop:pupil-slit'
      ],
      dog: [
        'shiba-ears-up:beans-neutral:nose-gloss',
        'shiba-ears-twitch:beans-lift:nose-sniff',
        'shiba-ears-tilt:beans-tilt:nose-sniff',
        'shiba-ears-perk:beans-high:nose-wag',
        'shiba-ears-droop:beans-sad:nose-gloss',
        'shiba-ears-pin:beans-angry:nose-gloss'
      ],
      slime: [
        'crown-seated:core-float',
        'crown-bob:core-droplets',
        'crown-bob:core-glow',
        'crown-tilt:core-spark',
        'crown-pop:core-jitter',
        'crown-slip:core-float',
        'crown-low:core-sink'
      ]
    } as const

    for (const style of PIXEL_PET_STYLES) {
      const manifest = getPixelPetManifest(style)
      const png = pngs[style]
      const basePlan = resolvePixelPetFramePlan({
        style,
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })

      for (const frame of PIXEL_BODY_FRAME_KEYS) {
        const cell = manifest.frameIndexByKey[frame]
        const baseMask = new Uint8Array(PIXEL_PET_GRID_SIZE * PIXEL_PET_GRID_SIZE)
        for (let y = 0; y < PIXEL_PET_GRID_SIZE; y += 1) {
          for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
            if (png.rgba[(y * png.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4 + 3] > 0) {
              baseMask[y * PIXEL_PET_GRID_SIZE + x] = 1
            }
          }
        }

        for (const anatomyState of anatomyPosesByStyle[style]) {
          const combinedMask = new Uint8Array(baseMask)
          const testPlan: PixelPetFramePlan = {
            ...basePlan,
            bodyFrame: frame,
            bodyOffsetX: 0,
            bodyOffsetY: 0,
            anatomyState
          }
          const anchors = resolveFaceAnchors(manifest, frame)
          drawSpeciesAnatomyLayer(
            (x, y, w, h) => {
              for (let yy = Math.floor(y); yy < Math.ceil(y + h); yy += 1) {
                for (let xx = Math.floor(x); xx < Math.ceil(x + w); xx += 1) {
                  if (xx >= 0 && xx < PIXEL_PET_GRID_SIZE && yy >= 0 && yy < PIXEL_PET_GRID_SIZE) {
                    combinedMask[yy * PIXEL_PET_GRID_SIZE + xx] = 1
                  }
                }
              }
            },
            manifest,
            testPlan,
            anchors
          )

          for (const vfxBobY of [-1, 0]) {
            const bobPlan: PixelPetFramePlan = { ...testPlan, vfxBobY }
            for (const slot of ['primary', 'secondary'] as const) {
              const pos = resolveAdaptiveVfxPosition(manifest, bobPlan, slot)
              for (const vfxKey of PIXEL_VFX_CELL_KEYS) {
                const vfxIdx = PIXEL_VFX_INDEX_BY_KEY[vfxKey]
                let overlapPx = 0
                for (let vy = 0; vy < PIXEL_VFX_CELL_SIZE; vy += 1) {
                  const gy = pos.y + vy
                  if (gy < 0 || gy >= PIXEL_PET_GRID_SIZE) continue
                  for (let vx = 0; vx < PIXEL_VFX_CELL_SIZE; vx += 1) {
                    const gx = pos.x + vx
                    if (gx < 0 || gx >= PIXEL_PET_GRID_SIZE) continue
                    const vfxAlpha =
                      vfxPng.rgba[(vy * vfxPng.width + (vfxIdx * PIXEL_VFX_CELL_SIZE + vx)) * 4 + 3]
                    if (vfxAlpha > 0 && combinedMask[gy * PIXEL_PET_GRID_SIZE + gx] === 1) {
                      overlapPx += 1
                    }
                  }
                }
                expect(
                  overlapPx,
                  `${style}:${frame} (${anatomyState}) bob=${vfxBobY} ${slot} ${vfxKey} at (${pos.x},${pos.y}) overlapped body/ears`
                ).toBe(0)
              }
            }
          }
        }
      }

      // Also verify all 60 live animated (style x emotion x activity) plans with real bodyOffsetX/Y & scale transforms!
      for (const emotion of LIVE2D_EMOTIONS) {
        for (const activity of LIVE2D_ACTIVITIES) {
          for (const elapsedMs of [0, 100, 200, 400]) {
            const livePlan = resolvePixelPetFramePlan({
              style,
              emotion,
              activity,
              elapsedMs,
              lipSyncRemainingMs: activity === 'talking' ? 240 : 0
            })
            if (!livePlan.primaryVfx && !livePlan.secondaryVfx) continue
            const clamped = clampPixelPetTransform(
              manifest,
              livePlan,
              livePlan.bodyScaleX ?? 1,
              livePlan.bodyScaleY ?? 1
            )
            const ox = Math.round(clamped.offsetX)
            const oy = Math.round(clamped.offsetY)
            const cell = manifest.frameIndexByKey[livePlan.bodyFrame]
            const shiftedMask = new Uint8Array(PIXEL_PET_GRID_SIZE * PIXEL_PET_GRID_SIZE)
            const markPixel = (x: number, y: number): void => {
              const tx = Math.round(32 + (x + ox - 32) * clamped.scaleX)
              const ty = Math.round(60 + (y + oy - 60) * clamped.scaleY)
              if (tx >= 0 && tx < PIXEL_PET_GRID_SIZE && ty >= 0 && ty < PIXEL_PET_GRID_SIZE) {
                shiftedMask[ty * PIXEL_PET_GRID_SIZE + tx] = 1
              }
            }
            for (let y = 0; y < PIXEL_PET_GRID_SIZE; y += 1) {
              for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
                if (png.rgba[(y * png.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4 + 3] > 0) {
                  markPixel(x, y)
                }
              }
            }
            drawSpeciesAnatomyLayer(
              (x, y, w, h) => {
                for (let yy = Math.floor(y); yy < Math.ceil(y + h); yy += 1) {
                  for (let xx = Math.floor(x); xx < Math.ceil(x + w); xx += 1) {
                    markPixel(xx, yy)
                  }
                }
              },
              manifest,
              livePlan,
              resolveFaceAnchors(manifest, livePlan.bodyFrame)
            )

            const slots: Array<
              readonly ['primary' | 'secondary', (typeof PIXEL_VFX_CELL_KEYS)[number]]
            > = []
            if (livePlan.primaryVfx) slots.push(['primary', livePlan.primaryVfx])
            if (livePlan.secondaryVfx) slots.push(['secondary', livePlan.secondaryVfx])
            for (const [slot, vfxKey] of slots) {
              const pos = resolveAdaptiveVfxPosition(manifest, livePlan, slot, {
                offsetX: clamped.offsetX,
                offsetY: clamped.offsetY,
                scaleX: clamped.scaleX,
                scaleY: clamped.scaleY
              })
              const vfxIdx = PIXEL_VFX_INDEX_BY_KEY[vfxKey]
              let overlapPx = 0
              for (let vy = 0; vy < PIXEL_VFX_CELL_SIZE; vy += 1) {
                const gy = pos.y + vy
                if (gy < 0 || gy >= PIXEL_PET_GRID_SIZE) continue
                for (let vx = 0; vx < PIXEL_VFX_CELL_SIZE; vx += 1) {
                  const gx = pos.x + vx
                  if (gx < 0 || gx >= PIXEL_PET_GRID_SIZE) continue
                  const vfxAlpha =
                    vfxPng.rgba[(vy * vfxPng.width + (vfxIdx * PIXEL_VFX_CELL_SIZE + vx)) * 4 + 3]
                  if (vfxAlpha > 0 && shiftedMask[gy * PIXEL_PET_GRID_SIZE + gx] === 1) {
                    overlapPx += 1
                  }
                }
              }
              expect(
                overlapPx,
                `live ${style}:${emotion}:${activity}@${elapsedMs}ms ${slot} ${vfxKey} at (${pos.x},${pos.y}) overlapped shifted pet`
              ).toBe(0)
            }
          }
        }
      }
    }
  })

  it('METRIC-P6 & METRIC-P7: enforces angry slime contrast >= 3:1, clean special_1 core separation, dog action_0 eyes/tongue clearance, slime sleep mouth clearance, action_1 crown fit, and clean slime thumbnail', () => {
    // 1. Angry slime cheek, mouth, mouthOpen, and eye contrast >= 3.0:1 against coral-red body #FF737C
    const slimeManifest = getPixelPetManifest('slime')
    const angrySlimePalette = resolveEffectivePalette(slimeManifest, 'angry', 'angry')
    const angryBodyHex = '#FF737C'
    expect(wcagContrastRatio(angrySlimePalette.cheek, angryBodyHex)).toBeGreaterThanOrEqual(3.0)
    expect(wcagContrastRatio(angrySlimePalette.mouthOpen, angryBodyHex)).toBeGreaterThanOrEqual(3.0)
    expect(wcagContrastRatio(angrySlimePalette.eye, angryBodyHex)).toBeGreaterThanOrEqual(3.0)
    expect(wcagContrastRatio(angrySlimePalette.mouth, angryBodyHex)).toBeGreaterThanOrEqual(3.0)

    const angryTalkRects: RecordedRect[] = []
    drawMouth(
      (x, y, w, h, color) => angryTalkRects.push({ x, y, w, h, color }),
      'talk-angry-open',
      31,
      48,
      angrySlimePalette.mouth,
      angrySlimePalette.mouthOpen,
      false,
      'slime'
    )
    expect(angryTalkRects.some((r) => r.color === angrySlimePalette.mouthOpen)).toBe(true)
    expect(angryTalkRects.some((r) => r.color === '#E04652')).toBe(false)

    // 2. Pure crystal water slime: zero yellow star pixels (#FFE066 / #E39A28) across ALL 13 frames & zero core-to-eye collision
    const slimePng = pngs.slime
    let starResiduePx = 0
    for (let y = 0; y < slimePng.height; y += 1) {
      for (let x = 0; x < slimePng.width; x += 1) {
        const idx = (y * slimePng.width + x) * 4
        const r = slimePng.rgba[idx]
        const g = slimePng.rgba[idx + 1]
        const b = slimePng.rgba[idx + 2]
        if (
          slimePng.rgba[idx + 3] > 0 &&
          ((r === 0xff && g === 0xe0 && b === 0x66) || (r === 0xe3 && g === 0x9a && b === 0x28))
        ) {
          starResiduePx += 1
        }
      }
    }
    expect(starResiduePx).toBe(0)

    const special1Anchors = resolveFaceAnchors(slimeManifest, 'special_1')
    const eyeMask = new Set<string>()
    drawEyePair(
      (x, y, w, h) => {
        for (let yy = y; yy < y + h; yy += 1) {
          for (let xx = x; xx < x + w; xx += 1) eyeMask.add(`${xx},${yy}`)
        }
      },
      'slime',
      'normal',
      special1Anchors.lx,
      special1Anchors.rx,
      special1Anchors.ey,
      slimeManifest.palette.eye
    )
    for (const corePose of [
      'crown-bob:core-droplets',
      'crown-bob:core-spark',
      'crown-bob:core-glow',
      'crown-bob:core-split-a',
      'crown-bob:core-split-b'
    ]) {
      const basePlan = resolvePixelPetFramePlan({
        style: 'slime',
        emotion: 'happy',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      const coreHits: string[] = []
      drawSpeciesAnatomyLayer(
        (x, y, w, h) => {
          for (let yy = y; yy < y + h; yy += 1) {
            for (let xx = x; xx < x + w; xx += 1) {
              if (eyeMask.has(`${xx},${yy}`)) coreHits.push(`${xx},${yy}`)
            }
          }
        },
        slimeManifest,
        { ...basePlan, bodyFrame: 'special_1', anatomyState: corePose },
        special1Anchors
      )
      expect(coreHits, `slime special_1 ${corePose} must not collide with eyes`).toEqual([])
    }

    // 2b. Slime special_1 symmetric smooth convex lower curve (no boxy side wall or double-row pinch),
    //     unbroken top rim (no center WW split on y=32), and slime-grin mouth + clearance row on bright gel #57D0FF
    const slimeSp1Cell = slimeManifest.frameIndexByKey.special_1
    const sp1RowWidths: Array<{ by: number; widthBlocks: number }> = []
    for (let by = 0; by < PIXEL_PET_GRID_SIZE / 2; by += 1) {
      const y = by * 2
      let minX = PIXEL_PET_GRID_SIZE
      let maxX = -1
      for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
        const alpha =
          slimePng.rgba[(y * slimePng.width + (slimeSp1Cell * PIXEL_PET_GRID_SIZE + x)) * 4 + 3]
        if (alpha > 0) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
        }
      }
      if (maxX >= 0) {
        expect(minX + maxX, `slime:special_1 row y=${y} must be horizontally symmetric`).toBe(
          PIXEL_PET_GRID_SIZE - 1
        )
        sp1RowWidths.push({ by, widthBlocks: (maxX - minX + 1) / 2 })
      }
    }
    const sp1PeakW = Math.max(...sp1RowWidths.map((row) => row.widthBlocks))
    const sp1LastPeakIdx = sp1RowWidths.reduce(
      (acc, row, idx) => (row.widthBlocks === sp1PeakW ? idx : acc),
      -1
    )
    expect(sp1LastPeakIdx).toBeGreaterThan(0)
    expect(sp1LastPeakIdx).toBeLessThan(sp1RowWidths.length - 1)
    for (let i = sp1LastPeakIdx + 1; i < sp1RowWidths.length; i += 1) {
      expect(
        sp1RowWidths[i].widthBlocks,
        `slime:special_1 lower curve at by=${sp1RowWidths[i].by} must round inward smoothly by 1 block/side`
      ).toBe(sp1RowWidths[i - 1].widthBlocks - 2)
    }
    // Zero glaring pure-white pixels on top inner rim y=32 (preserves unbroken top-left crescent)
    for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
      const idx = (32 * slimePng.width + (slimeSp1Cell * PIXEL_PET_GRID_SIZE + x)) * 4
      const isPureWhite =
        slimePng.rgba[idx + 3] > 0 &&
        slimePng.rgba[idx] === 0xff &&
        slimePng.rgba[idx + 1] === 0xff &&
        slimePng.rgba[idx + 2] === 0xff
      expect(
        isPureWhite,
        `slime:special_1 top rim (${x},32) must not split crescent highlight`
      ).toBe(false)
    }
    const sp1GrinRects: RecordedRect[] = []
    drawMouth(
      (x, y, w, h, color) => sp1GrinRects.push({ x, y, w, h, color }),
      'slime-grin',
      special1Anchors.mx,
      special1Anchors.my,
      slimeManifest.palette.mouth,
      slimeManifest.palette.mouthOpen,
      false,
      'slime'
    )
    const sp1MaxMouthY = Math.max(...sp1GrinRects.map((r) => r.y + r.h - 1))
    for (let y = special1Anchors.my; y <= sp1MaxMouthY + 1; y += 1) {
      for (let x = special1Anchors.mx - 3; x <= special1Anchors.mx + 4; x += 1) {
        const idx = (y * slimePng.width + (slimeSp1Cell * PIXEL_PET_GRID_SIZE + x)) * 4
        expect(
          [slimePng.rgba[idx], slimePng.rgba[idx + 1], slimePng.rgba[idx + 2]],
          `slime:special_1 mouth/clearance pixel (${x},${y}) must sit cleanly on bright gel #57D0FF`
        ).toEqual([0x57, 0xd0, 0xff])
      }
    }

    // 3. Dog action_0 (Play-Bow): both 4x4 eyes land 100% on cream cheek #FFF7EA, pantExtended tongue + row below have 0px bandana contact, and 0 #F7A89E residue across entire sheet
    const dogManifest = getPixelPetManifest('dog')
    const dogPng = pngs.dog
    let dogPinkResiduePx = 0
    for (let y = 0; y < dogPng.height; y += 1) {
      for (let x = 0; x < dogPng.width; x += 1) {
        const idx = (y * dogPng.width + x) * 4
        if (
          dogPng.rgba[idx + 3] > 0 &&
          dogPng.rgba[idx] === 0xf7 &&
          dogPng.rgba[idx + 1] === 0xa8 &&
          dogPng.rgba[idx + 2] === 0x9e
        ) {
          dogPinkResiduePx += 1
        }
      }
    }
    expect(dogPinkResiduePx).toBe(0)

    const dogAction0Cell = dogManifest.frameIndexByKey.action_0
    const dogA0Anchors = resolveFaceAnchors(dogManifest, 'action_0')
    for (const ex of [dogA0Anchors.lx, dogA0Anchors.rx]) {
      for (let y = dogA0Anchors.ey; y < dogA0Anchors.ey + 4; y += 1) {
        for (let x = ex; x < ex + 4; x += 1) {
          const idx = (y * dogPng.width + (dogAction0Cell * PIXEL_PET_GRID_SIZE + x)) * 4
          expect(
            [dogPng.rgba[idx], dogPng.rgba[idx + 1], dogPng.rgba[idx + 2]],
            `dog action_0 eye pixel (${x},${y}) must sit cleanly on cream cheek #FFF7EA`
          ).toEqual([0xff, 0xf7, 0xea])
        }
      }
    }
    const dogPantRects: RecordedRect[] = []
    drawMouth(
      (x, y, w, h, color) => dogPantRects.push({ x, y, w, h, color }),
      'dog-pant',
      dogA0Anchors.mx,
      dogA0Anchors.my,
      dogManifest.palette.mouth,
      dogManifest.palette.mouthOpen,
      true,
      'dog'
    )
    for (const rect of dogPantRects) {
      for (let y = rect.y; y < rect.y + rect.h; y += 1) {
        for (let x = rect.x; x < rect.x + rect.w; x += 1) {
          const idx = (y * dogPng.width + (dogAction0Cell * PIXEL_PET_GRID_SIZE + x)) * 4
          // Every tongue/mouth pixel + 1px row directly below must remain strictly on cream chin (not green/outline bandana!)
          expect([dogPng.rgba[idx], dogPng.rgba[idx + 1], dogPng.rgba[idx + 2]]).toEqual([
            0xff, 0xf7, 0xea
          ])
        }
      }
    }
    const maxTongueY = Math.max(...dogPantRects.map((r) => r.y + r.h - 1))
    // Row directly beneath extended tongue tip is still clean cream chin (0px bandana touching!)
    const beneathIdx =
      ((maxTongueY + 1) * dogPng.width + (dogAction0Cell * PIXEL_PET_GRID_SIZE + dogA0Anchors.mx)) *
      4
    expect([
      dogPng.rgba[beneathIdx],
      dogPng.rgba[beneathIdx + 1],
      dogPng.rgba[beneathIdx + 2]
    ]).toEqual([0xff, 0xf7, 0xea])

    // 4. Slime sleep mouth stays strictly inside bright gel well above bottom deep shadow band (#1E6BC9)
    const slimeSleepCell = slimeManifest.frameIndexByKey.sleep
    const slimeSleepAnchors = resolveFaceAnchors(slimeManifest, 'sleep')
    const sleepMouthRects: RecordedRect[] = []
    drawMouth(
      (x, y, w, h, color) => sleepMouthRects.push({ x, y, w, h, color }),
      'slime-o-jelly',
      slimeSleepAnchors.mx,
      slimeSleepAnchors.my,
      slimeManifest.palette.mouth,
      slimeManifest.palette.mouthOpen,
      false,
      'slime'
    )
    const maxSleepMouthY = Math.max(...sleepMouthRects.map((r) => r.y + r.h - 1))
    expect(maxSleepMouthY).toBeLessThanOrEqual(56)
    for (const rect of sleepMouthRects) {
      for (let y = rect.y; y < rect.y + rect.h; y += 1) {
        for (let x = rect.x; x < rect.x + rect.w; x += 1) {
          const idx = (y * slimePng.width + (slimeSleepCell * PIXEL_PET_GRID_SIZE + x)) * 4
          // Must NOT be dark shadow #1E6BC9 (30, 107, 201) or outline #163973 (22, 57, 115)
          expect(slimePng.rgba[idx] > 40).toBe(true)
        }
      }
    }

    // 5. Slime action_1 crown fits snugly on teardrop apex without right-side overhang
    const slimeA1Cell = slimeManifest.frameIndexByKey.action_1
    let domeSeatMinX = 64
    let domeSeatMaxX = -1
    for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
      // Check gel shoulder at y=25..26 where crown base sits
      if (
        slimePng.rgba[(25 * slimePng.width + (slimeA1Cell * PIXEL_PET_GRID_SIZE + x)) * 4 + 3] >
          0 ||
        slimePng.rgba[(26 * slimePng.width + (slimeA1Cell * PIXEL_PET_GRID_SIZE + x)) * 4 + 3] > 0
      ) {
        if (x < domeSeatMinX) domeSeatMinX = x
        if (x > domeSeatMaxX) domeSeatMaxX = x
      }
    }
    const crownRects: RecordedRect[] = []
    const a1BasePlan = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    drawSpeciesAnatomyLayer(
      (x, y, w, h, color) => crownRects.push({ x, y, w, h, color }),
      slimeManifest,
      { ...a1BasePlan, bodyFrame: 'action_1', anatomyState: 'crown-slip:core-float' },
      resolveFaceAnchors(slimeManifest, 'action_1')
    )
    const crownOnlyRects = crownRects.filter((r) => r.y <= 26)
    const crownMinX = Math.min(...crownOnlyRects.map((r) => r.x))
    const crownMaxX = Math.max(...crownOnlyRects.map((r) => r.x + r.w - 1))
    expect(crownMinX).toBeGreaterThanOrEqual(domeSeatMinX)
    expect(crownMaxX).toBeLessThanOrEqual(domeSeatMaxX)

    // 6. METRIC-P7: Slime portrait thumbnail has zero (47, 22) decorative bubble noise and exact 1:1 scale
    const slimePortrait = resolvePixelPetThumbnailPose('slime', { signaturePose: 'portrait' })
    expect(slimePortrait.particles).toEqual([])
    expect(slimePortrait.scaleX).toBe(1)
    expect(slimePortrait.scaleY).toBe(1)

    // 7. METRIC-A1 vertical anatomy seating: all 26 cat/dog frames match rawTop === 16 + resolveFaceYShift
    //    and all 13 slime frames match rawTop === resolveSlimeCrownY(crownY, frame) + 10 (zero sunken crowns/ears!)
    for (const style of PIXEL_PET_STYLES) {
      const manifest = getPixelPetManifest(style)
      const png = pngs[style]
      for (const frame of PIXEL_BODY_FRAME_KEYS) {
        const cell = manifest.frameIndexByKey[frame]
        let rawTop = PIXEL_PET_GRID_SIZE
        for (let y = 0; y < PIXEL_PET_GRID_SIZE && rawTop === PIXEL_PET_GRID_SIZE; y += 1) {
          for (let x = 0; x < PIXEL_PET_GRID_SIZE; x += 1) {
            if (png.rgba[(y * png.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4 + 3] > 0) {
              rawTop = y
              break
            }
          }
        }
        const expectedTop =
          style === 'slime'
            ? resolveSlimeCrownY(manifest.faceAnchor.crownY ?? 20, frame) + 10
            : 16 + resolveFaceYShift(style, frame)
        expect(
          rawTop,
          `${style}:${frame} raw PNG top (${rawTop}) must seat flush with runtime ear/crown anchor (${expectedTop})`
        ).toBe(expectedTop)
      }
    }
  })

  it('Phase 3 OPT-SH-E6: keeps petGravityPhysics body collision insets mathematically locked to manifest normal_0 silhouettes and pet layout across all 6 scales', async () => {
    const { resolvePetBodyCollisionInsets } = await import('@shared/petGravityPhysics')
    const { computePixelPetLayout } = await import('./pixelPetHitMask')
    const { LIVE2D_PET_SCALE_OPTIONS } = await import('@shared/live2dModelContract')

    for (const option of LIVE2D_PET_SCALE_OPTIONS) {
      const width = Math.round(360 * option.value)
      const height = Math.round(520 * option.value)
      const layout = computePixelPetLayout(width, height, 'pet')

      for (const style of PIXEL_PET_STYLES) {
        const sil = getPixelPetManifest(style).silhouetteByFrame.normal_0
        const insets = resolvePetBodyCollisionInsets({ width, height }, style, {
          platform: 'win32'
        })
        expect(insets.left).toBe(layout.spriteLeftCss + sil.left * layout.zoom)
        expect(insets.right).toBe(width - (layout.spriteLeftCss + (sil.right + 1) * layout.zoom))
        expect(insets.top).toBe(layout.spriteTopCss + sil.top * layout.zoom)
        expect(insets.bottom).toBe(height - (layout.spriteTopCss + (sil.bottom + 1) * layout.zoom))
      }
    }
  })

  it('Route A Phase A2 (METRIC-A2): verifies 2x2 procedural anatomy unification, cat side-glance cheek bounds, dog paddle sync, and all 4 runtime bug fixes', () => {
    // --- Bug 1: Low-zoom (scale <= 2) breathing stays alive via integer 1px pulse with zero fractional pixel crawl ---
    const catManifest = getPixelPetManifest('cat')
    const dogManifest = getPixelPetManifest('dog')
    const slimeManifest = getPixelPetManifest('slime')

    const restBreath = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: 0, scaleX: 0.997, scaleY: 1.005 },
      2
    )
    expect(restBreath).toEqual({
      offsetX: 0,
      offsetY: 0,
      scaleX: 1,
      scaleY: 1,
      antiCrawlSnapped: true
    })

    const inhaleBreath = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: 0, scaleX: 0.99, scaleY: 1.018 },
      2
    )
    expect(inhaleBreath).toEqual({
      offsetX: 0,
      offsetY: -1,
      scaleX: 1,
      scaleY: 1,
      antiCrawlSnapped: true
    })

    const napExhaleBreath = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: 0, scaleX: 1.036, scaleY: 0.964 },
      2
    )
    expect(napExhaleBreath).toEqual({
      offsetX: 0,
      offsetY: 1,
      scaleX: 1,
      scaleY: 1,
      antiCrawlSnapped: true
    })

    // Clamping safety: disappointed frame (bottom=63 -> maxOffsetY=0) never overflows y=64 on exhale pulse
    const catDisappointedPlan = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'disappointed',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const disBounds = resolveUnitOffsetBounds(catManifest, catDisappointedPlan)
    expect(disBounds.maxOffsetY).toBe(0)
    const boundedExhale = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: 0, scaleX: 1.03, scaleY: 0.97 },
      2,
      disBounds
    )
    expect(boundedExhale.offsetY).toBe(0)
    expect(boundedExhale.scaleX).toBe(1)
    expect(boundedExhale.scaleY).toBe(1)

    // End-to-end scale=2 breathing check on cat base_aloof & cat_loaf_nap produces perceptible integer 1px shift
    const catCalmPlan = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const catFsm = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    const seenBaseOffsets = new Set<number>()
    for (let i = 0; i < 24; i += 1) {
      const ov = catFsm.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
      const plan = applyIdleOverlayToPlan(catCalmPlan, ov)
      const clamped = clampPixelPetTransform(catManifest, plan, ov.scaleX, ov.scaleY)
      const q = resolveQuantizedRenderTransform(
        clamped,
        2,
        resolveUnitOffsetBounds(catManifest, plan)
      )
      expect(q.scaleX).toBe(1)
      expect(q.scaleY).toBe(1)
      expect(Number.isInteger(q.offsetY)).toBe(true)
      seenBaseOffsets.add(q.offsetY)
    }
    expect(seenBaseOffsets.has(0)).toBe(true)
    expect(seenBaseOffsets.has(-1)).toBe(true)

    // Sleep loaf-nap breathing at scale=2 (scaleY in [0.964..1.0]) oscillates between 0 and +1 cleanly inside [0..64]
    catFsm.triggerBehavior('cat_loaf_nap')
    const seenNapOffsets = new Set<number>()
    for (let i = 0; i < 32; i += 1) {
      const ov = catFsm.tick({ dtMs: 150, emotion: 'calm', activity: 'idle', hour: 14 })
      const plan = applyIdleOverlayToPlan(catCalmPlan, ov)
      const clamped = clampPixelPetTransform(catManifest, plan, ov.scaleX, ov.scaleY)
      const q = resolveQuantizedRenderTransform(
        clamped,
        2,
        resolveUnitOffsetBounds(catManifest, plan)
      )
      expect(q.scaleX).toBe(1)
      expect(q.scaleY).toBe(1)
      expect(Number.isInteger(q.offsetY)).toBe(true)
      seenNapOffsets.add(q.offsetY)
    }
    expect(seenNapOffsets.has(0)).toBe(true)
    expect(seenNapOffsets.has(1)).toBe(true)

    // Horizontal unit-bound clamp safety when snapping fractional offsetX to unit scale
    const boundedX = resolveQuantizedRenderTransform(
      { offsetX: -0.7, offsetY: 0, scaleX: 0.98, scaleY: 1.018 },
      2,
      { minOffsetX: 0, maxOffsetX: 2, minOffsetY: 0, maxOffsetY: 2 }
    )
    expect(boundedX.offsetX).toBe(0)
    expect(boundedX.offsetY).toBe(0)

    // Explicit non-zero vertical offset (e.g. dog_happy_panting -1 or slime talking -1) never double-stacks or cancels
    const explicitBounce = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: -1, scaleX: 0.97, scaleY: 1.03 },
      2
    )
    expect(explicitBounce.offsetY).toBe(-1)
    expect(explicitBounce.scaleX).toBe(1)
    expect(explicitBounce.scaleY).toBe(1)
    const slimeTalkOpen = resolveQuantizedRenderTransform(
      { offsetX: 0, offsetY: -1, scaleX: 1.04, scaleY: 0.96 },
      2
    )
    expect(slimeTalkOpen.offsetY).toBe(-1)
    expect(slimeTalkOpen.scaleX).toBe(1)
    expect(slimeTalkOpen.scaleY).toBe(1)

    // Full-cycle low-zoom (scale=2) continuity: slime base_jiggle & dog_dream_run stay snapped cleanly to (1,1) with 0 fractional-scale flips
    const slimeJiggleFsm = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    const slimeCalmBase = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const seenJiggleOffsets = new Set<number>()
    for (let i = 0; i < 40; i += 1) {
      const ov = slimeJiggleFsm.tick({ dtMs: 50, emotion: 'calm', activity: 'idle', hour: 14 })
      const plan = applyIdleOverlayToPlan(slimeCalmBase, ov)
      const clamped = clampPixelPetTransform(slimeManifest, plan, ov.scaleX, ov.scaleY)
      const q = resolveQuantizedRenderTransform(
        clamped,
        2,
        resolveUnitOffsetBounds(slimeManifest, plan)
      )
      expect(q.scaleX).toBe(1)
      expect(q.scaleY).toBe(1)
      seenJiggleOffsets.add(q.offsetY)
    }
    expect(seenJiggleOffsets.has(-1)).toBe(true)
    expect(seenJiggleOffsets.has(0)).toBe(true)
    expect(seenJiggleOffsets.has(1)).toBe(true)

    // Slime sideCling at scale=2 has zero eye direction reversals across full jiggle cycle
    slimeJiggleFsm.setDesktopPerchSurface('window-side-left')
    let prevClingRawSy: number | null = null
    let prevClingEyeY: number | null = null
    for (let i = 0; i < 40; i += 1) {
      const ov = slimeJiggleFsm.tick({ dtMs: 50, emotion: 'calm', activity: 'idle', hour: 14 })
      const plan = applyIdleOverlayToPlan(slimeCalmBase, ov)
      const clamped = clampPixelPetTransform(slimeManifest, plan, ov.scaleX, ov.scaleY)
      const q = resolveQuantizedRenderTransform(
        clamped,
        2,
        resolveUnitOffsetBounds(slimeManifest, plan)
      )
      const eyeY = 60 + (34 + q.offsetY - 60) * q.scaleY
      if (prevClingRawSy !== null && prevClingEyeY !== null) {
        const dRawSy = ov.scaleY - prevClingRawSy
        const dEyeY = eyeY - prevClingEyeY
        expect(dRawSy > 0.001 && dEyeY > 0.25).toBe(false)
        expect(dRawSy < -0.001 && dEyeY < -0.25).toBe(false)
      }
      prevClingRawSy = ov.scaleY
      prevClingEyeY = eyeY
    }

    const dogDreamFsm = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    dogDreamFsm.triggerBehavior('dog_dream_run')
    const dogCalmBase = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const seenDreamOffsets = new Set<number>()
    for (let i = 0; i < 40; i += 1) {
      const ov = dogDreamFsm.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
      const plan = applyIdleOverlayToPlan(dogCalmBase, ov)
      const clamped = clampPixelPetTransform(dogManifest, plan, ov.scaleX, ov.scaleY)
      const q = resolveQuantizedRenderTransform(
        clamped,
        2,
        resolveUnitOffsetBounds(dogManifest, plan)
      )
      expect(q.scaleX).toBe(1)
      expect(q.scaleY).toBe(1)
      seenDreamOffsets.add(q.offsetY)
    }
    expect(seenDreamOffsets.has(0)).toBe(true)
    expect(seenDreamOffsets.has(1)).toBe(true)

    // --- Bug 2: Slime angry coral contrast palette & blush glint bind strictly to bodyFrame === 'angry' ---
    const blueFrames: ReadonlyArray<(typeof PIXEL_BODY_FRAME_KEYS)[number]> = [
      'normal_0',
      'normal_1',
      'happy_0',
      'happy_1',
      'action_0',
      'action_1',
      'sleep'
    ]
    for (const frame of blueFrames) {
      const pal = resolveEffectivePalette(slimeManifest, 'angry', frame)
      expect(pal).toEqual(slimeManifest.palette)
      expect(pal.eye).toBe('#142952')
      expect(pal.cheek).toBe('#FF86BA')
    }
    expect(resolveEffectivePalette(slimeManifest, 'sad', 'sleep')).toEqual(slimeManifest.palette)
    expect(resolveEffectivePalette(slimeManifest, 'sad', 'sad').outline).toBe('#182E5E')

    const trueAngryPal = resolveEffectivePalette(slimeManifest, 'angry', 'angry')
    expect(trueAngryPal.cheek).toBe('#7A0E2B')
    expect(trueAngryPal.mouthOpen).toBe('#591228')
    expect(wcagContrastRatio(trueAngryPal.cheek, '#FF737C')).toBeGreaterThanOrEqual(3.0)
    expect(wcagContrastRatio(trueAngryPal.mouthOpen, '#FF737C')).toBeGreaterThanOrEqual(3.0)

    // Cheek wet blush glint also stays cool pink (#FFD0E6) on angry emotion + blue bodyFrame
    const slimeAngryBase = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'angry',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const blueCheekRects: RecordedRect[] = []
    drawSpeciesCheeks(
      (x, y, w, h, color) => blueCheekRects.push({ x, y, w, h, color }),
      slimeManifest,
      { ...slimeAngryBase, bodyFrame: 'normal_0', showCheeks: true },
      resolveFaceAnchors(slimeManifest, 'normal_0'),
      resolveEffectivePalette(slimeManifest, 'angry', 'normal_0')
    )
    expect(blueCheekRects.some((r) => r.color === '#FFD0E6')).toBe(true)
    expect(blueCheekRects.some((r) => r.color === '#FFB8C9')).toBe(false)

    const redCheekRects: RecordedRect[] = []
    drawSpeciesCheeks(
      (x, y, w, h, color) => redCheekRects.push({ x, y, w, h, color }),
      slimeManifest,
      { ...slimeAngryBase, bodyFrame: 'angry', showCheeks: true },
      resolveFaceAnchors(slimeManifest, 'angry'),
      resolveEffectivePalette(slimeManifest, 'angry', 'angry')
    )
    expect(redCheekRects.some((r) => r.color === '#FFB8C9')).toBe(true)

    // --- Bug 3: Dog dog_happy_panting uses lively 140ms beat + (-1/0) bounce & differs from headpat_lean_in ---
    const dogFsm = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    dogFsm.triggerBehavior('dog_happy_panting')
    const beat0 = dogFsm.tick({ dtMs: 70, emotion: 'calm', activity: 'idle', hour: 14 })
    const beat1 = dogFsm.tick({ dtMs: 140, emotion: 'calm', activity: 'idle', hour: 14 }) // elapsed=210 (floor(210/140)=1)
    const beat2 = dogFsm.tick({ dtMs: 140, emotion: 'calm', activity: 'idle', hour: 14 }) // elapsed=350 (floor(350/140)=2)
    expect(beat0.extraOffsetY).toBe(-1)
    expect(beat1.extraOffsetY).toBe(0)
    expect(beat2.extraOffsetY).toBe(-1)

    const dogBasePlan = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const pantPlan = applyIdleOverlayToPlan(dogBasePlan, beat0)
    dogFsm.reset()
    dogFsm.handleInteraction({ type: 'headpat', hitZone: 'crown_ear' })
    const patOv = dogFsm.tick({ dtMs: 70, emotion: 'calm', activity: 'idle', hour: 14 })
    const patPlan = applyIdleOverlayToPlan(dogBasePlan, patOv)
    expect(pantPlan.visualSignature).not.toBe(patPlan.visualSignature)
    expect(patOv.extraOffsetY).toBe(1)
    expect(patPlan.anatomyState).toContain('headpat-bliss')
    expect(pantPlan.anatomyState).not.toContain('headpat-bliss')

    // --- Bug 4: Slime sideCling renders luminous pure-water core-glow (0 yellow) & preserves angry/sad/disappointed cores ---
    const slimeFsm = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    for (const surface of ['window-side-left', 'window-side-right'] as const) {
      slimeFsm.setDesktopPerchSurface(surface)
      const clingCalm = slimeFsm.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
      const clingHappy = slimeFsm.tick({ dtMs: 100, emotion: 'happy', activity: 'idle', hour: 14 })
      const clingAngry = slimeFsm.tick({ dtMs: 100, emotion: 'angry', activity: 'idle', hour: 14 })
      const clingSad = slimeFsm.tick({ dtMs: 100, emotion: 'sad', activity: 'idle', hour: 14 })
      const clingDis = slimeFsm.tick({
        dtMs: 100,
        emotion: 'disappointed',
        activity: 'idle',
        hour: 14
      })
      expect(clingCalm.anatomyStateOverride).toBe('crown-bob:core-glow')
      expect(clingHappy.anatomyStateOverride).toBe('crown-bob:core-glow')
      expect(clingAngry.anatomyStateOverride).toBe('crown-bob:core-pulse')
      expect(clingSad.anatomyStateOverride).toBe('crown-low:core-sink')
      expect(clingDis.anatomyStateOverride).toBe('crown-tilt:core-sink')
    }

    const collectSlimeCoreRects = (
      anatomyState: string,
      frame: (typeof PIXEL_BODY_FRAME_KEYS)[number]
    ): RecordedRect[] => {
      const rects: RecordedRect[] = []
      const base = resolvePixelPetFramePlan({
        style: 'slime',
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      drawSpeciesAnatomyLayer(
        (x, y, w, h, color) => rects.push({ x, y, w, h, color }),
        slimeManifest,
        { ...base, bodyFrame: frame, anatomyState },
        resolveFaceAnchors(slimeManifest, frame)
      )
      // Core resides below crown (y >= 32)
      return rects.filter((r) => r.y >= 32)
    }

    const glowCoreRects = collectSlimeCoreRects('crown-bob:core-glow', 'normal_0')
    const floatCoreRects = collectSlimeCoreRects('crown-bob:core-float', 'normal_0')
    const sparkCoreRects = collectSlimeCoreRects('crown-bob:core-spark', 'special_1')
    expect(glowCoreRects.length).toBeGreaterThan(floatCoreRects.length)
    // Pure crystal water jelly: zero yellow hues in core-glow or core-spark
    const isYellowColor = (color: string): boolean => {
      const c = color.toLowerCase()
      return c.includes('255, 244, 184') || c === '#fff9d6' || c === '#ffe066' || c === '#e39a28'
    }
    expect(glowCoreRects.some((r) => isYellowColor(r.color))).toBe(false)
    expect(sparkCoreRects.some((r) => isYellowColor(r.color))).toBe(false)
    expect(sparkCoreRects.some((r) => r.color === '#FFFFFF')).toBe(true)

    // --- Cat side-glance cheek containment: eye lands 100% on #FFF9F0 cream cheek & whisker stays strictly inside outline ---
    const catPng = pngs.cat
    const catA0Cell = catManifest.frameIndexByKey.action_0
    const sideGlanceRects: RecordedRect[] = []
    drawCatSideGlanceOverlay(
      (x, y, w, h, color) => sideGlanceRects.push({ x, y, w, h, color }),
      resolveFaceAnchors(catManifest, 'action_0'),
      catManifest.palette
    )
    expect(sideGlanceRects.length).toBeGreaterThanOrEqual(5)
    for (const rect of sideGlanceRects) {
      for (let y = rect.y; y < rect.y + rect.h; y += 1) {
        for (let x = rect.x; x < rect.x + rect.w; x += 1) {
          const idx = (y * catPng.width + (catA0Cell * PIXEL_PET_GRID_SIZE + x)) * 4
          // Every pixel of side-glance eye & 2px whisker sits strictly inside opaque cream cheek (#FFF9F0)
          expect(
            catPng.rgba[idx + 3],
            `cat side-glance (${x},${y}) must stay inside silhouette`
          ).toBe(255)
          expect(
            [catPng.rgba[idx], catPng.rgba[idx + 1], catPng.rgba[idx + 2]],
            `cat side-glance (${x},${y}) must land cleanly on cream cheek #FFF9F0`
          ).toEqual([0xff, 0xf9, 0xf0])
        }
      }
    }

    // --- Dog paws-paddle-a/b & dream-paw-a/b color sync & non-interference ---
    const paddleRects: RecordedRect[] = []
    drawSpeciesAnatomyLayer(
      (x, y, w, h, color) => paddleRects.push({ x, y, w, h, color }),
      dogManifest,
      {
        ...dogBasePlan,
        bodyFrame: 'happy_1',
        anatomyState: 'shiba-ears-perk:beans-high:nose-wag:paws-paddle-a'
      },
      resolveFaceAnchors(dogManifest, 'happy_1')
    )
    const bellyPaddleRects = paddleRects.filter((r) => r.y >= 40)
    expect(bellyPaddleRects.length).toBeGreaterThan(6)
    // Leaves 08761ee wide matcha bandana (y <= 45) & hind paws (y >= 54) untouched
    expect(Math.min(...bellyPaddleRects.map((r) => r.y))).toBeGreaterThanOrEqual(46)
    expect(Math.max(...bellyPaddleRects.map((r) => r.y + r.h - 1))).toBeLessThanOrEqual(53)

    const dreamRects: RecordedRect[] = []
    drawSpeciesAnatomyLayer(
      (x, y, w, h, color) => dreamRects.push({ x, y, w, h, color }),
      dogManifest,
      {
        ...dogBasePlan,
        bodyFrame: 'sleep',
        anatomyState: 'shiba-ears-droop-twitch:beans-low:nose-gloss:dream-paw-a'
      },
      resolveFaceAnchors(dogManifest, 'sleep')
    )
    const sleepPawRects = dreamRects.filter((r) => r.y >= 50)
    expect(sleepPawRects.length).toBeGreaterThan(4)
    // Lowered dream paw outline sits at y <= 58, keeping 1px #ECDBC4 floor shadow above y=60..61 bottom outline
    expect(Math.max(...sleepPawRects.map((r) => r.y + r.h - 1))).toBeLessThanOrEqual(58)

    // --- Slime core containment: core-split-a/b on happy_0/happy_1 & sleep core under all gaze offsets stay strictly inside gel ---
    const slimePng = pngs.slime
    const assertSlimeCoreInsideGel = (
      frame: (typeof PIXEL_BODY_FRAME_KEYS)[number],
      corePose: string
    ): void => {
      const cell = slimeManifest.frameIndexByKey[frame]
      const anchors = resolveFaceAnchors(slimeManifest, frame)
      const base = resolvePixelPetFramePlan({
        style: 'slime',
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      for (const gx of [-1, 0, 1]) {
        for (const gy of [-1, 0, 1]) {
          const rects: RecordedRect[] = []
          drawSpeciesAnatomyLayer(
            (x, y, w, h, color) => rects.push({ x, y, w, h, color }),
            slimeManifest,
            { ...base, bodyFrame: frame, anatomyState: `crown-seated:${corePose}` },
            anchors,
            gx,
            gy
          )
          const coreRects = rects.filter((r) => r.y > anchors.crownY + 9)
          expect(coreRects.length).toBeGreaterThan(0)
          for (const r of coreRects) {
            for (let y = r.y; y < r.y + r.h; y += 1) {
              for (let x = r.x; x < r.x + r.w; x += 1) {
                const idx = (y * slimePng.width + (cell * PIXEL_PET_GRID_SIZE + x)) * 4
                expect(
                  slimePng.rgba[idx + 3],
                  `slime:${frame} ${corePose} (${x},${y}) inside translucent gel body`
                ).toBeGreaterThanOrEqual(128)
                const isDarkOutline =
                  slimePng.rgba[idx] === 0x16 &&
                  slimePng.rgba[idx + 1] === 0x39 &&
                  slimePng.rgba[idx + 2] === 0x73
                expect(
                  isDarkOutline,
                  `slime:${frame} ${corePose} gaze=(${gx},${gy}) (${x},${y}) must not overwrite #163973 outline`
                ).toBe(false)
              }
            }
          }
        }
      }
    }
    assertSlimeCoreInsideGel('happy_0', 'core-split-a')
    assertSlimeCoreInsideGel('happy_0', 'core-split-b')
    assertSlimeCoreInsideGel('happy_1', 'core-split-b')
    assertSlimeCoreInsideGel('sleep', 'core-float')
    assertSlimeCoreInsideGel('sleep', 'core-spark')
    assertSlimeCoreInsideGel('sleep', 'core-glow')

    // --- Slime action_1 compact crown: intact 2x2 prong outlines on both crown-slip and crown-tilt with 0 overhang ---
    for (const crownPose of ['crown-slip', 'crown-tilt'] as const) {
      const grid = new Map<string, string>()
      drawSpeciesAnatomyLayer(
        (x, y, w, h, color) => {
          for (let py = y; py < y + h; py += 1) {
            for (let px = x; px < x + w; px += 1) {
              grid.set(`${px},${py}`, color)
            }
          }
        },
        slimeManifest,
        { ...slimeCalmBase, bodyFrame: 'action_1', anatomyState: `${crownPose}:core-float` },
        resolveFaceAnchors(slimeManifest, 'action_1')
      )
      const cx = crownPose === 'crown-slip' ? 27 : 26
      const cy = resolveSlimeCrownY(slimeManifest.faceAnchor.crownY ?? 20, 'action_1') + 2
      const tilt = crownPose === 'crown-tilt' ? 1 : 0
      // Verify all 3 prong tops retain full 2px-tall #163973 outline (never clipped to 1px by Row 1 fill)
      for (const [px, py] of [
        [cx + 2, cy - tilt],
        [cx + 6, cy],
        [cx + 10, cy + tilt]
      ]) {
        expect(grid.get(`${px},${py}`)).toBe('#163973')
        expect(grid.get(`${px},${py + 1}`)).toBe('#163973')
      }
    }

    // --- resolveUnitOffsetBounds never underestimates rendered bounds on upright/seated poses across all 39 cells ---
    const defaultPosesBySpecies: Record<(typeof PIXEL_PET_STYLES)[number], string> = {
      cat: 'ears-upright:whiskers-level:pupil-slit',
      dog: 'shiba-ears-up:beans-neutral:nose-gloss',
      slime: 'crown-seated:core-float'
    }
    for (const style of PIXEL_PET_STYLES) {
      const m = getPixelPetManifest(style)
      const base = resolvePixelPetFramePlan({
        style,
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      for (const frame of PIXEL_BODY_FRAME_KEYS) {
        const plan = { ...base, bodyFrame: frame, anatomyState: defaultPosesBySpecies[style] }
        const rects: RecordedRect[] = []
        drawSpeciesAnatomyLayer(
          (x, y, w, h, color) => rects.push({ x, y, w, h, color }),
          m,
          plan,
          resolveFaceAnchors(m, frame)
        )
        const ub = resolveUnitOffsetBounds(m, plan)
        const estMinY = -ub.minOffsetY
        const actualMinY = Math.min(...rects.map((r) => r.y))
        expect(
          estMinY,
          `${style}:${frame} resolveUnitOffsetBounds must cover actual top y=${actualMinY}`
        ).toBeLessThanOrEqual(actualMinY)
      }
    }

    // Zero stale 41ab95b palette residues across all 3 species & interactive anatomy overlays
    const staleColors = new Set([
      '#35212B',
      '#593944',
      '#382016',
      '#6E3E24',
      '#FFF5E6',
      '#F3A248',
      '#AD714E',
      '#14336B'
    ])
    expect(paddleRects.some((r) => staleColors.has(r.color))).toBe(false)
    expect(dreamRects.some((r) => staleColors.has(r.color))).toBe(false)
    for (const style of PIXEL_PET_STYLES) {
      const m = getPixelPetManifest(style)
      const base = resolvePixelPetFramePlan({
        style,
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      })
      const rects: RecordedRect[] = []
      drawSpeciesAnatomyLayer(
        (x, y, w, h, color) => rects.push({ x, y, w, h, color }),
        m,
        base,
        resolveFaceAnchors(m, base.bodyFrame)
      )
      expect(rects.some((r) => staleColors.has(r.color))).toBe(false)
    }
  })
})
