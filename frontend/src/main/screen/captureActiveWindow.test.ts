import { describe, expect, it, vi } from 'vitest'

import { captureActiveWindow, WINDOW_CAPTURE_JPEG_QUALITY } from './captureActiveWindow'
import { CAPTURE_WINDOW_PICKER_THUMBNAIL_SIZE, listCaptureWindows } from './listCaptureWindows'

describe('captureActiveWindow JPEG encoding and fallback', () => {
  it('prefers JPEG encoding when thumbnail.toJPEG is available', () => {
    const toJPEG = vi.fn(() => Buffer.from('fake-jpeg-bytes'))
    const toDataURL = vi.fn(() => 'data:image/png;base64,FALLBACK')

    const result = captureActiveWindow({
      source: {
        id: 'window:10:0',
        display_id: '1',
        name: 'Editor',
        thumbnail: {
          isEmpty: () => false,
          getSize: () => ({ width: 1280, height: 720 }),
          toDataURL,
          toJPEG
        }
      },
      now: () => new Date('2026-01-01T00:00:00.000Z')
    })

    expect(toJPEG).toHaveBeenCalledWith(WINDOW_CAPTURE_JPEG_QUALITY)
    expect(toDataURL).not.toHaveBeenCalled()
    expect(result.dataUrl).toBe(
      `data:image/jpeg;base64,${Buffer.from('fake-jpeg-bytes').toString('base64')}`
    )
    expect(result.capturedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('falls back to toDataURL when toJPEG is unavailable', () => {
    const result = captureActiveWindow({
      source: {
        id: 'window:11:0',
        display_id: '1',
        name: 'Terminal',
        thumbnail: {
          isEmpty: () => false,
          getSize: () => ({ width: 800, height: 600 }),
          toDataURL: () => 'data:image/png;base64,PNGDATA'
        }
      }
    })

    expect(result.dataUrl).toBe('data:image/png;base64,PNGDATA')
  })

  it('lists picker windows using lightweight thumbnail dimensions', async () => {
    const getSources = vi.fn(async () => [
      {
        id: 'window:12:0',
        display_id: '1',
        name: 'Browser',
        thumbnail: {
          isEmpty: () => false,
          getSize: () => ({ width: 96, height: 64 }),
          toDataURL: () => 'data:image/png;base64,PNG',
          toJPEG: () => Buffer.from('thumb')
        }
      }
    ])

    const windows = await listCaptureWindows({
      desktopCapturer: { getSources },
      selfSourceIds: []
    })

    expect(getSources).toHaveBeenCalledWith({
      types: ['window'],
      thumbnailSize: CAPTURE_WINDOW_PICKER_THUMBNAIL_SIZE,
      fetchWindowIcons: false
    })
    expect(CAPTURE_WINDOW_PICKER_THUMBNAIL_SIZE).toEqual({ width: 96, height: 64 })
    expect(windows[0].thumbnail).toMatch(/^data:image\/jpeg;base64,/)
  })
})
