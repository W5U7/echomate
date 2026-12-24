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
