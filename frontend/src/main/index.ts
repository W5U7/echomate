import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
  type MessageBoxOptions
} from 'electron'
import { join } from 'path'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import windowsIcon from '../../resources/icon.ico?asset'

import { IPC_CHANNELS, type ChatStreamStatus } from '../shared/electronIpcContract'
import {
  DEFAULT_SERVER_API_ORIGIN,
  DESKTOP_API_PROTOCOL_SCHEME,
  normalizeServerApiOrigin
} from '../shared/serverOriginContract'

import { DesktopAuthTokenStore } from './auth/desktopAuthTokenStore'
import { AuthSessionCoordinator } from './ipc/authSessionCoordinator'
import { registerAuthIpc } from './ipc/registerAuthIpc'
import { registerChatStreamIpc } from './ipc/registerChatStreamIpc'
import { registerLive2DIpc } from './ipc/registerLive2DIpc'
import { registerMainWindowIpc } from './ipc/registerMainWindowIpc'
import { registerScreenObservationIpc } from './ipc/registerScreenObservationIpc'
import { registerServerConfigIpc } from './ipc/registerServerConfigIpc'
import { sendToRenderer } from './ipc/typedIpc'
import { createIpcAuthorizer, type WindowKind } from './ipc/windowIpcCapabilities'
import { DesktopApiProtocolHandler } from './network/desktopApiProtocol'
import { ServerOriginSwitchCoordinator } from './network/serverOriginSwitchCoordinator'
import { Live2DPetWindowStateStore } from './persistence/live2dPetWindowStateStore'
import { MainWindowSettingsRepository } from './persistence/mainWindowSettingsRepository'
import { ScreenObservationSettingsRepository } from './persistence/screenObservationSettingsRepository'
import { ServerConfigRepository } from './persistence/serverConfigRepository'
import type { MainWindowCloseBehavior } from './persistence/windowStateContract'
import {
  createDesktopEnvironmentService,
  type DesktopEnvironmentService
} from './screen/desktopEnvironmentService'
import {
  createScreenObservationPort,
  type DisposableScreenObservationIpcPort
} from './screen/screenObservationPort'
import { AppTrayController } from './tray/appTrayController'
import { Live2DPetWindowController } from './windows/live2DPetWindowController'
import {
  MainWindowCloseCoordinator,
  type MainWindowCloseDialogResult
} from './windows/mainWindowCloseCoordinator'
import { MainWindowController } from './windows/mainWindowController'
import { loadRendererWindow, type RendererLoaderOptions } from './windows/rendererLoader'
import { StartupWindowController } from './windows/startupWindowController'
import {
  createRendererSecurityPolicy,
  installWindowSecurityPolicy
} from './windows/windowSecurityPolicy'

app.enableSandbox()
protocol.registerSchemesAsPrivileged([
  {
    scheme: DESKTOP_API_PROTOCOL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

const APP_USER_MODEL_ID = 'com.echomate.app'
const DEFAULT_MAIN_WINDOW_CLOSE_BEHAVIOR: MainWindowCloseBehavior = 'ask'
const LIVE2D_PET_STATE_SAVE_DELAY_MS = 250
const appWindowIcon = process.platform === 'win32' ? windowsIcon : icon

let isQuitting = false
let live2DPetStateStore: Live2DPetWindowStateStore | null = null
let activeScreenObservationPort: DisposableScreenObservationIpcPort | null = null
let activeDesktopEnvironmentService: DesktopEnvironmentService | null = null
let activeTrayController: AppTrayController | null = null
let activeDesktopApiProtocol: DesktopApiProtocolHandler | null = null
let showPrimaryWindow: (() => void) | null = null

function quitApplication(): void {
  if (isQuitting) return
  isQuitting = true
  flushLive2DPetState()
  app.quit()
}

function bootstrapMainProcess(): void {
  electronApp.setAppUserModelId(APP_USER_MODEL_ID)
  const rendererOptions: RendererLoaderOptions = {
    dirname: __dirname,
    isDevelopment: is.dev,
    rendererUrl: process.env['ELECTRON_RENDERER_URL']
  }
  const rendererSecurityPolicy = createRendererSecurityPolicy(rendererOptions)
  const authSessionCoordinator = new AuthSessionCoordinator()
  let chatStreamStatus: ChatStreamStatus = 'idle'

  const preloadPath = join(__dirname, '../preload/index.js')
  const userDataRoot = app.getPath('userData')
  const serverConfigRepository = new ServerConfigRepository({
    userDataRoot,
    defaultOrigin: process.env['ECHOMATE_DEFAULT_API_ORIGIN'] || DEFAULT_SERVER_API_ORIGIN
  })
  let activeApiOrigin = serverConfigRepository.readOrigin()
  const desktopAuthTokenStore = new DesktopAuthTokenStore({
    userDataRoot,
    safeStorage
  })
  const devRendererOrigin =
    rendererOptions.isDevelopment && rendererOptions.rendererUrl
      ? tryParseUrlOrigin(rendererOptions.rendererUrl)
      : null
  const desktopApiProtocol = new DesktopApiProtocolHandler({
    getActiveOrigin: () => activeApiOrigin,
    tokenStore: desktopAuthTokenStore,
    fetchImpl: (input, init) => net.fetch(input, init),
    allowedRendererOrigins: devRendererOrigin ? [devRendererOrigin] : ['null', 'file://']
  })
  activeDesktopApiProtocol = desktopApiProtocol
  protocol.handle(DESKTOP_API_PROTOCOL_SCHEME, (request) =>
    desktopApiProtocol.handleRequest(request)
  )

  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*'] },
    (details, callback) => {
      if (typeof details.webContentsId !== 'number') {
        callback({})
        return
      }
      const targetOrigin = tryParseUrlOrigin(details.url)
      if (
        targetOrigin &&
        (targetOrigin === activeApiOrigin ||
          (devRendererOrigin !== null && targetOrigin === devRendererOrigin))
      ) {
        callback({})
        return
      }
      callback({ cancel: true })
    }
  )

  app.on('browser-window-created', (_event, window) => {
    const webContentsId = window.webContents.id
    const releaseAuthLeases = (): void => {
      authSessionCoordinator.releaseOwnerLeases(webContentsId)
    }
    window.webContents.once('destroyed', releaseAuthLeases)
    window.webContents.on('render-process-gone', releaseAuthLeases)
    window.webContents.on('did-start-navigation', (_navEvent, _url, isInPlace, isMainFrame) => {
      if (!isInPlace && isMainFrame !== false) {
        releaseAuthLeases()
      }
    })
    optimizer.watchWindowShortcuts(window)
    installWindowSecurityPolicy(window.webContents, rendererSecurityPolicy, (url) => {
      void shell.openExternal(url).catch((error) => {
        console.warn('[Window security] failed to open external url', error)
      })
    })
  })

  const mainWindowSettingsRepository = new MainWindowSettingsRepository({ userDataRoot })
  const petStateStore = new Live2DPetWindowStateStore({
    userDataRoot,
    delayMs: LIVE2D_PET_STATE_SAVE_DELAY_MS
  })
  live2DPetStateStore = petStateStore

  let closeBehavior: MainWindowCloseBehavior = DEFAULT_MAIN_WINDOW_CLOSE_BEHAVIOR
  let broadcastPetStateSync = (): void => undefined

  const mainWindowController: MainWindowController = new MainWindowController({
    platform: process.platform,
    icon: appWindowIcon,
    preloadPath,
    createBrowserWindow: (options) => new BrowserWindow(options),
    loadRenderer: (window) => loadRendererWindow(window, 'main', rendererOptions),
    handleClose: (event): Promise<void> => closeCoordinator.handleClose(event, isQuitting),
    getPrimaryWorkAreaSize: () => screen.getPrimaryDisplay().workAreaSize,
    onRendererReset: () => {
      chatStreamStatus = 'closed'
      closeCoordinator.cancelPendingRequest()
    }
  })

  const startupWindowController = new StartupWindowController({
    icon: appWindowIcon,
    preloadPath,
    createBrowserWindow: (options) => new BrowserWindow(options),
    loadRenderer: (window) => loadRendererWindow(window, 'startup', rendererOptions),
    showMainWindow: () => mainWindowController.show(),
    abortApplication: quitApplication
  })

  const screenObservationSettingsRepository = new ScreenObservationSettingsRepository({
    userDataRoot
  })
  const screenObservationPort = createScreenObservationPort({
    desktopCapturer,
    settingsRepository: screenObservationSettingsRepository,
    getSelfSourceIds: () =>
      collectSelfMediaSourceIds(mainWindowController, live2DPetWindowController),
    powerMonitor,
    systemPreferences,
    displayLookup: screen,
    onPausedChanged: () => {
      broadcastPetStateSync()
    }
  })
  activeScreenObservationPort = screenObservationPort

  let getPetControllerForSelfIds: () => Live2DPetWindowController | null = () => null
  const desktopEnvironmentService = createDesktopEnvironmentService({
    platform: process.platform,
    selfProcessId: process.pid,
    getSelfSourceIds: () => {
      const petController = getPetControllerForSelfIds()
      return petController ? collectSelfMediaSourceIds(mainWindowController, petController) : []
    },
    screen,
    powerMonitor
  })
  activeDesktopEnvironmentService = desktopEnvironmentService

  const live2DPetWindowController = new Live2DPetWindowController({
    platform: process.platform,
    icon: appWindowIcon,
    preloadPath,
    screen,
    persistence: petStateStore,
    desktopEnvironment: desktopEnvironmentService,
    createBrowserWindow: (options) => new BrowserWindow(options),
    loadRenderer: (window) => loadRendererWindow(window, 'live2d-pet', rendererOptions),
    buildMenu: (template) => Menu.buildFromTemplate(template),
    showMainWindow: () => showPrimaryWindow?.(),
    openChatForCharacter: (characterId) => {
      if (!startupWindowController.isCompleted()) {
        showPrimaryWindow?.()
        return
      }
      mainWindowController.navigate({
        path: '/dashboard',
        characterId
      })
    },
    isScreenObservationPaused: () => Boolean(screenObservationPort.getPaused()),
    setScreenObservationPaused: (paused) => {
      void screenObservationPort.setPaused(paused)
    },
    onVisibilityChanged: () => trayController.update(),
    onStateChanged: () => broadcastPetStateSync()
  })
  getPetControllerForSelfIds = () => live2DPetWindowController

  const closeSettings = {
    getCloseBehavior: (): MainWindowCloseBehavior => closeBehavior,
    setCloseBehavior: (nextBehavior: MainWindowCloseBehavior): void => {
      mainWindowSettingsRepository.write({ closeBehavior: nextBehavior })
      closeBehavior = nextBehavior
      trayController.update()
    }
  }

  const closeCoordinator: MainWindowCloseCoordinator = new MainWindowCloseCoordinator({
    settings: closeSettings,
    renderer: {
      isAvailable: (): boolean => mainWindowController.isRendererAvailable(),
      sendCloseRequest: (requestId) => mainWindowController.sendCloseRequest(requestId)
    },
    timer: {
      setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
      clearTimeout: (timer) => clearTimeout(timer)
    },
    hideToTray: () => mainWindowController.hideToTray(),
    quit: quitApplication,
    showNativeDialog: () => showNativeMainWindowCloseDialog(mainWindowController)
  })

  const trayController = new AppTrayController({
    icon: appWindowIcon,
    createTray: (trayIcon) => new Tray(trayIcon),
    buildMenu: (template) => Menu.buildFromTemplate(template),
    showMainWindow: () => showPrimaryWindow?.(),
    toggleLive2DPetWindow: () => {
      live2DPetWindowController.toggle()
    },
    resetLive2DPetPosition: () => {
      live2DPetWindowController.resetPosition()
    },
    isLive2DPetWindowVisible: () => live2DPetWindowController.result().visible,
    isScreenObservationPaused: () => Boolean(screenObservationPort.getPaused()),
    setScreenObservationPaused: (paused) => {
      void screenObservationPort.setPaused(paused)
    },
    getCloseBehavior: closeSettings.getCloseBehavior,
    setCloseBehavior: closeSettings.setCloseBehavior,
    quit: quitApplication
  })
  activeTrayController = trayController

  broadcastPetStateSync = () => {
    trayController.update()
    const snapshot = live2DPetWindowController.getSyncSnapshot()
    for (const window of [
      mainWindowController.getWindow(),
      live2DPetWindowController.getWindow()
    ]) {
      if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
        sendToRenderer(window.webContents, IPC_CHANNELS.live2dPet.stateSync, snapshot)
      }
    }
  }

  const authorizeIpc = createIpcAuthorizer((sender): WindowKind | null => {
    if (mainWindowController.isCurrentSender(sender)) return 'main'
    if (startupWindowController.getWindow()?.webContents === sender) return 'startup'
    if (live2DPetWindowController.isCurrentSender(sender)) return 'live2d-pet'
    return null
  }, rendererSecurityPolicy.isTrustedFrameUrl)

  registerChatStreamIpc(
    ipcMain,
    authorizeIpc,
    () => {
      const window = live2DPetWindowController.getWindow()
      return window && !window.isDestroyed() && !window.webContents.isDestroyed()
        ? window.webContents
        : null
    },
    {
      getStatus: () => chatStreamStatus,
      setStatus: (status) => {
        chatStreamStatus = status
      }
    },
    () => mainWindowController.isRendererAvailable()
  )

  registerMainWindowIpc(ipcMain, authorizeIpc, {
    completeStartup: () => startupWindowController.complete(),
    minimize: () => {
      mainWindowController.getWindow()?.minimize()
      return mainWindowController.getState()
    },
    toggleMaximize: () => {
      const window = mainWindowController.getWindow()
      if (window) {
        if (window.isMaximized()) window.unmaximize()
        else window.maximize()
      }
      return mainWindowController.getState()
    },
    close: () => {
      mainWindowController.getWindow()?.close()
    },
    getState: () => mainWindowController.getState(),
    getCloseBehavior: () => closeSettings.getCloseBehavior(),
    setCloseBehavior: (behavior) => {
      closeSettings.setCloseBehavior(behavior)
      return closeSettings.getCloseBehavior()
    },
    resolveCloseRequest: (payload) => closeCoordinator.resolveRequest(payload),
    acknowledgeCloseRequest: (payload) => closeCoordinator.acknowledgeRequest(payload)
  })

  registerLive2DIpc(ipcMain, authorizeIpc, {
    open: (context) => live2DPetWindowController.open(context),
    toggle: () => live2DPetWindowController.toggle(),
    setGravityEnabled: (enabled) => live2DPetWindowController.setGravityEnabled(enabled),
    setWindowPerchEnabled: (enabled) => live2DPetWindowController.setWindowPerchEnabled(enabled),
    setWorkRhythmEnabled: (enabled) => live2DPetWindowController.setWorkRhythmEnabled(enabled),
    setScale: (scaleMultiplier) => live2DPetWindowController.setScale(scaleMultiplier),
    setAlwaysOnTop: (alwaysOnTop) => live2DPetWindowController.setAlwaysOnTop(alwaysOnTop),
    resetPosition: () => live2DPetWindowController.resetPosition(),
    getSyncSnapshot: (sender) => live2DPetWindowController.getSyncSnapshot(sender),
    setRendererPreferences: (patch) => live2DPetWindowController.setRendererPreferences(patch),
    setIgnoreMouseEvents: (ignored) => live2DPetWindowController.setIgnoreMouseEvents(ignored),
    showContextMenu: () => live2DPetWindowController.showContextMenu(),
    openChat: () => live2DPetWindowController.openChat(),
    beginDrag: (point) => live2DPetWindowController.beginDrag(point),
    moveDrag: (point) => live2DPetWindowController.moveDrag(point),
    endDrag: () => live2DPetWindowController.endDrag(),
    handleCommand: (command) => live2DPetWindowController.handleCommand(command),
    openMainChat: (anchor) => {
      if (!startupWindowController.isCompleted()) {
        showPrimaryWindow?.()
        return
      }
      mainWindowController.openMainChat(anchor)
    }
  })

  registerScreenObservationIpc(ipcMain, authorizeIpc, screenObservationPort)

  const broadcastServerOriginChanged = (nextOrigin: string): void => {
    for (const window of [
      startupWindowController.getWindow(),
      mainWindowController.getWindow(),
      live2DPetWindowController.getWindow()
    ]) {
      if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
        sendToRenderer(window.webContents, IPC_CHANNELS.serverConfig.originChanged, nextOrigin)
      }
    }
  }

  const serverOriginSwitchCoordinator = new ServerOriginSwitchCoordinator({
    getActiveOrigin: () => activeApiOrigin,
    setActiveOrigin: (origin) => {
      activeApiOrigin = origin
    },
    tokenStore: desktopAuthTokenStore,
    revokeOriginSession: (origin, tokens) => desktopApiProtocol.revokeOriginSession(origin, tokens),
    onBeforeOriginSwitch: () => {
      desktopApiProtocol.beginOriginSwitch()
      authSessionCoordinator.resetForOriginSwitch()
      chatStreamStatus = 'closed'
      screenObservationPort.clearSessionGrants()
      void screenObservationPort.setPaused(false)
      live2DPetWindowController.resetForSessionEnd()
    },
    onAfterOriginSwitch: () => {
      desktopApiProtocol.endOriginSwitch()
    },
    onOriginSwitched: (nextOrigin) => {
      broadcastServerOriginChanged(nextOrigin)
    }
  })

  registerServerConfigIpc(ipcMain, authorizeIpc, {
    getOrigin: () => activeApiOrigin,
    setOrigin: (origin) => {
      const normalized = normalizeServerApiOrigin(origin)
      if (!normalized) {
        throw new Error('INVALID_SERVER_API_ORIGIN')
      }
      return serverOriginSwitchCoordinator.switchOrigin(normalized, () =>
        serverConfigRepository.writeOrigin(normalized)
      )
    },
    resetOrigin: () =>
      serverOriginSwitchCoordinator.switchOrigin(serverConfigRepository.defaultOrigin, () =>
        serverConfigRepository.resetOrigin()
      ),
    testConnection: (origin) => desktopApiProtocol.testConnection(origin)
  })

  registerAuthIpc(ipcMain, authorizeIpc, {
    getGeneration: () => authSessionCoordinator.getGeneration(),
    beginRefresh: (seenGeneration, senderId) =>
      authSessionCoordinator.beginRefresh(seenGeneration, senderId),
    finishRefresh: ({ leaseId, succeeded, expired }) =>
      authSessionCoordinator.finishRefresh(leaseId, succeeded, Boolean(expired)),
    notifySessionEnded: (senderId) => {
      if (desktopApiProtocol.isOriginSwitchInProgress()) {
        return
      }
      desktopAuthTokenStore.clearOrigin(activeApiOrigin)
      desktopApiProtocol.invalidateSessionRequests()
      authSessionCoordinator.resetForSessionEnd()
      chatStreamStatus = 'closed'
      screenObservationPort.clearSessionGrants()
      void screenObservationPort.setPaused(false)
      live2DPetWindowController.resetForSessionEnd()

      const mainWindow = mainWindowController.getWindow()
      if (
        mainWindow &&
        !mainWindow.isDestroyed() &&
        !mainWindow.webContents.isDestroyed() &&
        mainWindow.webContents.id !== senderId
      ) {
        sendToRenderer(mainWindow.webContents, IPC_CHANNELS.auth.sessionEnded)
      }
    }
  })

  closeBehavior =
    mainWindowSettingsRepository.read().closeBehavior ?? DEFAULT_MAIN_WINDOW_CLOSE_BEHAVIOR
  trayController.create()
  startupWindowController.create()
  showPrimaryWindow = () =>
    startupWindowController.isCompleted()
      ? mainWindowController.show()
      : startupWindowController.create()

  screen.on('display-added', () => {
    live2DPetWindowController.ensureOnVisibleDisplay()
  })
  screen.on('display-removed', () => {
    live2DPetWindowController.ensureOnVisibleDisplay()
  })
  screen.on('display-metrics-changed', () => {
    live2DPetWindowController.ensureOnVisibleDisplay()
  })

  powerMonitor.on('lock-screen', () => {
    live2DPetWindowController.setSystemPowerPaused(true)
  })
  powerMonitor.on('suspend', () => {
    live2DPetWindowController.setSystemPowerPaused(true)
  })
  powerMonitor.on('unlock-screen', () => {
    live2DPetWindowController.setSystemPowerPaused(false)
  })
  powerMonitor.on('resume', () => {
    live2DPetWindowController.setSystemPowerPaused(false)
  })

  try {
    globalShortcut.register('Alt+Space', () => {
      if (!startupWindowController.isCompleted()) {
        showPrimaryWindow?.()
        return
      }
      if (!live2DPetWindowController.toggleQuickReply()) {
        mainWindowController.show()
      }
    })
  } catch (error) {
    console.warn('[Global shortcut] failed to register Alt+Space', error)
  }

  app.on('activate', () => {
    if (startupWindowController.isCompleted()) {
      mainWindowController.show()
      return
    }

    if (BrowserWindow.getAllWindows().length === 0) {
      startupWindowController.create()
    }
  })
}

async function showNativeMainWindowCloseDialog(
  mainWindowController: MainWindowController
): Promise<MainWindowCloseDialogResult> {
  const options: MessageBoxOptions = {
    type: 'question',
    title: '关闭 EchoMate',
    message: '要退出 EchoMate，还是最小化到托盘？',
    detail: '最小化到托盘后，EchoMate 会继续在后台运行。你可以从系统托盘恢复窗口或退出应用。',
    buttons: ['最小化到托盘', '退出 EchoMate', '取消'],
    defaultId: 0,
    cancelId: 2,
    checkboxLabel: '记住我的选择',
    checkboxChecked: false,
    noLink: true
  }
  const window = mainWindowController.getWindow()
  const result = window
    ? await dialog.showMessageBox(window, options)
    : await dialog.showMessageBox(options)

  if (result.response === 2) {
    return {
      decision: 'cancel',
      remember: false
    }
  }

  return {
    decision: result.response === 1 ? 'quit' : 'minimize-to-tray',
    remember: result.checkboxChecked
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showPrimaryWindow?.())
  app.whenReady().then(bootstrapMainProcess)
}

app.on('will-quit', () => {
  try {
    globalShortcut.unregisterAll()
  } catch {
    // Ignore global shortcut cleanup errors during shutdown
  }
})

app.on('before-quit', () => {
  isQuitting = true
  activeDesktopApiProtocol?.invalidateSessionRequests()
  activeDesktopApiProtocol = null
  activeTrayController?.destroy()
  activeTrayController = null
  flushLive2DPetState()
  live2DPetStateStore?.dispose()
  activeDesktopEnvironmentService?.dispose()
  activeDesktopEnvironmentService = null
  activeScreenObservationPort?.dispose()
  activeScreenObservationPort = null
})

function tryParseUrlOrigin(value: string): string | null {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

app.on('window-all-closed', () => {
  if (isQuitting) app.quit()
})

function flushLive2DPetState(): void {
  try {
    live2DPetStateStore?.flush()
  } catch (error) {
    console.warn('[Live2D pet state] failed to flush state during quit', error)
  }
}

function collectSelfMediaSourceIds(
  mainWindowController: MainWindowController,
  live2DPetWindowController: Live2DPetWindowController
): string[] {
  return [mainWindowController, live2DPetWindowController]
    .map((controller) => controller.getWindow())
    .filter((window): window is BrowserWindow => !!window)
    .filter((window) => !window.webContents.isDestroyed())
    .map((window) => window.getMediaSourceId())
    .filter((id) => id.length > 0)
}
