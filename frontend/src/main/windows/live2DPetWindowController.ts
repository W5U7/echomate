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
  type Live2DPetRendererCommand,
  type Live2DPetSyncSnapshot,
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
import {
  getDefaultLive2DPetBounds,
  resolveLive2DPetBounds,
  resolveScaledLive2DPetBounds,
  type Live2DPetScreenGeometryPort
} from './live2DPetGeometry'
import {
  DragVelocityTracker,
  GRAVITY_TICK_INTERVAL_MS,
  getGravityPhysicsProfile,
  needsGravitySimulation,
  resolveGravityPlayBounds,
  stepGravityBody,
  type GravityBodyState,
  type GravityPhysicsProfile,
  type GravityPlayBounds
} from './live2DPetGravityPhysics'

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

export class Live2DPetWindowController {
  private window: BrowserWindow | null = null
  private mouseEventsIgnored: boolean | null = null
  private context: Live2DPetCharacterContext = {
    characterId: null,
    modelId: DEFAULT_LIVE2D_MODEL_ID,
    emotion: 'calm'
  }
  private alwaysOnTop = true
  private gravityEnabled = false
  private scaleMultiplier = DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER
  private rendererPreferences: PetRendererPreferences = { ...DEFAULT_PET_RENDERER_PREFERENCES }
  private dragState: Live2DPetDragState | null = null
  private readonly dragVelocityTracker = new DragVelocityTracker()
  private gravityTimer: ReturnType<typeof setInterval> | null = null
  private gravityBody: GravityBodyState | null = null
  private gravityLastTickMs = 0
  private gravityLastPosX = Number.NaN
  private gravityLastPosY = Number.NaN
  private petRendererReady = false
  private pendingQuickReplyToggle = false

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
    this.gravityEnabled = persistedState.gravityEnabled ?? false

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

    this.setIgnoreMouseEvents(true)
    this.setAlwaysOnTop(this.alwaysOnTop)

    window.webContents.on('did-start-navigation', (_event, _url, isInPlace) => {
      if (!isInPlace) {
        this.petRendererReady = false
      }
    })
    window.webContents.on('render-process-gone', () => {
      this.petRendererReady = false
      this.pendingQuickReplyToggle = false
    })
    window.on('ready-to-show', () => {
      window.show()
      this.raise()
    })
    window.on('show', () => {
      this.raise()
      this.dependencies.onVisibilityChanged()
      this.notifyStateChanged()
    })
    window.on('hide', () => {
      this.stopGravitySimulation(false)
      this.dependencies.onVisibilityChanged()
      this.notifyStateChanged()
    })
    window.on('closed', () => {
      if (this.window !== window) return
      this.stopGravitySimulation(false)
      this.window = null
      this.petRendererReady = false
      this.pendingQuickReplyToggle = false
      this.mouseEventsIgnored = null
      this.dragState = null
      this.dependencies.onVisibilityChanged()
      this.notifyStateChanged()
    })
    window.on('moved', () => {
      if (this.gravityTimer !== null) return
      this.dependencies.persistence.scheduleSave(this.persistenceSnapshot())
    })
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
    this.stopGravitySimulation(false)
    const bounds = getDefaultLive2DPetBounds(this.dependencies.screen, this.scaleMultiplier)
    if (this.window && !this.window.isDestroyed()) this.window.setBounds(bounds)
    this.saveState({ bounds })
    this.notifyStateChanged()
    return this.result()
  }

  ensureOnVisibleDisplay(): void {
    if (!this.window || this.window.isDestroyed()) return
    this.stopGravitySimulation(false)
    const currentBounds = this.window.getBounds()
    const nextBounds = resolveLive2DPetBounds(
      this.dependencies.screen,
      this.scaleMultiplier,
      currentBounds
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
  }

  setSystemPowerPaused(paused: boolean): void {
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
    this.notifyStateChanged()
    return this.result()
  }

  setGravityEnabled(enabled: boolean): Live2DPetWindowResult {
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

  getSyncSnapshot(sender?: WebContents): Live2DPetSyncSnapshot {
    const state = this.dependencies.persistence.read()
    this.alwaysOnTop = state.alwaysOnTop ?? this.alwaysOnTop
    this.gravityEnabled = state.gravityEnabled ?? this.gravityEnabled
    this.scaleMultiplier = state.scaleMultiplier ?? this.scaleMultiplier
    if (state.rendererPreferences) {
      this.rendererPreferences = normalizePetRendererPreferences(state.rendererPreferences)
    }
    const snapshot: Live2DPetSyncSnapshot = {
      ...this.result(),
      context: { ...this.context },
      rendererPreferences: { ...this.rendererPreferences },
      screenObservationPaused: this.dependencies.isScreenObservationPaused?.() ?? false
    }
    if (sender && this.isCurrentSender(sender)) {
      this.petRendererReady = true
      if (this.pendingQuickReplyToggle && this.context.characterId !== null) {
        this.pendingQuickReplyToggle = false
        this.dispatchCommandToPetWindow({ type: 'toggle-quick-reply' })
      }
    }
    return snapshot
  }

  private readRendererPreferences(): PetRendererPreferences {
    const state = this.dependencies.persistence.read()
    if (state.rendererPreferences) {
      this.rendererPreferences = normalizePetRendererPreferences(state.rendererPreferences)
    }
    return { ...this.rendererPreferences }
  }

  setRendererPreferences(patch: PetRendererPreferencesPatch): PetRendererPreferences {
    const current = this.readRendererPreferences()
    const next = normalizePetRendererPreferences({
      ...current,
      ...patch
    })
    this.rendererPreferences = next
    this.saveState({ rendererPreferences: next })
    this.dispatchCommandToPetWindow({ type: 'set-renderer-preference', preferences: next })
    this.notifyStateChanged()
    return { ...next }
  }

  setScale(value: unknown): Live2DPetWindowResult {
    this.stopGravitySimulation(false)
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

    const nextX = Math.round(
      this.dragState.startBounds.x + point.screenX - this.dragState.startScreenX
    )
    const nextY = Math.round(
      this.dragState.startBounds.y + point.screenY - this.dragState.startScreenY
    )
    this.window.setPosition(nextX, nextY)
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
      this.startGravitySimulation(releaseVelocity.vx, releaseVelocity.vy)
      return
    }

    this.saveState()
  }

  private resolveActivePixelStyle(): PixelPetStyle {
    const target = resolvePetRenderTarget(this.context.modelId, {
      preferences: this.rendererPreferences
    })
    return target.pixelStyle
  }

  private startGravitySimulation(vx: number, vy: number): void {
    if (!this.window || this.window.isDestroyed()) return
    this.stopGravitySimulation(false)

    const currentBounds = this.window.getBounds()
    const workArea = this.dependencies.screen.getDisplayMatching(currentBounds).workArea
    const playBounds = resolveGravityPlayBounds(workArea, currentBounds)
    const profile = getGravityPhysicsProfile(this.resolveActivePixelStyle())

    if (
      !needsGravitySimulation(
        { x: currentBounds.x, y: currentBounds.y, vx, vy },
        playBounds,
        profile
      )
    ) {
      this.emitPhysicsCommand({ phase: 'land', impactSpeed: 0, vx: 0, vy: 0 })
      this.saveState()
      return
    }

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
      this.tickGravitySimulation(playBounds, profile)
    }, GRAVITY_TICK_INTERVAL_MS)
  }

  private tickGravitySimulation(
    playBounds: GravityPlayBounds,
    profile: GravityPhysicsProfile
  ): void {
    if (!this.window || this.window.isDestroyed() || !this.gravityBody || !this.gravityEnabled) {
      this.stopGravitySimulation(false)
      return
    }

    const now = Date.now()
    const dtSec = Math.max(0.001, (now - this.gravityLastTickMs) / 1000)
    this.gravityLastTickMs = now

    const step = stepGravityBody(this.gravityBody, playBounds, profile, dtSec)
    this.gravityBody = step.body

    const nextX = Math.round(step.body.x)
    const nextY = Math.round(step.body.y)
    if (nextX !== this.gravityLastPosX || nextY !== this.gravityLastPosY) {
      this.gravityLastPosX = nextX
      this.gravityLastPosY = nextY
      this.window.setPosition(nextX, nextY)
    }

    for (const event of step.events) {
      this.emitPhysicsCommand(event)
    }

    if (step.settled) {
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
