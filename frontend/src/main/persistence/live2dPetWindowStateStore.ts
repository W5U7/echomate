import { JsonFileRepository, type SyncFileSystem } from './jsonFileRepository'
import type { PersistenceWarningLogger } from './mainWindowSettingsRepository'
import {
  LIVE2D_PET_WINDOW_STATE_FILE_NAME,
  parseLive2DPetWindowState,
  serializeLive2DPetWindowState,
  type Live2DPetWindowState
} from './windowStateContract'

export type Live2DPetWindowStateStoreOptions = {
  userDataRoot: string
  delayMs: number
  fileSystem?: SyncFileSystem
  warn?: PersistenceWarningLogger
}

export class Live2DPetWindowStateStore {
  readonly filePath: string

  private readonly file: JsonFileRepository<Live2DPetWindowState>
  private readonly delayMs: number
  private readonly warn: PersistenceWarningLogger
  private timer: ReturnType<typeof setTimeout> | null = null
  private pending: Live2DPetWindowState | null = null
  private cachedState: Live2DPetWindowState | null = null
  private disposed = false

  constructor(options: Live2DPetWindowStateStoreOptions) {
    if (!Number.isFinite(options.delayMs) || options.delayMs < 0) {
      throw new Error('INVALID_DEBOUNCE_DELAY')
    }
    this.delayMs = options.delayMs
    this.warn = options.warn ?? ((message, error) => console.warn(message, error))
    this.file = new JsonFileRepository({
      userDataRoot: options.userDataRoot,
      fileName: LIVE2D_PET_WINDOW_STATE_FILE_NAME,
      parse: parseLive2DPetWindowState,
      serialize: serializeLive2DPetWindowState,
      fileSystem: options.fileSystem
    })
    this.filePath = this.file.filePath
  }

  read(): Live2DPetWindowState {
    if (this.cachedState !== null) {
      return { ...this.cachedState }
    }
    try {
      const loaded = this.file.read() ?? {}
      this.cachedState = { ...loaded }
      return { ...loaded }
    } catch (error) {
      this.warn('[Live2D pet state] failed to read state, using defaults', error)
      return {}
    }
  }

  save(runtime: Live2DPetWindowState, patch?: Live2DPetWindowState): void {
    if (this.disposed) return
    this.clearTimer()
    this.pending = null
    this.write(this.merge(this.read(), runtime, patch))
  }

  scheduleSave(runtime: Live2DPetWindowState): void {
    if (this.disposed) return
    this.pending = runtime
    this.clearTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, this.delayMs)
  }

  flush(): boolean {
    if (this.disposed || !this.pending) return false
    this.clearTimer()
    const snapshot = this.pending
    this.pending = null
    return this.write(this.merge(this.read(), snapshot))
  }

  dispose(): void {
    if (this.disposed) return
    this.clearTimer()
    this.pending = null
    this.disposed = true
  }

  private write(state: Live2DPetWindowState): boolean {
    try {
      this.file.write(state)
      this.cachedState = { ...state }
      return true
    } catch (error) {
      this.warn('[Live2D pet state] failed to persist state', error)
      return false
    }
  }

  private clearTimer(): void {
    if (this.timer === null) return
    clearTimeout(this.timer)
    this.timer = null
  }

  private merge(
    persisted: Live2DPetWindowState,
    runtime: Live2DPetWindowState,
    patch?: Live2DPetWindowState
  ): Live2DPetWindowState {
    const windowPerchEnabled =
      patch?.windowPerchEnabled ?? runtime.windowPerchEnabled ?? persisted.windowPerchEnabled
    const workRhythmEnabled =
      patch?.workRhythmEnabled ?? runtime.workRhythmEnabled ?? persisted.workRhythmEnabled
    return {
      bounds: patch?.bounds ?? runtime.bounds ?? persisted.bounds,
      alwaysOnTop: patch?.alwaysOnTop ?? runtime.alwaysOnTop ?? persisted.alwaysOnTop,
      gravityEnabled: patch?.gravityEnabled ?? runtime.gravityEnabled ?? persisted.gravityEnabled,
      ...(windowPerchEnabled !== undefined ? { windowPerchEnabled } : {}),
      ...(workRhythmEnabled !== undefined ? { workRhythmEnabled } : {}),
      scaleMultiplier:
        patch?.scaleMultiplier ?? runtime.scaleMultiplier ?? persisted.scaleMultiplier,
      rendererPreferences:
        patch?.rendererPreferences ?? runtime.rendererPreferences ?? persisted.rendererPreferences
    }
  }
}
