import { describe, expect, it, vi } from 'vitest'

import {
  ANCHOR_FRAME_BUDGET_BYTES,
  CURRENT_FRAME_BUDGET_BYTES,
  encodeCapturedRawFrame
} from './screenFrameEncoder'

describe('screenFrameEncoder (pure-memory WebP/JPEG budget)', () => {
  it('encodes raw PNG frames purely in memory within <=350KB current and <=150KB anchor budgets with JPEG fallback', async () => {
    const rawPng = {
      pixelFormat: 'png' as const,
      bytes: new Uint8Array(64_000),
      width: 1280,
      height: 720,
      capturedAt: new Date().toISOString()
    }

    const webpAdapter = {
      encodeWithCanvas: vi.fn(
        async (
          _bytes: Uint8Array,
          _w: number,
          _h: number,
          mimeType: 'image/webp' | 'image/jpeg',
          quality: number
        ) => {
          const size = mimeType === 'image/webp' ? Math.round(180_000 * quality) : 260_000
          return new Blob([new Uint8Array(size)], { type: mimeType })
        }
      )
    }

    const currentEncoded = await encodeCapturedRawFrame(rawPng, {
      maxBytes: CURRENT_FRAME_BUDGET_BYTES,
      adapter: webpAdapter
    })
    expect(currentEncoded.mimeType).toBe('image/webp')
    expect(currentEncoded.byteLength).toBeLessThanOrEqual(CURRENT_FRAME_BUDGET_BYTES)

    const anchorEncoded = await encodeCapturedRawFrame(rawPng, {
      maxBytes: ANCHOR_FRAME_BUDGET_BYTES,
      adapter: webpAdapter
    })
    expect(anchorEncoded.mimeType).toBe('image/webp')
    expect(anchorEncoded.byteLength).toBeLessThanOrEqual(ANCHOR_FRAME_BUDGET_BYTES)

    // When WebP throws, cleanly falls back to JPEG within budget
    const jpegFallbackAdapter = {
      encodeWithCanvas: vi.fn(
        async (
          _bytes: Uint8Array,
          _w: number,
          _h: number,
          mimeType: 'image/webp' | 'image/jpeg'
        ) => {
          if (mimeType === 'image/webp') throw new Error('WEBP_UNSUPPORTED')
          return new Blob([new Uint8Array(120_000)], { type: 'image/jpeg' })
        }
      )
    }
    const jpegEncoded = await encodeCapturedRawFrame(rawPng, {
      maxBytes: CURRENT_FRAME_BUDGET_BYTES,
      adapter: jpegFallbackAdapter
    })
    expect(jpegEncoded.mimeType).toBe('image/jpeg')
    expect(jpegEncoded.byteLength).toBeLessThanOrEqual(CURRENT_FRAME_BUDGET_BYTES)
  })
})
