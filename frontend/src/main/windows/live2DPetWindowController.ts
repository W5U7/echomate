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
  type DesktopPerchSurfaceKind,
  type Live2DPetCharacterContext,
  type Live2DPetCommand,
  type Live2DPetRendererCommand,
  type Live2DPetSyncSnapshot,
  type Live2DPetViewportInsets,
  type Live2DPetWindowResult
} from '../../shared/electronIpcContract'
import {
  DEFAULT_LIVE2D_MODEL_ID,
  DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER,
  LIVE2D_PET_SCALE_OPTIONS,
  assertLive2DPetScaleMultiplier
} from '../../shared/live2dModelContract'
import {
  DEFAULT_PET_RENDERER_PREFERENCES,
  PIXEL_PET_STYLES,
  normalizePetRendererPreferences,
  pixelStyleToModelId,
  resolvePetRenderTarget,
  type PetRendererPreferences,
  type PetRendererPreferencesPatch,
  type PixelPetStyle
} from '../../shared/petRendererContract'
import { sendToRenderer } from '../ipc/typedIpc'
import type { Live2DPetWindowState } from '../persistence/windowStateContract'
import type { NormalizedForegroundWindowTarget } from '../screen/desktopEnvironmentBounds'
import type { DesktopEnvironmentService } from '../screen/desktopEnvironmentService'
import type { DesktopWorkRhythmSnapshot } from '../screen/desktopWorkRhythmMonitor'
import {
  getDefaultLive2DPetBounds,
  resolveLive2DPetBounds,
  resolveScaledLive2DPetBounds,
  type Live2DPetScreenGeometryPort
} from './live2DPetGeometry'
import {
  DragVelocityTracker,
  GRAVITY_TICK_INTERVAL_MS,
  computeWindowViewportInsets,
  findSnapPerchSurface,
  getGravityPhysicsProfile,
  needsGravitySimulation,
  resolveGravityPlayBounds,
  resolvePetBodyScreenRect,
  resolveWindowPerchSurfaces,
  stepGravityBody,
  type GravityBodyState,
  type GravityPerchSurface,
  type GravityPhysicsProfile,
  type GravityPlayBounds
} from './live2DPetGravityPhysics'

export const LIVE2D_PET_ALWAYS_ON_TOP_LEVEL = 'screen-saver'
export const LIVE2D_PET_ALWAYS_ON_TOP_RELATIVE_LEVEL = 1
const GENTLE_PERCH_RELEASE_MAX_SPEED_PX_PER_SEC = 180
const GRAVITY_GENTLE_PERCH_SNAP_TOLERANCE_PX = 18
const ZERO_VIEWPORT_INSETS: Readonly<Live2DPetViewportInsets> = {
  left: 0,
  right: 0,
  top: 0,
  bottom: 0
}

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
  platform?: NodeJS.Platform
  icon: BrowserWindowConstructorOptions['icon']
  preloadPath: string
  screen: Live2DPetScreenGeometryPort
  persistence: Live2DPetPersistencePort
  desktopEnvironment?: DesktopEnvironmentService
  createBrowserWindow(options: BrowserWindowConstructorOptions): BrowserWindow
  loadRenderer(window: BrowserWindow): void
  buildMenu(template: MenuItemConstructorOptions[]): Menu
  showMainWindow(): void
  openChatForCharacter?(characterId: number | null): void
  isScreenObservationPaused?(): boolean
  setScreenObservationPaused?(paused: boolean): void
  onVisibilityChanged(): void
  onStateChanged?(): void
}

interface Live2DPetDragState {
  startScreenX: number
  startScreenY: number
  startBounds: Rectangle
}

interface ActiveWindowPerchState {
  handle: string
  surfaceKind: Exclude<DesktopPerchSurfaceKind, 'none'>
  hostBounds: Rectangle
}

export class Live2DPetWindowController {
  private readonly platform: NodeJS.Platform
  private window: BrowserWindow | null = null
  private mouseEventsIgnored: boolean | null = null
  private context: Live2DPetCharacterContext = {
    characterId: null,
    modelId: DEFAULT_LIVE2D_MODEL_ID,
    emotion: 'calm'
  }
  private alwaysOnTop = true
  private gravityEnabled = false
  private windowPerchEnabled = true
  private workRhythmEnabled = true
  private hydratedFromPersistence = false
  private systemPowerPaused = false
  private scaleMultiplier = DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER
  private rendererPreferences: PetRendererPreferences = { ...DEFAULT_PET_RENDERER_PREFERENCES }
  private dragState: Live2DPetDragState | null = null
  private readonly dragVelocityTracker = new DragVelocityTracker()
  private gravityTimer: ReturnType<typeof setInterval> | null = null
  private gravityBody: GravityBodyState | null = null
  private gravityLastTickMs = 0
  private gravityLastPosX = Number.NaN
  private gravityLastPosY = Number.NaN
  private activePerch: ActiveWindowPerchState | null = null
  private latestForegroundTarget: NormalizedForegroundWindowTarget | null = null
  private latestWorkRhythm: DesktopWorkRhythmSnapshot | null = null
  private lastEmittedViewportInsets: Live2DPetViewportInsets = { ...ZERO_VIEWPORT_INSETS }
  private petRendererReady = false
  private pendingQuickReplyToggle = false

  constructor(private readonly dependencies: Live2DPetWindowControllerDependencies) {
    this.platform = dependencies.platform ?? process.platform
    this.dependencies.desktopEnvironment?.setListeners({
      onForegroundTargetChanged: (target) => this.handleForegroundTargetChanged(target),
      onWorkRhythmChanged: (snapshot) => this.handleWorkRhythmChanged(snapshot)
    })
  }

  create(): BrowserWindow {
    if (this.window && !this.window.isDestroyed()) {
      this.setIgnoreMouseEvents(true)
      this.window.show()
      this.window.focus()
      this.raise()
      return this.window
    }

    const persistedState = this.dependencies.persistence.read()
    this.hydratedFromPersistence = true
    this.scaleMultiplier = persistedState.scaleMultiplier ?? DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER
    this.rendererPreferences = normalizePetRendererPreferences(persistedState.rendererPreferences)
    this.alwaysOnTop = persistedState.alwaysOnTop ?? true
    this.gravityEnabled = persistedState.gravityEnabled ?? false
    this.windowPerchEnabled = persistedState.windowPerchEnabled ?? true
    this.workRhythmEnabled = persistedState.workRhythmEnabled ?? true
    const bounds = resolveLive2DPetBounds(
      this.dependencies.screen,
      this.scaleMultiplier,
      persistedState.bounds,
      this.resolveBoundsOptions()
    )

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
    this.petRendererReady = false
    this.lastEmittedViewportInsets = { ...ZERO_VIEWPORT_INSETS }

    this.setIgnoreMouseEvents(true)
    this.setAlwaysOnTop(this.alwaysOnTop)

    window.webContents.on('did-start-navigation', (_event, _url, isInPlace) => {
      if (!isInPlace) {
        this.petRendererReady = false
        this.lastEmittedViewportInsets = { ...ZERO_VIEWPORT_INSETS }
      }
    })
    window.webContents.on('render-process-gone', () => {
      this.petRendererReady = false
      this.pendingQuickReplyToggle = false
      this.lastEmittedViewportInsets = { ...ZERO_VIEWPORT_INSETS }
    })
    window.on('ready-to-show', () => {
      window.show()
      this.raise()
    })
    window.on('show', () => {
      this.raise()
      this.syncViewportInsets()
      this.syncDesktopEnvironmentRuntime()
      this.dependencies.onVisibilityChanged()
      this.notifyStateChanged()
    })
    window.on('hide', () => {
      this.stopGravitySimulation(false)
      this.clearActivePerch()
      this.syncDesktopEnvironmentRuntime()
      this.dependencies.onVisibilityChanged()
      this.notifyStateChanged()
    })
    window.on('closed', () => {
      if (this.window !== window) return
      this.stopGravitySimulation(false)
      this.clearActivePerch(false)
      this.window = null
      this.petRendererReady = false
      this.pendingQuickReplyToggle = false
      this.mouseEventsIgnored = null
      this.dragState = null
      this.lastEmittedViewportInsets = { ...ZERO_VIEWPORT_INSETS }
      this.syncDesktopEnvironmentRuntime()
      this.dependencies.onVisibilityChanged()
      this.notifyStateChanged()
    })
    window.on('moved', () => {
      this.syncViewportInsets()
      if (this.gravityTimer !== null) return
      this.dependencies.persistence.scheduleSave(this.persistenceSnapshot())
    })
    window.on('resized', () => {
      this.syncViewportInsets()
      this.dependencies.persistence.scheduleSave(this.persistenceSnapshot())
    })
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
      this.stopGravitySimulation(false)
      this.window.hide()
      this.saveState()
      return this.result()
    }

    this.create()
    return this.result()
  }

  resetForSessionEnd(): void {
    this.pendingQuickReplyToggle = false
    this.context = {
      characterId: null,
      modelId: DEFAULT_LIVE2D_MODEL_ID,
      emotion: 'calm'
    }
    if (this.window && !this.window.isDestroyed()) {
      this.stopGravitySimulation(false)
      this.saveState()
      this.window.close()
    }
    this.notifyStateChanged()
  }

  openChat(): void {
    if (this.dependencies.openChatForCharacter) {
      this.dependencies.openChatForCharacter(this.context.characterId)
      return
    }
    this.dependencies.showMainWindow()
  }

  resetPosition(): Live2DPetWindowResult {
    this.hydratePersistedStateIfNeeded()
    this.stopGravitySimulation(false)
    this.clearActivePerch()
    const bounds = getDefaultLive2DPetBounds(this.dependencies.screen, this.scaleMultiplier)
    if (this.window && !this.window.isDestroyed()) {
      this.window.setBounds(bounds)
      this.syncViewportInsets()
    }
    this.saveState({ bounds })
    this.notifyStateChanged()
    return this.result()
  }

  ensureOnVisibleDisplay(): void {
    this.dependencies.desktopEnvironment?.notifyDisplayMetricsChanged()
    this.latestForegroundTarget = null
    if (!this.window || this.window.isDestroyed()) return
    this.stopGravitySimulation(false)
    this.clearActivePerch()
    const currentBounds = this.window.getBounds()
    const nextBounds = resolveLive2DPetBounds(
      this.dependencies.screen,
      this.scaleMultiplier,
      currentBounds,
      this.resolveBoundsOptions()
    )
    if (
      nextBounds.x !== currentBounds.x ||
      nextBounds.y !== currentBounds.y ||
      nextBounds.width !== currentBounds.width ||
      nextBounds.height !== currentBounds.height
    ) {
      this.window.setBounds(nextBounds)
      this.saveState({ bounds: nextBounds })
    }
    this.syncViewportInsets()
  }

  setSystemPowerPaused(paused: boolean): void {
    this.systemPowerPaused = paused
    if (paused) {
      this.stopGravitySimulation(false)
    }
    this.dependencies.desktopEnvironment?.setPowerPaused(paused)
    if (!this.window || this.window.isDestroyed() || this.window.webContents.isDestroyed()) return
    sendToRenderer(this.window.webContents, IPC_CHANNELS.live2dPet.command, {
      type: 'system-power-state',
      paused
    })
  }

  private triggerManualProactive(): void {
    if (!this.window || this.window.isDestroyed() || this.window.webContents.isDestroyed()) return
    sendToRenderer(this.window.webContents, IPC_CHANNELS.live2dPet.command, {
      type: 'trigger-manual-proactive'
    })
  }

  private triggerManualObserve(): void {
    if (!this.window || this.window.isDestroyed() || this.window.webContents.isDestroyed()) return
    sendToRenderer(this.window.webContents, IPC_CHANNELS.live2dPet.command, {
      type: 'trigger-manual-observe'
    })
  }

  private applyTryOnStyleToProfile(style: PixelPetStyle): void {
    if (
      this.context.characterId === null ||
      !this.window ||
      this.window.isDestroyed() ||
      this.window.webContents.isDestroyed()
    ) {
      return
    }
    sendToRenderer(this.window.webContents, IPC_CHANNELS.live2dPet.command, {
      type: 'apply-style-to-profile',
      characterId: this.context.characterId,
      modelId: pixelStyleToModelId(style)
    })
  }

  toggleQuickReply(): boolean {
    if (this.context.characterId === null) return false
    const window = this.create()
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      this.setIgnoreMouseEvents(false)
      window.show()
      window.focus()
      this.raise()
      if (this.petRendererReady) {
        this.pendingQuickReplyToggle = false
        this.dispatchCommandToPetWindow({ type: 'toggle-quick-reply' })
      } else {
        this.pendingQuickReplyToggle = !this.pendingQuickReplyToggle
      }
    }
    return true
  }

  setAlwaysOnTop(alwaysOnTop: boolean): Live2DPetWindowResult {
    this.hydratePersistedStateIfNeeded()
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
    this.reconcileActivePerchForCurrentState()
    this.saveState({ alwaysOnTop })
    this.notifyStateChanged()
    return this.result()
  }

  setGravityEnabled(enabled: boolean): Live2DPetWindowResult {
    this.hydratePersistedStateIfNeeded()
    this.gravityEnabled = enabled
    this.saveState({ gravityEnabled: enabled })
    this.dispatchCommandToPetWindow({ type: 'set-gravity-enabled', enabled })
    this.notifyStateChanged()

    if (!enabled) {
      this.stopGravitySimulation(true)
      return this.result()
    }

    if (this.window && !this.window.isDestroyed() && this.window.isVisible() && !this.dragState) {
      this.startGravitySimulation(0, 0)
    }
    return this.result()
  }

  setWindowPerchEnabled(enabled: boolean): Live2DPetWindowResult {
    this.hydratePersistedStateIfNeeded()
    this.windowPerchEnabled = enabled
    this.saveState({ windowPerchEnabled: enabled })
    this.syncDesktopEnvironmentRuntime()

    if (!enabled) {
      const wasPerched = this.activePerch !== null
      this.latestForegroundTarget = null
      this.clearActivePerch()
      if (
        wasPerched &&
        this.gravityEnabled &&
        this.window &&
        !this.window.isDestroyed() &&
        this.window.isVisible() &&
        !this.dragState
      ) {
        this.startGravitySimulation(0, 0)
      }
    }

    this.notifyStateChanged()
    return this.result()
  }

  setWorkRhythmEnabled(enabled: boolean): Live2DPetWindowResult {
    this.hydratePersistedStateIfNeeded()
    this.workRhythmEnabled = enabled
    if (!enabled) {
      this.latestWorkRhythm = null
    }
    this.saveState({ workRhythmEnabled: enabled })
    this.syncDesktopEnvironmentRuntime()

    if (!enabled) {
      this.dispatchCommandToPetWindow({
        type: 'desktop-rhythm-update',
        enabled: false,
        state: 'active',
        idleSeconds: 0,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: false
      })
    }

    this.notifyStateChanged()
    return this.result()
  }

  getSyncSnapshot(sender?: WebContents): Live2DPetSyncSnapshot {
    const state = this.dependencies.persistence.read()
    this.hydratedFromPersistence = true
    this.alwaysOnTop = state.alwaysOnTop ?? this.alwaysOnTop
    this.gravityEnabled = state.gravityEnabled ?? this.gravityEnabled
    this.windowPerchEnabled = state.windowPerchEnabled ?? this.windowPerchEnabled
    this.workRhythmEnabled = state.workRhythmEnabled ?? this.workRhythmEnabled
    this.scaleMultiplier = state.scaleMultiplier ?? this.scaleMultiplier
    if (state.rendererPreferences) {
      this.rendererPreferences = normalizePetRendererPreferences(state.rendererPreferences)
    }
    const viewportInsets = this.computeCurrentViewportInsets()
    const snapshot: Live2DPetSyncSnapshot = {
      ...this.result(),
      context: { ...this.context },
      rendererPreferences: { ...this.rendererPreferences },
      screenObservationPaused: this.dependencies.isScreenObservationPaused?.() ?? false,
      viewportInsets
    }
    if (sender && this.isCurrentSender(sender)) {
      this.petRendererReady = true
      this.lastEmittedViewportInsets = { ...viewportInsets }
      if (this.pendingQuickReplyToggle && this.context.characterId !== null) {
        this.pendingQuickReplyToggle = false
        this.dispatchCommandToPetWindow({ type: 'toggle-quick-reply' })
      }
      if (this.activePerch) {
        this.dispatchCommandToPetWindow({
          type: 'desktop-perch-state',
          perched: true,
          surface: this.activePerch.surfaceKind
        })
      }
      if (this.workRhythmEnabled && this.latestWorkRhythm) {
        // Never replay one-shot sedentaryReminderDue on renderer hydration/reconnect
        this.emitWorkRhythmCommand({
          ...this.latestWorkRhythm,
          sedentaryReminderDue: false
        })
      }
    }
    return snapshot
  }

  private hydratePersistedStateIfNeeded(): void {
    if (this.hydratedFromPersistence) return
    const state = this.dependencies.persistence.read()
    this.hydratedFromPersistence = true
    this.alwaysOnTop = state.alwaysOnTop ?? this.alwaysOnTop
    this.gravityEnabled = state.gravityEnabled ?? this.gravityEnabled
    this.windowPerchEnabled = state.windowPerchEnabled ?? this.windowPerchEnabled
    this.workRhythmEnabled = state.workRhythmEnabled ?? this.workRhythmEnabled
    this.scaleMultiplier = state.scaleMultiplier ?? this.scaleMultiplier
    if (state.rendererPreferences) {
      this.rendererPreferences = normalizePetRendererPreferences(state.rendererPreferences)
    }
  }

  private readRendererPreferences(): PetRendererPreferences {
    const state = this.dependencies.persistence.read()
    if (state.rendererPreferences) {
      this.rendererPreferences = normalizePetRendererPreferences(state.rendererPreferences)
    }
    return { ...this.rendererPreferences }
  }

  setRendererPreferences(patch: PetRendererPreferencesPatch): PetRendererPreferences {
    this.hydratePersistedStateIfNeeded()
    const current = this.readRendererPreferences()
    const next = normalizePetRendererPreferences({
      ...current,
      ...patch
    })
    this.rendererPreferences = next
    this.saveState({ rendererPreferences: next })
    this.dispatchCommandToPetWindow({ type: 'set-renderer-preference', preferences: next })
    this.reconcileActivePerchForCurrentState()
    this.syncViewportInsets()
    this.notifyStateChanged()
    return { ...next }
  }

  setScale(value: unknown): Live2DPetWindowResult {
    this.hydratePersistedStateIfNeeded()
    this.stopGravitySimulation(false)
    this.clearActivePerch()
    const scaleMultiplier = assertLive2DPetScaleMultiplier(value)
    this.scaleMultiplier = scaleMultiplier

    if (this.window && !this.window.isDestroyed()) {
      const bounds = resolveScaledLive2DPetBounds(
        this.dependencies.screen,
        this.window.getBounds(),
        scaleMultiplier,
        this.resolveBoundsOptions()
      )
      this.window.setBounds(bounds)
      this.syncViewportInsets()
      this.saveState({ bounds, scaleMultiplier })
    } else {
      this.saveState({ scaleMultiplier })
    }

    this.notifyStateChanged()
    return this.result()
  }

  setIgnoreMouseEvents(ignored: boolean): void {
    if (!this.window || this.window.isDestroyed() || this.mouseEventsIgnored === ignored) return
    this.mouseEventsIgnored = ignored
    this.window.setIgnoreMouseEvents(ignored, { forward: true })
  }

  showContextMenu(): void {
    if (!this.window || this.window.isDestroyed()) return

    const preferences = this.readRendererPreferences()
    const resolvedTarget = resolvePetRenderTarget(this.context.modelId, {
      preferences
    })
    const hasBoundSpecies =
      this.context.characterId !== null && this.context.modelId !== DEFAULT_LIVE2D_MODEL_ID
    const isTryOnActive =
      hasBoundSpecies &&
      preferences.pixelStyleOverride !== null &&
      pixelStyleToModelId(preferences.pixelStyleOverride) !== this.context.modelId

    const pixelStyleItems: MenuItemConstructorOptions[] = PIXEL_PET_STYLES.map((style) => ({
      label: hasBoundSpecies
        ? `临时试穿 · ${PIXEL_STYLE_MENU_LABELS[style]}`
        : PIXEL_STYLE_MENU_LABELS[style],
      type: 'radio',
      checked: resolvedTarget.pixelStyle === style,
      click: () => this.selectPixelStyleFromMenu(style)
    }))

    const applyTryOnItems: MenuItemConstructorOptions[] =
      isTryOnActive && preferences.pixelStyleOverride
        ? [
            {
              label: `应用「${PIXEL_STYLE_MENU_LABELS[preferences.pixelStyleOverride]}」为当前伙伴形态`,
              click: () => this.applyTryOnStyleToProfile(preferences.pixelStyleOverride!)
            }
          ]
        : []

    const styleSubmenu: MenuItemConstructorOptions[] = [
      ...pixelStyleItems,
      { type: 'separator' },
      ...applyTryOnItems,
      {
        label: isTryOnActive ? '恢复伙伴原形态（退出试穿）' : '跟随伙伴配置',
        type: 'checkbox',
        checked: preferences.pixelStyleOverride === null,
        click: () => {
          this.setRendererPreferences({
            pixelStyleOverride: null
          })
        }
      }
    ]

    const scaleItems: MenuItemConstructorOptions[] = LIVE2D_PET_SCALE_OPTIONS.map((option) => ({
      label: option.label,
      type: 'radio',
      checked: this.scaleMultiplier === option.value,
      click: () => this.setScale(option.value)
    }))
    const observationPaused = this.dependencies.isScreenObservationPaused?.() ?? false
    const observationMenuItems: MenuItemConstructorOptions[] = this.dependencies
      .setScreenObservationPaused
      ? [
          {
            label: '暂停屏幕观察',
            type: 'checkbox',
            checked: observationPaused,
            click: () => {
              this.dependencies.setScreenObservationPaused?.(!observationPaused)
            }
          }
        ]
      : []

    const proactiveAndQuickReplyItems: MenuItemConstructorOptions[] =
      this.context.characterId !== null
        ? [
            { label: '让 TA 说句话', click: () => this.triggerManualProactive() },
            { label: '让 TA 看看当前屏幕', click: () => this.triggerManualObserve() },
            {
              label: '快捷回复 (Alt+Space)',
              click: () => {
                this.toggleQuickReply()
              }
            }
          ]
        : []

    const template: MenuItemConstructorOptions[] = [
      {
        label: '桌宠风格',
        submenu: styleSubmenu
      },
      { type: 'separator' },
      ...proactiveAndQuickReplyItems,
      { label: '打开聊天', click: () => this.openChat() },
      {
        label: this.alwaysOnTop ? '取消置顶' : '保持置顶',
        click: () => this.setAlwaysOnTop(!this.alwaysOnTop)
      },
      {
        label: '重力模式',
        type: 'checkbox',
        checked: this.gravityEnabled,
        click: () => this.setGravityEnabled(!this.gravityEnabled)
      },
      {
        label: '窗口顶栏栖息',
        type: 'checkbox',
        checked: this.windowPerchEnabled,
        click: () => this.setWindowPerchEnabled(!this.windowPerchEnabled)
      },
      {
        label: '系统节拍感知',
        type: 'checkbox',
        checked: this.workRhythmEnabled,
        click: () => this.setWorkRhythmEnabled(!this.workRhythmEnabled)
      },
      ...observationMenuItems,
      {
        label: '重置位置',
        click: () => {
          this.resetPosition()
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
      pixelStyleOverride: style
    }
    if (this.context.modelId === DEFAULT_LIVE2D_MODEL_ID || this.context.characterId === null) {
      patch.defaultPixelStyle = style
    }
    this.setRendererPreferences(patch)
  }

  beginDrag(point: { screenX?: number; screenY?: number }): void {
    if (!this.window || this.window.isDestroyed() || !isFiniteDragPoint(point)) return
    this.stopGravitySimulation(false)
    this.clearActivePerch()
    const startBounds = this.window.getBounds()
    this.dragState = {
      startScreenX: point.screenX,
      startScreenY: point.screenY,
      startBounds
    }
    this.dragVelocityTracker.reset({
      x: startBounds.x,
      y: startBounds.y,
      timestampMs: Date.now()
    })
  }

  moveDrag(point: { screenX?: number; screenY?: number }): void {
    if (!this.window || this.window.isDestroyed() || !this.dragState || !isFiniteDragPoint(point)) {
      return
    }

    const nextX = toSafeWindowCoord(
      this.dragState.startBounds.x + point.screenX - this.dragState.startScreenX
    )
    const nextY = toSafeWindowCoord(
      this.dragState.startBounds.y + point.screenY - this.dragState.startScreenY
    )
    if (nextX === null || nextY === null) return
    this.setWindowPosition(nextX, nextY)
    this.syncViewportInsets()
    this.dragVelocityTracker.record(nextX, nextY, Date.now())
  }

  endDrag(): void {
    if (!this.dragState) {
      this.dragVelocityTracker.reset()
      return
    }
    const releaseVelocity = this.dragVelocityTracker.computeReleaseVelocity(Date.now())
    this.dragVelocityTracker.reset()
    this.dragState = null

    if (this.gravityEnabled && this.window && !this.window.isDestroyed()) {
      const releaseSpeed = Math.hypot(releaseVelocity.vx, releaseVelocity.vy)
      if (this.windowPerchEnabled && releaseSpeed <= GENTLE_PERCH_RELEASE_MAX_SPEED_PX_PER_SEC) {
        const currentBounds = this.window.getBounds()
        const style = this.resolveActivePixelStyle()
        const workArea = this.getDisplayWorkAreaForPetWindow(currentBounds, style)
        const playBounds = resolveGravityPlayBounds(workArea, currentBounds, {
          style,
          platform: this.platform,
          alwaysOnTop: this.alwaysOnTop
        })
        const perchSurfaces = this.resolveActivePerchSurfaces(currentBounds, workArea, playBounds)
        const snapped = findSnapPerchSurface(
          { x: currentBounds.x, y: currentBounds.y },
          perchSurfaces,
          GRAVITY_GENTLE_PERCH_SNAP_TOLERANCE_PX
        )
        if (snapped && this.latestForegroundTarget) {
          this.setWindowPosition(snapped.x, snapped.y)
          this.syncViewportInsets()
          this.setActivePerch({
            handle: this.latestForegroundTarget.handle,
            surfaceKind: snapped.surface.kind,
            hostBounds: { ...snapped.surface.windowBounds }
          })
          this.emitPhysicsCommand({ phase: 'land', impactSpeed: 120, vx: 0, vy: 0 })
          this.saveState()
          return
        }
      }
      this.startGravitySimulation(releaseVelocity.vx, releaseVelocity.vy)
      return
    }

    if (this.windowPerchEnabled && this.window && !this.window.isDestroyed()) {
      const currentBounds = this.window.getBounds()
      const style = this.resolveActivePixelStyle()
      const workArea = this.getDisplayWorkAreaForPetWindow(currentBounds, style)
      const playBounds = resolveGravityPlayBounds(workArea, currentBounds, {
        style,
        platform: this.platform,
        alwaysOnTop: this.alwaysOnTop
      })
      const perchSurfaces = this.resolveActivePerchSurfaces(currentBounds, workArea, playBounds)
      const snapped = findSnapPerchSurface(
        { x: currentBounds.x, y: currentBounds.y },
        perchSurfaces
      )
      if (snapped && this.latestForegroundTarget) {
        this.setWindowPosition(snapped.x, snapped.y)
        this.syncViewportInsets()
        this.setActivePerch({
          handle: this.latestForegroundTarget.handle,
          surfaceKind: snapped.surface.kind,
          hostBounds: { ...snapped.surface.windowBounds }
        })
        this.emitPhysicsCommand({ phase: 'land', impactSpeed: 120, vx: 0, vy: 0 })
      } else {
        this.clearActivePerch()
      }
    }

    this.saveState()
  }

  private resolveActivePixelStyle(): PixelPetStyle {
    const target = resolvePetRenderTarget(this.context.modelId, {
      preferences: this.rendererPreferences
    })
    return target.pixelStyle
  }

  private resolveBoundsOptions(): {
    style: PixelPetStyle
    platform: NodeJS.Platform
    alwaysOnTop: boolean
  } {
    return {
      style: this.resolveActivePixelStyle(),
      platform: this.platform,
      alwaysOnTop: this.alwaysOnTop
    }
  }

  private computeCurrentViewportInsets(): Live2DPetViewportInsets {
    if (!this.window || this.window.isDestroyed()) {
      return { ...ZERO_VIEWPORT_INSETS }
    }
    const currentBounds = this.window.getBounds()
    const style = this.resolveActivePixelStyle()
    const workArea = this.getDisplayWorkAreaForPetWindow(currentBounds, style)
    return computeWindowViewportInsets(currentBounds, workArea)
  }

  private syncViewportInsets(): void {
    if (!this.window || this.window.isDestroyed()) return
    const next = this.computeCurrentViewportInsets()
    if (
      next.left === this.lastEmittedViewportInsets.left &&
      next.right === this.lastEmittedViewportInsets.right &&
      next.top === this.lastEmittedViewportInsets.top &&
      next.bottom === this.lastEmittedViewportInsets.bottom
    ) {
      return
    }
    this.lastEmittedViewportInsets = { ...next }
    this.dispatchCommandToPetWindow({
      type: 'viewport-insets-update',
      insets: next
    })
  }

  private getDisplayWorkAreaForPetWindow(
    currentBounds: Rectangle,
    style: PixelPetStyle
  ): Rectangle {
    const bodyRect = resolvePetBodyScreenRect(currentBounds, style, {
      platform: this.platform,
      alwaysOnTop: this.alwaysOnTop
    })
    return this.dependencies.screen.getDisplayMatching(bodyRect).workArea
  }

  private resolveActivePerchSurfaces(
    currentBounds: Rectangle,
    workArea: Rectangle,
    playBounds: GravityPlayBounds
  ): GravityPerchSurface[] {
    if (!this.windowPerchEnabled || !this.latestForegroundTarget) return []
    const target = this.latestForegroundTarget
    if (!rectsIntersect(target.bounds, workArea)) return []
    return resolveWindowPerchSurfaces(
      target.bounds,
      workArea,
      currentBounds,
      this.resolveActivePixelStyle(),
      playBounds,
      {
        id: target.handle,
        platform: this.platform,
        alwaysOnTop: this.alwaysOnTop
      }
    )
  }

  private reconcileActivePerchForCurrentState(): void {
    if (!this.window || this.window.isDestroyed()) return
    const currentBounds = this.window.getBounds()
    const style = this.resolveActivePixelStyle()
    const workArea = this.getDisplayWorkAreaForPetWindow(currentBounds, style)
    const playBounds = resolveGravityPlayBounds(workArea, currentBounds, {
      style,
      platform: this.platform,
      alwaysOnTop: this.alwaysOnTop
    })

    if (this.activePerch) {
      const surfaces = this.resolveActivePerchSurfaces(currentBounds, workArea, playBounds)
      const stillValid = surfaces.some((s) => s.kind === this.activePerch?.surfaceKind)
      if (stillValid) return

      this.clearActivePerch()
      if (
        this.gravityEnabled &&
        this.window.isVisible() &&
        !this.dragState &&
        !this.systemPowerPaused
      ) {
        this.startGravitySimulation(0, 0)
        return
      }
    }

    if (this.dragState || this.gravityTimer !== null) return
    const clampedX = toSafeWindowCoord(clampVal(currentBounds.x, playBounds.minX, playBounds.maxX))
    const clampedY = toSafeWindowCoord(clampVal(currentBounds.y, playBounds.minY, playBounds.maxY))
    if (
      clampedX !== null &&
      clampedY !== null &&
      (clampedX !== currentBounds.x || clampedY !== currentBounds.y)
    ) {
      this.setWindowPosition(clampedX, clampedY)
      this.syncViewportInsets()
      this.dependencies.persistence.scheduleSave(this.persistenceSnapshot())
    }
  }

  private syncDesktopEnvironmentRuntime(): void {
    const env = this.dependencies.desktopEnvironment
    if (!env) return
    const visible = Boolean(this.window && !this.window.isDestroyed() && this.window.isVisible())
    env.setConfig({
      windowPerchEnabled: this.windowPerchEnabled,
      workRhythmEnabled: this.workRhythmEnabled
    })
    env.setActive(visible)
  }

  private setActivePerch(next: ActiveWindowPerchState): void {
    const changed =
      !this.activePerch ||
      this.activePerch.handle !== next.handle ||
      this.activePerch.surfaceKind !== next.surfaceKind
    this.activePerch = next
    if (changed) {
      this.dispatchCommandToPetWindow({
        type: 'desktop-perch-state',
        perched: true,
        surface: next.surfaceKind
      })
    }
  }

  private clearActivePerch(notifyRenderer = true): void {
    if (!this.activePerch) return
    this.activePerch = null
    if (notifyRenderer) {
      this.dispatchCommandToPetWindow({
        type: 'desktop-perch-state',
        perched: false,
        surface: 'none'
      })
    }
  }

  private handleForegroundTargetChanged(target: NormalizedForegroundWindowTarget | null): void {
    this.latestForegroundTarget = target
    if (
      !this.windowPerchEnabled ||
      !this.window ||
      this.window.isDestroyed() ||
      !this.window.isVisible() ||
      this.dragState
    ) {
      return
    }

    if (!this.activePerch) return

    if (target && target.handle === this.activePerch.handle) {
      const currentBounds = this.window.getBounds()
      const workArea = target.workArea
      const style = this.resolveActivePixelStyle()
      const playBounds = resolveGravityPlayBounds(workArea, currentBounds, {
        style,
        platform: this.platform,
        alwaysOnTop: this.alwaysOnTop
      })
      const surfaces = resolveWindowPerchSurfaces(
        target.bounds,
        workArea,
        currentBounds,
        style,
        playBounds,
        { id: target.handle, platform: this.platform, alwaysOnTop: this.alwaysOnTop }
      )
      const matching = surfaces.find((s) => s.kind === this.activePerch?.surfaceKind)
      if (matching) {
        const dx = target.bounds.x - this.activePerch.hostBounds.x
        const dy = target.bounds.y - this.activePerch.hostBounds.y
        const nextX = toSafeWindowCoord(
          matching.kind === 'window-top'
            ? clampVal(currentBounds.x + dx, matching.minX, matching.maxX)
            : (matching.restX ?? currentBounds.x)
        )
        const nextY = toSafeWindowCoord(
          matching.kind === 'window-top'
            ? matching.restY
            : clampVal(
                currentBounds.y + dy,
                matching.minY ?? playBounds.minY,
                matching.maxY ?? playBounds.maxY
              )
        )
        this.activePerch = {
          handle: target.handle,
          surfaceKind: matching.kind,
          hostBounds: { ...target.bounds }
        }
        if (
          nextX !== null &&
          nextY !== null &&
          (nextX !== currentBounds.x || nextY !== currentBounds.y)
        ) {
          this.setWindowPosition(nextX, nextY)
          this.syncViewportInsets()
          this.dependencies.persistence.scheduleSave(this.persistenceSnapshot())
        }
        return
      }
    }

    // Perched window closed, minimized, switched away, or moved against top bar -> detach & descend
    this.clearActivePerch()
    if (this.gravityEnabled && !this.systemPowerPaused) {
      this.startGravitySimulation(0, 0)
    }
  }

  private handleWorkRhythmChanged(snapshot: DesktopWorkRhythmSnapshot): void {
    this.latestWorkRhythm = snapshot
    if (!this.workRhythmEnabled) return
    this.emitWorkRhythmCommand(snapshot)
  }

  private emitWorkRhythmCommand(snapshot: DesktopWorkRhythmSnapshot): void {
    this.dispatchCommandToPetWindow({
      type: 'desktop-rhythm-update',
      enabled: this.workRhythmEnabled,
      state: snapshot.state,
      idleSeconds: snapshot.idleSeconds,
      continuousActiveMinutes: snapshot.continuousActiveMinutes,
      windowSwitchesPerMin: snapshot.windowSwitchesPerMin,
      sedentaryReminderDue: snapshot.sedentaryReminderDue
    })
  }

  private startGravitySimulation(vx: number, vy: number): void {
    if (!this.window || this.window.isDestroyed()) return
    this.stopGravitySimulation(false)

    const currentBounds = this.window.getBounds()
    const style = this.resolveActivePixelStyle()
    const workArea = this.getDisplayWorkAreaForPetWindow(currentBounds, style)
    const playBounds = resolveGravityPlayBounds(workArea, currentBounds, {
      style,
      platform: this.platform,
      alwaysOnTop: this.alwaysOnTop
    })
    const profile = getGravityPhysicsProfile(style)
    const initialPerchSurfaces = this.resolveActivePerchSurfaces(
      currentBounds,
      workArea,
      playBounds
    )

    if (
      !needsGravitySimulation(
        { x: currentBounds.x, y: currentBounds.y, vx, vy },
        playBounds,
        profile,
        initialPerchSurfaces
      )
    ) {
      const snapped = findSnapPerchSurface(
        { x: currentBounds.x, y: currentBounds.y },
        initialPerchSurfaces,
        4
      )
      if (snapped && this.latestForegroundTarget) {
        this.setActivePerch({
          handle: this.latestForegroundTarget.handle,
          surfaceKind: snapped.surface.kind,
          hostBounds: { ...snapped.surface.windowBounds }
        })
      } else {
        this.clearActivePerch()
      }
      this.emitPhysicsCommand({ phase: 'land', impactSpeed: 0, vx: 0, vy: 0 })
      this.saveState()
      return
    }

    this.clearActivePerch()
    this.gravityBody = {
      x: currentBounds.x,
      y: currentBounds.y,
      vx,
      vy,
      elapsedMs: 0
    }
    this.gravityLastTickMs = Date.now()
    this.gravityLastPosX = currentBounds.x
    this.gravityLastPosY = currentBounds.y

    this.emitPhysicsCommand({ phase: 'fall', impactSpeed: 0, vx, vy })
    this.gravityTimer = setInterval(() => {
      this.tickGravitySimulation(playBounds, workArea, profile)
    }, GRAVITY_TICK_INTERVAL_MS)
  }

  private tickGravitySimulation(
    playBounds: GravityPlayBounds,
    workArea: Rectangle,
    profile: GravityPhysicsProfile
  ): void {
    if (!this.window || this.window.isDestroyed() || !this.gravityBody || !this.gravityEnabled) {
      this.stopGravitySimulation(false)
      return
    }

    const now = Date.now()
    const dtSec = Math.max(0.001, (now - this.gravityLastTickMs) / 1000)
    this.gravityLastTickMs = now

    const currentBounds = this.window.getBounds()
    const perchSurfaces = this.resolveActivePerchSurfaces(currentBounds, workArea, playBounds)
    const step = stepGravityBody(this.gravityBody, playBounds, profile, dtSec, perchSurfaces)
    this.gravityBody = step.body

    const nextX = toSafeWindowCoord(step.body.x)
    const nextY = toSafeWindowCoord(step.body.y)
    if (nextX === null || nextY === null) {
      this.stopGravitySimulation(false)
      return
    }
    if (nextX !== this.gravityLastPosX || nextY !== this.gravityLastPosY) {
      this.gravityLastPosX = nextX
      this.gravityLastPosY = nextY
      this.setWindowPosition(nextX, nextY)
      this.syncViewportInsets()
    }

    for (const event of step.events) {
      this.emitPhysicsCommand(event)
    }

    if (step.settled) {
      if (step.perchedSurface && this.latestForegroundTarget) {
        this.setActivePerch({
          handle: this.latestForegroundTarget.handle,
          surfaceKind: step.perchedSurface.kind,
          hostBounds: { ...step.perchedSurface.windowBounds }
        })
      } else {
        this.clearActivePerch()
      }
      this.stopGravitySimulation(true)
    }
  }

  private stopGravitySimulation(persistPosition: boolean): void {
    if (this.gravityTimer !== null) {
      clearInterval(this.gravityTimer)
      this.gravityTimer = null
    }
    this.gravityBody = null
    this.gravityLastPosX = Number.NaN
    this.gravityLastPosY = Number.NaN
    if (persistPosition) {
      this.saveState()
    }
  }

  private emitPhysicsCommand(event: {
    phase: 'fall' | 'bounce' | 'wall-bonk' | 'land'
    impactSpeed: number
    vx: number
    vy: number
  }): void {
    if (!this.window || this.window.isDestroyed() || this.window.webContents.isDestroyed()) return
    sendToRenderer(this.window.webContents, IPC_CHANNELS.live2dPet.command, {
      type: 'physics-event',
      ...event
    })
  }

  private dispatchCommandToPetWindow(command: Live2DPetCommand): void {
    if (!this.window || this.window.isDestroyed() || this.window.webContents.isDestroyed()) return
    sendToRenderer(this.window.webContents, IPC_CHANNELS.live2dPet.command, command)
  }

  handleCommand(command: Live2DPetRendererCommand): void {
    let shouldHideForDeletedCharacter = false
    let shouldClearStyleOverride = false
    if (command.type === 'select-character') {
      const characterChanged =
        command.characterId !== null && this.context.characterId !== command.characterId
      this.context = {
        characterId: command.characterId,
        modelId: command.modelId,
        emotion: command.emotion
      }
      if (characterChanged && this.rendererPreferences.pixelStyleOverride !== null) {
        shouldClearStyleOverride = true
      }
    } else if (command.type === 'character-config-changed') {
      if (this.context.characterId === command.characterId) {
        this.context = { ...this.context, modelId: command.modelId }
        if (this.rendererPreferences.pixelStyleOverride !== null) {
          shouldClearStyleOverride = true
        }
      }
    } else if (command.type === 'character-deleted') {
      if (this.context.characterId === command.characterId) {
        this.context = {
          characterId: null,
          modelId: DEFAULT_LIVE2D_MODEL_ID,
          emotion: 'calm'
        }
        this.pendingQuickReplyToggle = false
        shouldHideForDeletedCharacter = true
      }
    }

    this.dispatchCommandToPetWindow(command)

    if (shouldClearStyleOverride) {
      this.setRendererPreferences({
        pixelStyleOverride: null
      })
    } else if (command.type === 'select-character' || command.type === 'character-config-changed') {
      this.reconcileActivePerchForCurrentState()
      this.syncViewportInsets()
    }

    if (shouldHideForDeletedCharacter && this.window && !this.window.isDestroyed()) {
      this.stopGravitySimulation(false)
      this.window.hide()
      this.saveState()
    }

    this.notifyStateChanged()
  }

  private notifyStateChanged(): void {
    this.dependencies.onStateChanged?.()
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
      gravityEnabled: this.gravityEnabled,
      windowPerchEnabled: this.windowPerchEnabled,
      workRhythmEnabled: this.workRhythmEnabled,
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
      gravityEnabled: this.gravityEnabled,
      windowPerchEnabled: this.windowPerchEnabled,
      workRhythmEnabled: this.workRhythmEnabled,
      scaleMultiplier: this.scaleMultiplier,
      rendererPreferences: { ...this.rendererPreferences }
    }
  }

  private setWindowPosition(x: number, y: number): boolean {
    if (!this.window || this.window.isDestroyed()) return false
    const safeX = toSafeWindowCoord(x)
    const safeY = toSafeWindowCoord(y)
    if (safeX === null || safeY === null) return false
    this.window.setPosition(safeX, safeY)
    return true
  }

  private saveState(patch?: Live2DPetWindowState): void {
    this.dependencies.persistence.save(this.persistenceSnapshot(), patch)
  }
}

/**
 * Normalizes a numeric window coordinate into a canonical V8 Int32-safe integer.
 * Critically maps IEEE-754 `-0` (e.g. `Math.round(-0.2)`) to `+0`, because Electron's
 * native `BrowserWindow.setPosition(x, y)` rejects `-0` with a TypeError.
 */
function toSafeWindowCoord(value: number): number | null {
  if (!Number.isFinite(value)) return null
  const rounded = Math.round(value)
  return rounded === 0 ? 0 : rounded
}

function clampVal(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function rectsIntersect(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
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
