import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Menu,
  MenuItemConstructorOptions,
  Rectangle,
  WebContents
} from 'electron'

import {
  IPC_CHANNELS,
  type Live2DPetCharacterContext,
  type Live2DPetCommand,
  type Live2DPetWindowResult
} from '../../shared/electronIpcContract'
import {
  DEFAULT_LIVE2D_MODEL_ID,
  DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER,
  LIVE2D_PET_SCALE_OPTIONS,
  assertLive2DPetScaleMultiplier,
  type Live2DModelId
} from '../../shared/live2dModelContract'
import {
  DEFAULT_PET_RENDERER_PREFERENCES,
  LIVE2D_UI_ENABLED,
  PIXEL_PET_STYLES,
  normalizePetRendererPreferences,
  resolvePetRenderTarget,
  type PetRendererPreferences,
  type PetRendererPreferencesPatch,
  type PixelPetStyle
} from '../../shared/petRendererContract'
import { sendToRenderer } from '../ipc/typedIpc'
import type { Live2DPetWindowState } from '../persistence/windowStateContract'
import {
  getDefaultLive2DPetBounds,
  resolveLive2DPetBounds,
  resolveScaledLive2DPetBounds,
  type Live2DPetScreenGeometryPort
} from './live2DPetGeometry'

export const LIVE2D_PET_ALWAYS_ON_TOP_LEVEL = 'screen-saver'
export const LIVE2D_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL = 1

const PIXEL_STYLE_MENU_LABELS: Readonly<Record<PixelPetStyle, string>> = {
  cat: '像素小猫',
  dog: '像素小狗',
  slime: '像素史莱姆'
}
export interface Live2DPetPersistencePort {
  read(): Live2DPetWindowState
  save(runtimeState: Live2DPetWindowState, patch?: Live2DPetWindowState): void
  scheduleSave(runtimeState: Live2DPetWindowState): void
}

export interface Live2DPetWindowControllerDependencies {
  icon: BrowserWindowConstructorOptions['icon']
  preloadPath: string
  screen: Live2DPetScreenGeometryPort
  persistence: Live2DPetPersistencePort
  createBrowserWindow(options: BrowserWindowConstructorOptions): BrowserWindow
  loadRenderer(window: BrowserWindow): void
  buildMenu(template: MenuItemConstructorOptions[]): Menu
  listInstalledLive2DModelIds?(): Live2DModelId[]
  showMainWindow(): void
  onVisibilityChanged(): void
}

interface Live2DPetDragState {
  startScreenX: number
  startScreenY: number
  startBounds: Rectangle
}

export class Live2DPetWindowController {
  private window: BrowserWindow | null = null
  private mouseEventsIgnored: boolean | null = null
  private context: Live2DPetCharacterContext = {
    characterId: null,
    modelId: DEFAULT_LIVE2D_MODEL_ID,
    emotion: 'calm'
  }
  private alwaysOnTop = true
  private scaleMultiplier = DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER
  private rendererPreferences: PetRendererPreferences = { ...DEFAULT_PET_RENDERER_PREFERENCES }
  private dragState: Live2DPetDragState | null = null

  constructor(private readonly dependencies: Live2DPetWindowControllerDependencies) {}

  create(): BrowserWindow {
    if (this.window && !this.window.isDestroyed()) {
      this.setIgnoreMouseEvents(true)
      this.window.show()
      this.window.focus()
      this.raise()
      return this.window
    }

    const persistedState = this.dependencies.persistence.read()
    this.scaleMultiplier = persistedState.scaleMultiplier ?? DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER
    this.rendererPreferences = normalizePetRendererPreferences(persistedState.rendererPreferences)
    const bounds = resolveLive2DPetBounds(
      this.dependencies.screen,
      this.scaleMultiplier,
      persistedState.bounds
    )
    this.alwaysOnTop = persistedState.alwaysOnTop ?? true

    const window = this.dependencies.createBrowserWindow({
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      maximizable: false,
      minimizable: false,
      skipTaskbar: true,
      alwaysOnTop: this.alwaysOnTop,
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

    this.setIgnoreMouseEvents(true)
    this.setAlwaysOnTop(this.alwaysOnTop)

    window.on('ready-to-show', () => {
      window.show()
      this.raise()
    })
    window.on('show', () => {
      this.raise()
      this.dependencies.onVisibilityChanged()
    })
    window.on('hide', () => this.dependencies.onVisibilityChanged())
    window.on('closed', () => {
      if (this.window !== window) return
      this.window = null
      this.mouseEventsIgnored = null
      this.dragState = null
      this.dependencies.onVisibilityChanged()
    })
    window.on('moved', () => this.dependencies.persistence.scheduleSave(this.persistenceSnapshot()))
    window.on('resized', () =>
      this.dependencies.persistence.scheduleSave(this.persistenceSnapshot())
    )
    this.dependencies.loadRenderer(window)
    return window
  }

  open(context: Live2DPetCharacterContext): Live2DPetWindowResult {
    this.handleCommand({ type: 'select-character', ...context })
    this.create()
    return this.result()
  }

  toggle(): Live2DPetWindowResult {
    if (this.window && !this.window.isDestroyed() && this.window.isVisible()) {
      this.window.hide()
      this.saveState()
      return this.result()
    }

    this.create()
    return this.result()
  }

  close(): Live2DPetWindowResult {
    if (this.window && !this.window.isDestroyed()) {
      this.saveState()
      this.window.close()
    }
    return this.result()
  }

  showMainWindow(): Live2DPetWindowResult {
    this.dependencies.showMainWindow()
    return this.result()
  }

  resetPosition(): Live2DPetWindowResult {
    const bounds = getDefaultLive2DPetBounds(this.dependencies.screen, this.scaleMultiplier)
    if (this.window && !this.window.isDestroyed()) this.window.setBounds(bounds)
    this.saveState({ bounds })
    return this.result()
  }

  setAlwaysOnTop(alwaysOnTop: boolean): Live2DPetWindowResult {
    this.alwaysOnTop = alwaysOnTop
    if (this.window && !this.window.isDestroyed()) {
      if (alwaysOnTop) {
        this.window.setAlwaysOnTop(
          true,
          LIVE2D_PET_ALWAYS_ON_TOP_LEVEL,
          LIVE2D_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL
        )
        this.window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
        this.raise()
      } else {
        this.window.setAlwaysOnTop(false)
        this.window.setVisibleOnAllWorkspaces(false)
      }
    }
    this.saveState({ alwaysOnTop })
    return this.result()
  }

  getSettings(): Live2DPetWindowResult {
    const state = this.dependencies.persistence.read()
    this.alwaysOnTop = state.alwaysOnTop ?? this.alwaysOnTop
    this.scaleMultiplier = state.scaleMultiplier ?? this.scaleMultiplier
    if (state.rendererPreferences) {
      this.rendererPreferences = normalizePetRendererPreferences(state.rendererPreferences)
    }
    return this.result()
  }

  getRendererPreferences(): PetRendererPreferences {
    const state = this.dependencies.persistence.read()
    if (state.rendererPreferences) {
      this.rendererPreferences = normalizePetRendererPreferences(state.rendererPreferences)
    }
    return { ...this.rendererPreferences }
  }

  setRendererPreferences(patch: PetRendererPreferencesPatch): PetRendererPreferences {
    const current = this.getRendererPreferences()
    const next = normalizePetRendererPreferences({
      ...current,
      ...patch
    })
    this.rendererPreferences = next
    this.saveState({ rendererPreferences: next })
    this.handleCommand({ type: 'set-renderer-preference', preferences: next })
    return { ...next }
  }

  private setScale(value: unknown): void {
    const scaleMultiplier = assertLive2DPetScaleMultiplier(value)
    this.scaleMultiplier = scaleMultiplier

    if (this.window && !this.window.isDestroyed()) {
      const bounds = resolveScaledLive2DPetBounds(
        this.dependencies.screen,
        this.window.getBounds(),
        scaleMultiplier
      )
      this.window.setBounds(bounds)
      this.saveState({ bounds, scaleMultiplier })
      return
    }

    this.saveState({ scaleMultiplier })
  }

  setIgnoreMouseEvents(ignored: boolean): void {
    if (!this.window || this.window.isDestroyed() || this.mouseEventsIgnored === ignored) return
    this.mouseEventsIgnored = ignored
    this.window.setIgnoreMouseEvents(ignored, { forward: true })
  }

  showContextMenu(): void {
    if (!this.window || this.window.isDestroyed()) return

    const preferences = this.getRendererPreferences()
    const installedLive2DModelIds = LIVE2D_UI_ENABLED
      ? (this.dependencies.listInstalledLive2DModelIds?.() ?? [])
      : []
    const effectivePreferences =
      !LIVE2D_UI_ENABLED && preferences.rendererMode === 'live2d'
        ? { ...preferences, rendererMode: 'pixel' as const }
        : preferences
    const resolvedTarget = resolvePetRenderTarget(this.context.modelId, {
      preferences: effectivePreferences,
      installedLive2DModelIds
    })

    const pixelStyleItems: MenuItemConstructorOptions[] = PIXEL_PET_STYLES.map((style) => ({
      label: PIXEL_STYLE_MENU_LABELS[style],
      type: 'radio',
      checked: resolvedTarget.renderer === 'pixel' && resolvedTarget.pixelStyle === style,
      click: () => this.selectPixelStyleFromMenu(style)
    }))

    const styleSubmenu: MenuItemConstructorOptions[] = LIVE2D_UI_ENABLED
      ? [
          ...pixelStyleItems,
          { type: 'separator' },
          ...(installedLive2DModelIds.length > 0
            ? installedLive2DModelIds.map(
                (modelId): MenuItemConstructorOptions => ({
                  label: `Live2D · ${modelId}`,
                  type: 'radio',
                  checked:
                    resolvedTarget.renderer === 'live2d' &&
                    resolvedTarget.live2dModelId === modelId,
                  click: () => {
                    this.setRendererPreferences({
                      rendererMode: 'live2d',
                      preferredLive2DModelId: modelId
                    })
                  }
                })
              )
            : [{ label: 'Live2D（未安装模型）', enabled: false }])
        ]
      : [
          ...pixelStyleItems,
          { type: 'separator' },
          {
            label: '跟随伙伴配置',
            type: 'checkbox',
            checked: preferences.pixelStyleOverride === null,
            click: () => {
              this.setRendererPreferences({
                rendererMode: 'auto',
                pixelStyleOverride: null
              })
            }
          }
        ]

    const rendererModeMenuItems: MenuItemConstructorOptions[] = LIVE2D_UI_ENABLED
      ? [
          {
            label: '渲染模式',
            submenu: [
              {
                label: '自动（随伙伴配置）',
                type: 'radio',
                checked:
                  preferences.rendererMode === 'auto' && preferences.pixelStyleOverride === null,
                click: () => {
                  this.setRendererPreferences({
                    rendererMode: 'auto',
                    pixelStyleOverride: null
                  })
                }
              },
              {
                label: '强制像素桌宠',
                type: 'radio',
                checked: preferences.rendererMode === 'pixel',
                click: () => {
                  this.setRendererPreferences({ rendererMode: 'pixel' })
                }
              },
              {
                label: 'Live2D 模式',
                type: 'radio',
                checked: preferences.rendererMode === 'live2d',
                click: () => {
                  this.setRendererPreferences({ rendererMode: 'live2d' })
                }
              }
            ]
          }
        ]
      : []

    const scaleItems: MenuItemConstructorOptions[] = LIVE2D_PET_SCALE_OPTIONS.map((option) => ({
      label: option.label,
      type: 'radio',
      checked: this.scaleMultiplier === option.value,
      click: () => this.setScale(option.value)
    }))
    const template: MenuItemConstructorOptions[] = [
      {
        label: '桌宠风格',
        submenu: styleSubmenu
      },
      ...rendererModeMenuItems,
      { type: 'separator' },
      { label: '打开聊天', click: () => this.dependencies.showMainWindow() },
      {
        label: this.alwaysOnTop ? '取消置顶' : '保持置顶',
        click: () => this.setAlwaysOnTop(!this.alwaysOnTop)
      },
      {
        label: '重置位置',
        click: () => {
          const bounds = getDefaultLive2DPetBounds(this.dependencies.screen, this.scaleMultiplier)
          this.window?.setBounds(bounds)
          this.saveState({ bounds })
        }
      },
      { type: 'separator' },
      { label: '缩放', submenu: scaleItems },
      { type: 'separator' },
      {
        label: '隐藏桌宠',
        click: () => {
          this.window?.hide()
          this.saveState()
        }
      },
      {
        label: '关闭桌宠',
        click: () => {
          this.saveState()
          this.window?.close()
        }
      }
    ]

    this.dependencies.buildMenu(template).popup({ window: this.window })
  }

  private selectPixelStyleFromMenu(style: PixelPetStyle): void {
    const patch: PetRendererPreferencesPatch = {
      rendererMode: 'pixel',
      pixelStyleOverride: style
    }
    if (this.context.modelId === DEFAULT_LIVE2D_MODEL_ID || this.context.characterId === null) {
      patch.defaultPixelStyle = style
    }
    this.setRendererPreferences(patch)
  }

  beginDrag(point: { screenX?: number; screenY?: number }): void {
    if (!this.window || this.window.isDestroyed() || !isFiniteDragPoint(point)) return
    this.dragState = {
      startScreenX: point.screenX,
      startScreenY: point.screenY,
      startBounds: this.window.getBounds()
    }
  }

  moveDrag(point: { screenX?: number; screenY?: number }): void {
    if (!this.window || this.window.isDestroyed() || !this.dragState || !isFiniteDragPoint(point)) {
      return
    }

    this.window.setPosition(
      Math.round(this.dragState.startBounds.x + point.screenX - this.dragState.startScreenX),
      Math.round(this.dragState.startBounds.y + point.screenY - this.dragState.startScreenY)
    )
  }

  endDrag(): void {
    this.dragState = null
    this.saveState()
  }

  getContext(): Live2DPetCharacterContext {
    return { ...this.context }
  }

  handleCommand(command: Live2DPetCommand): void {
    if (command.type === 'select-character') {
      this.context = {
        characterId: command.characterId,
        modelId: command.modelId,
        emotion: command.emotion
      }
    } else if (command.type === 'set-renderer-preference') {
      this.rendererPreferences = normalizePetRendererPreferences(command.preferences)
    } else if (this.context.characterId === command.characterId) {
      this.context = { ...this.context, modelId: command.modelId }
    }

    if (this.window && !this.window.isDestroyed()) {
      sendToRenderer(this.window.webContents, IPC_CHANNELS.live2dPet.command, command)
    }
  }

  private raise(): void {
    if (!this.window || this.window.isDestroyed() || !this.alwaysOnTop) return
    this.window.setAlwaysOnTop(
      true,
      LIVE2D_PET_ALWAYS_ON_TOP_LEVEL,
      LIVE2D_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL
    )
    this.window.moveTop()
  }

  result(): Live2DPetWindowResult {
    return {
      visible: !!this.window && !this.window.isDestroyed() && this.window.isVisible(),
      alwaysOnTop: this.alwaysOnTop,
      scaleMultiplier: this.scaleMultiplier
    }
  }

  getWindow(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null
  }

  isCurrentSender(sender: WebContents): boolean {
    return this.getWindow()?.webContents === sender
  }

  private persistenceSnapshot(): Live2DPetWindowState {
    return {
      bounds: this.window && !this.window.isDestroyed() ? this.window.getBounds() : undefined,
      alwaysOnTop: this.alwaysOnTop,
      scaleMultiplier: this.scaleMultiplier,
      rendererPreferences: { ...this.rendererPreferences }
    }
  }

  private saveState(patch?: Live2DPetWindowState): void {
    this.dependencies.persistence.save(this.persistenceSnapshot(), patch)
  }
}

function isFiniteDragPoint(
  point: { screenX?: number; screenY?: number } | null | undefined
): point is { screenX: number; screenY: number } {
  return (
    !!point &&
    typeof point === 'object' &&
    Number.isFinite(point.screenX) &&
    Number.isFinite(point.screenY)
  )
}
