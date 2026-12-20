import {
  isMainWindowCloseDecision,
  isPositiveInteger,
  type MainWindowCloseDecision
} from '../../shared/electronIpcContract'
import { isRecord } from '../../shared/guards'
import type { MainWindowCloseBehavior } from '../persistence/windowStateContract'

export const MAIN_WINDOW_CLOSE_RENDERER_FALLBACK_MS = 1500

export interface MainWindowCloseDialogResult {
  decision: MainWindowCloseDecision
  remember: boolean
}

export interface MainWindowCloseEventPort {
  preventDefault(): void
}

export interface MainWindowCloseSettingsPort {
  getCloseBehavior(): MainWindowCloseBehavior
  setCloseBehavior(closeBehavior: MainWindowCloseBehavior): void
}

export interface MainWindowCloseRendererPort {
  isAvailable(): boolean
  sendCloseRequest(requestId: number): void
}

export interface MainWindowCloseTimerPort {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>
  clearTimeout(timer: ReturnType<typeof setTimeout>): void
}

export interface MainWindowCloseCoordinatorDependencies {
  settings: MainWindowCloseSettingsPort
  renderer: MainWindowCloseRendererPort
  timer: MainWindowCloseTimerPort
  hideToTray(): void
  quit(): void
  showNativeDialog(): Promise<MainWindowCloseDialogResult>
}

interface PendingMainWindowCloseRequest {
  requestId: number
  fallbackTimeout: ReturnType<typeof setTimeout> | null
  resolve(result: MainWindowCloseDialogResult): void
}

export class MainWindowCloseCoordinator {
  private nextRequestId = 1
  private dialogOpen = false
  private pendingRequest: PendingMainWindowCloseRequest | null = null

  constructor(private readonly dependencies: MainWindowCloseCoordinatorDependencies) {}

  async handleClose(event: MainWindowCloseEventPort, isQuitting: boolean): Promise<void> {
    if (isQuitting) return

    const behavior = this.dependencies.settings.getCloseBehavior()
    if (behavior === 'quit') {
      this.dependencies.quit()
      return
    }

    event.preventDefault()

    if (behavior === 'minimize-to-tray') {
      this.dependencies.hideToTray()
      return
    }

    if (this.dialogOpen) return

    this.dialogOpen = true
    try {
      const result = await this.requestDecision()
      if (result.decision === 'cancel') {
        return
      }

      if (result.remember) {
        try {
          this.dependencies.settings.setCloseBehavior(result.decision)
        } catch (error) {
          console.warn('[Main window close] failed to persist remembered close behavior', error)
        }
      }

      if (result.decision === 'quit') {
        this.dependencies.quit()
        return
      }

      this.dependencies.hideToTray()
    } catch (error) {
      console.warn('[Main window close] failed to resolve close dialog', error)
    } finally {
      this.dialogOpen = false
    }
  }

  resolveRequest(payload: unknown): { accepted: boolean } {
    if (!isRecord(payload)) return { accepted: false }

    const { requestId, decision, remember } = payload
    if (
      !isPositiveInteger(requestId) ||
      !isMainWindowCloseDecision(decision) ||
      typeof remember !== 'boolean'
    ) {
      return { accepted: false }
    }

    if (!this.pendingRequest || this.pendingRequest.requestId !== requestId) {
      return { accepted: false }
    }

    this.pendingRequest.resolve({ decision, remember })
    return { accepted: true }
  }

  acknowledgeRequest(payload: unknown): { accepted: boolean } {
    if (!isRecord(payload) || !isPositiveInteger(payload.requestId)) {
      return { accepted: false }
    }

    if (!this.pendingRequest || this.pendingRequest.requestId !== payload.requestId) {
      return { accepted: false }
    }

    if (this.pendingRequest.fallbackTimeout) {
      this.dependencies.timer.clearTimeout(this.pendingRequest.fallbackTimeout)
      this.pendingRequest.fallbackTimeout = null
    }
    return { accepted: true }
  }

  cancelPendingRequest(): void {
    if (!this.pendingRequest) return
    this.pendingRequest.resolve({ decision: 'cancel', remember: false })
  }

  private requestDecision(): Promise<MainWindowCloseDialogResult> {
    if (!this.dependencies.renderer.isAvailable()) {
      return this.dependencies.showNativeDialog().catch(() => ({
        decision: 'cancel',
        remember: false
      }))
    }

    const requestId = this.nextRequestId++
    return new Promise((resolve) => {
      const fallbackTimeout = this.dependencies.timer.setTimeout(() => {
        if (this.pendingRequest?.requestId !== requestId) return
        this.pendingRequest = null
        void this.dependencies
          .showNativeDialog()
          .then(resolve)
          .catch(() => resolve({ decision: 'cancel', remember: false }))
      }, MAIN_WINDOW_CLOSE_RENDERER_FALLBACK_MS)

      this.pendingRequest = {
        requestId,
        fallbackTimeout,
        resolve: (result) => {
          if (this.pendingRequest?.fallbackTimeout) {
            this.dependencies.timer.clearTimeout(this.pendingRequest.fallbackTimeout)
          }
          this.pendingRequest = null
          resolve(result)
        }
      }

      this.dependencies.renderer.sendCloseRequest(requestId)
    })
  }
}
