import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron'

export const STARTUP_WINDOW_WIDTH = 260
export const STARTUP_WINDOW_HEIGHT = 220

export interface StartupWindowControllerDependencies {
  icon: BrowserWindowConstructorOptions['icon']
  preloadPath: string
  createBrowserWindow(options: BrowserWindowConstructorOptions): BrowserWindow
  loadRenderer(window: BrowserWindow): void
  showMainWindow(): void
  abortApplication(): void
}

export class StartupWindowController {
  private window: BrowserWindow | null = null
  private completed = false

  constructor(private readonly dependencies: StartupWindowControllerDependencies) {}

  create(): BrowserWindow {
    if (this.window && !this.window.isDestroyed()) {
      this.window.show()
      this.window.focus()
      return this.window
    }

    const window = this.dependencies.createBrowserWindow({
      width: STARTUP_WINDOW_WIDTH,
      height: STARTUP_WINDOW_HEIGHT,
      title: 'EchoMate',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      maximizable: false,
      minimizable: false,
      hasShadow: false,
      show: false,
      autoHideMenuBar: true,
      icon: this.dependencies.icon,
      webPreferences: {
        preload: this.dependencies.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })
    this.window = window

    window.on('ready-to-show', () => window.show())
    window.on('closed', () => {
      if (this.window === window) this.window = null
      if (!this.completed) this.dependencies.abortApplication()
    })
    this.dependencies.loadRenderer(window)
    return window
  }

  complete(): void {
    this.completed = true
    this.dependencies.showMainWindow()
    if (this.window && !this.window.isDestroyed()) this.window.close()
    this.window = null
  }

  isCompleted(): boolean {
    return this.completed
  }

  getWindow(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null
  }
}
