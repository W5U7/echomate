import { describe, expect, it, vi } from 'vitest'

import { registerRendererEvent } from '../ipc/typedIpc'
import type { SyncFileSystem } from './jsonFileRepository'
import { Live2DPetWindowStateStore } from './live2dPetWindowStateStore'

function createMemoryFs(initialFiles: Record<string, string> = {}): SyncFileSystem {
  const files = new Map<string, string>(Object.entries(initialFiles))
  return {
    exists: (path) => files.has(path),
    readText: (path) => {
      const value = files.get(path)
      if (value === undefined) throw new Error(`ENOENT: ${path}`)
      return value
    },
    ensureDirectory: () => undefined,
    writeText: (path, content) => {
      files.set(path, content)
    }
  }
}

describe('Live2DPetWindowStateStore', () => {
  it('persists gravityEnabled across save, scheduleSave flush, and reload', () => {
    vi.useFakeTimers()
    try {
      const fs = createMemoryFs()
      const store = new Live2DPetWindowStateStore({
        userDataRoot: '/user-data',
        delayMs: 50,
        fileSystem: fs
      })

      store.save({ alwaysOnTop: true, gravityEnabled: false }, { gravityEnabled: true })
      expect(store.read().gravityEnabled).toBe(true)

      store.scheduleSave({ alwaysOnTop: true, scaleMultiplier: 1.2 })
      vi.advanceTimersByTime(50)

      const reloaded = new Live2DPetWindowStateStore({
        userDataRoot: '/user-data',
        delayMs: 50,
        fileSystem: fs
      })
      expect(reloaded.read().gravityEnabled).toBe(true)
      expect(reloaded.read().scaleMultiplier).toBe(1.2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('persists Phase 3 windowPerchEnabled and workRhythmEnabled toggles across reloads', () => {
    const fs = createMemoryFs()
    const store = new Live2DPetWindowStateStore({
      userDataRoot: '/user-data',
      delayMs: 50,
      fileSystem: fs
    })

    store.save(
      { alwaysOnTop: true, windowPerchEnabled: true, workRhythmEnabled: true },
      { windowPerchEnabled: false, workRhythmEnabled: false }
    )

    const reloaded = new Live2DPetWindowStateStore({
      userDataRoot: '/user-data',
      delayMs: 50,
      fileSystem: fs
    })
    expect(reloaded.read().windowPerchEnabled).toBe(false)
    expect(reloaded.read().workRhythmEnabled).toBe(false)
  })

  it('recovers safely with empty defaults when persisted JSON is corrupted', () => {
    const warn = vi.fn()
    const fs = createMemoryFs()
    const store = new Live2DPetWindowStateStore({
      userDataRoot: '/user-data',
      delayMs: 50,
      fileSystem: fs,
      warn
    })
    fs.writeText(store.filePath, '{"broken":')

    expect(store.read()).toEqual({})
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('does not throw uncaught exceptions when debounced flush encounters a disk write error', () => {
    vi.useFakeTimers()
    try {
      const warn = vi.fn()
      const fs: SyncFileSystem = {
        exists: () => false,
        readText: () => '',
        ensureDirectory: () => undefined,
        writeText: () => {
          throw new Error('EACCES')
        }
      }
      const store = new Live2DPetWindowStateStore({
        userDataRoot: '/user-data',
        delayMs: 50,
        fileSystem: fs,
        warn
      })

      store.scheduleSave({ gravityEnabled: true })
      expect(() => vi.advanceTimersByTime(50)).not.toThrow()
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('registerRendererEvent safety', () => {
  it('catches IPC_UNAUTHORIZED throws instead of crashing the main process', () => {
    const listeners = new Map<string, (event: unknown, ...args: unknown[]) => void>()
    const ipcMain = {
      handle: vi.fn(),
      on: vi.fn((channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
        listeners.set(channel, listener)
      })
    }
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const handler = vi.fn()

    registerRendererEvent(
      ipcMain,
      () => {
        throw new Error('IPC_UNAUTHORIZED:live2d-pet:drag-move')
      },
      'live2d-pet:drag-move',
      handler
    )

    const registered = listeners.get('live2d-pet:drag-move')
    expect(registered).toBeDefined()
    expect(() =>
      registered?.({ sender: {}, senderFrame: null }, { screenX: 10, screenY: 20 })
    ).not.toThrow()
    expect(handler).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalledTimes(1)
    warnSpy.mockRestore()
  })
})
