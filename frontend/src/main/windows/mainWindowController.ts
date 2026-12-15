import type { BrowserWindow, BrowserWindowConstructorOptions, Event, WebContents } from 'electron'

import { IPC_CHANNELS, type MainWindowState } from '../../shared/electronIpcContract'
import { sendToRenderer } from '../ipc/typedIpc'

export const MAIN_WINDOW_WIDTH = 1250
export const MAIN_WINDOW_HEIGHT = 850
export const MAIN_WINDOW_MIN_WIDTH = 1200
export const MAIN_WINDOW_MIN_HEIGHT = 800

export interface MainWindowControllerDependencies {
  platform: NodeJS.Platform
  icon: BrowserWindowConstructorOptions['icon']
  preloadPath: string
  createBrowserWindow(options: BrowserWindowConstructorOptions): BrowserWindow
  loadRenderer(window: BrowserWindow): void
  handleClose(event: Event): void | Promise<void>
}

export class MainWindowController {
  private window: BrowserWindow | null = null

  constructor(private readonly dependencies: MainWindowControllerDependencies) {}

  create(): BrowserWindow {
    if (this.window && !this.window.isDestroyed()) return this.window

    const window = this.dependencies.createBrowserWindow(this.windowOptions())
    this.window = window

    window.on('ready-to-show', () => {
      window.show()
      this.sendState(window)
    })
    window.on('close', (event) => {
      void this.dependencies.handleClose(event)
    })
    window.on('maximize', () => this.sendState(window))
    window.on('unmaximize', () => this.sendState(window))
    window.on('restore', () => this.sendState(window))
    window.on('closed', () => {
      if (this.window === window) this.window = null
    })

    this.dependencies.loadRenderer(window)
    return window
  }

  show(): void {
    if (!this.window || this.window.isDestroyed()) {
      this.create()
      return
    }

    if (this.window.isMinimized()) this.window.restore()
    this.window.show()
    this.window.focus()
  }

  hideToTray(): void {
    if (!this.window || this.window.isDestroyed()) return
    this.window.hide()
  }

  getState(): MainWindowState {
    return {
      maximized: !!this.window && !this.window.isDestroyed() && this.window.isMaximized()
    }
  }

  getWindow(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null
  }

  isRendererAvailable(): boolean {
    const window = this.getWindow()
    return !!window && !window.webContents.isDestroyed()
  }

  isCurrentSender(sender: WebContents): boolean {
    return this.getWindow()?.webContents === sender
  }

  sendCloseRequest(requestId: number): void {
    const window = this.getWindow()
    if (!window || window.webContents.isDestroyed()) return
    sendToRenderer(window.webContents, IPC_CHANNELS.mainWindow.closeRequested, { requestId })
  }

  private sendState(window: BrowserWindow): void {
    if (this.window !== window || window.isDestroyed() || window.webContents.isDestroyed()) return
    sendToRenderer(window.webContents, IPC_CHANNELS.mainWindow.stateChanged, this.getState())
  }

  private windowOptions(): BrowserWindowConstructorOptions {
    const platformOptions =
      this.dependencies.platform === 'win32'
        ? {
            frame: false,
            transparent: true,
            roundedCorners: true,
            thickFrame: true
          }
        : this.dependencies.platform === 'darwin'
          ? {
              titleBarStyle: 'hiddenInset' as const,
              trafficLightPosition: { x: 16, y: 14 }
            }
          : {
              titleBarStyle: 'hidden' as const,
              titleBarOverlay: {
                color: 'rgba(0, 0, 0, 0)',
                symbolColor: '#141b2d',
                height: 40
              }
            }

    return {
      width: MAIN_WINDOW_WIDTH,
      height: MAIN_WINDOW_HEIGHT,
      title: 'EchoMate',
      backgroundColor: this.dependencies.platform === 'win32' ? '#00000000' : '#f6f8ff',
      ...platformOptions,
      minWidth: MAIN_WINDOW_MIN_WIDTH,
      minHeight: MAIN_WINDOW_MIN_HEIGHT,
      show: false,
      autoHideMenuBar: true,
      icon: this.dependencies.icon,
      webPreferences: {
        preload: this.dependencies.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    }
  }
}
