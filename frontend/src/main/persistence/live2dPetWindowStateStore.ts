import { JsonFileRepository, type SyncFileSystem } from './jsonFileRepository'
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
}

export class Live2DPetWindowStateStore {
  readonly filePath: string

  private readonly file: JsonFileRepository<Live2DPetWindowState>
  private readonly delayMs: number
  private timer: ReturnType<typeof setTimeout> | null = null
  private pending: Live2DPetWindowState | null = null
  private disposed = false

  constructor(options: Live2DPetWindowStateStoreOptions) {
    if (!Number.isFinite(options.delayMs) || options.delayMs < 0) {
      throw new Error('INVALID_DEBOUNCE_DELAY')
    }
    this.delayMs = options.delayMs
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
    return this.file.read() ?? {}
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
    this.write(this.merge(this.read(), this.pending))
    this.pending = null
    return true
  }

  dispose(): void {
    if (this.disposed) return
    this.clearTimer()
    this.pending = null
    this.disposed = true
  }

  private write(state: Live2DPetWindowState): void {
    this.file.write(state)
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
    return {
      bounds: patch?.bounds ?? runtime.bounds ?? persisted.bounds,
      alwaysOnTop: patch?.alwaysOnTop ?? runtime.alwaysOnTop ?? persisted.alwaysOnTop,
      scaleMultiplier:
        patch?.scaleMultiplier ?? runtime.scaleMultiplier ?? persisted.scaleMultiplier,
      rendererPreferences:
        patch?.rendererPreferences ?? runtime.rendererPreferences ?? persisted.rendererPreferences
    }
  }
}
