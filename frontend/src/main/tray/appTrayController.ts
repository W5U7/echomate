import type { Menu, MenuItemConstructorOptions, NativeImage, Tray } from 'electron'

import type { MainWindowCloseBehavior } from '../persistence/windowStateContract'

export interface AppTrayControllerDependencies {
  icon: string | NativeImage
  createTray(icon: string | NativeImage): Tray
  buildMenu(template: MenuItemConstructorOptions[]): Menu
  showMainWindow(): void
  toggleLive2DPetWindow(): void
  resetLive2DPetPosition?(): void
  isLive2DPetWindowVisible(): boolean
  isScreenObservationPaused?(): boolean
  setScreenObservationPaused?(paused: boolean): void
  getCloseBehavior(): MainWindowCloseBehavior
  setCloseBehavior(closeBehavior: MainWindowCloseBehavior): void
  quit(): void
}

export class AppTrayController {
  private tray: Tray | null = null

  constructor(private readonly dependencies: AppTrayControllerDependencies) {}

  create(): Tray {
    if (this.tray && !this.tray.isDestroyed()) return this.tray

    const tray = this.dependencies.createTray(this.dependencies.icon)
    this.tray = tray
    tray.setToolTip('EchoMate')
    tray.on('click', () => this.dependencies.showMainWindow())
    tray.on('double-click', () => this.dependencies.showMainWindow())
    this.update()
    return tray
  }

  destroy(): void {
    if (!this.tray) return
    if (!this.tray.isDestroyed()) {
      this.tray.destroy()
    }
    this.tray = null
  }

  update(): void {
    if (!this.tray || this.tray.isDestroyed()) return

    const closeBehavior = this.dependencies.getCloseBehavior()
    const petVisible = this.dependencies.isLive2DPetWindowVisible()
    const observationPaused = this.dependencies.isScreenObservationPaused?.() ?? false
    const optionalItems: MenuItemConstructorOptions[] = []

    if (this.dependencies.resetLive2DPetPosition) {
      optionalItems.push({
        label: '重置桌宠位置',
        click: () => {
          this.dependencies.resetLive2DPetPosition?.()
        }
      })
    }

    if (this.dependencies.setScreenObservationPaused) {
      optionalItems.push({
        label: '暂停屏幕观察',
        type: 'checkbox',
        checked: observationPaused,
        click: () => {
          this.dependencies.setScreenObservationPaused?.(!observationPaused)
          this.update()
        }
      })
    }

    const template: MenuItemConstructorOptions[] = [
      {
        label: '打开 EchoMate',
        click: () => this.dependencies.showMainWindow()
      },
      {
        label: petVisible ? '隐藏桌宠' : '显示桌宠',
        click: () => {
          this.dependencies.toggleLive2DPetWindow()
          this.update()
        }
      },
      ...optionalItems,
      {
        label: '关闭窗口时',
        submenu: [
          this.closeBehaviorMenuItem('每次询问', 'ask', closeBehavior),
          this.closeBehaviorMenuItem('最小化到托盘', 'minimize-to-tray', closeBehavior),
          this.closeBehaviorMenuItem('退出应用', 'quit', closeBehavior)
        ]
      },
      { type: 'separator' },
      {
        label: '退出 EchoMate',
        click: () => this.dependencies.quit()
      }
    ]

    this.tray.setContextMenu(this.dependencies.buildMenu(template))
  }

  private closeBehaviorMenuItem(
    label: string,
    value: MainWindowCloseBehavior,
    current: MainWindowCloseBehavior
  ): MenuItemConstructorOptions {
    return {
      label,
      type: 'radio',
      checked: current === value,
      click: () => {
        try {
          this.dependencies.setCloseBehavior(value)
        } catch (error) {
          console.warn('[App tray] failed to update close behavior', error)
        }
        this.update()
      }
    }
  }
}
