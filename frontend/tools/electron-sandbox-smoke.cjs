/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/no-require-imports */

const assert = require('node:assert/strict')
const { existsSync, readdirSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, BrowserWindow, desktopCapturer, ipcMain, screen } = require('electron')

const ROOT = join(__dirname, '..')
const PRELOAD_PATH = join(ROOT, 'out', 'preload', 'index.js')
const RENDERER_DIR = join(ROOT, 'out', 'renderer')
const RENDERER_PATH = join(RENDERER_DIR, 'index.html')
const CUBISM_CORE_PATH = join(RENDERER_DIR, 'Core', 'cubism4', 'live2dcubismcore.min.js')
const LIVE2D_DIR = join(RENDERER_DIR, 'live2d')
const REQUIRE_LIVE2D = process.argv.includes('--require-live2d')
const TIMEOUT_MS = 60000

const CHANNELS = {
  chatStreamReportReadyState: 'chat-stream:report-ready-state',
  chatStreamGetReadyState: 'chat-stream:get-ready-state',
  chatStreamReportStatus: 'chat-stream:report-status',
  chatStreamGetStatus: 'chat-stream:get-status',
  completeStartup: 'main-window:complete-startup',
  getMainWindowState: 'main-window:get-state',
  getPetSettings: 'live2d-pet:get-settings',
  setPetGravityEnabled: 'live2d-pet:set-gravity-enabled',
  getPetContext: 'live2d-pet:get-context',
  getPetRendererPreferences: 'live2d-pet:get-renderer-preferences',
  setPetRendererPreferences: 'live2d-pet:set-renderer-preferences',
  captureAllowedWindow: 'screen-observation:capture-allowed-window',
  captureAndDiff: 'screen-observation:capture-and-diff',
  getCapturePermissionStatus: 'screen-observation:get-capture-permission-status',
  clearScreenObservationGrants: 'screen-observation:clear-session-grants',
  reportChatActivity: 'screen-observation:report-chat-activity',
  getScreenObservationPaused: 'screen-observation:get-paused',
  setScreenObservationPaused: 'screen-observation:set-paused',
  dragStart: 'live2d-pet:drag-start',
  dragMove: 'live2d-pet:drag-move',
  dragEnd: 'live2d-pet:drag-end',
  command: 'live2d-pet:command',
  openMainChat: 'live2d-pet:open-main-chat'
}

const LIVE2D_CONTEXT = {
  characterId: null,
  modelId: 'default',
  emotion: 'calm'
}

const LIVE2D_COMMAND = {
  type: 'select-character',
  characterId: 1,
  modelId: 'example-char',
  emotion: 'happy'
}

const DEFAULT_RENDERER_PREFERENCES = {
  rendererMode: 'auto',
  defaultPixelStyle: 'cat',
  pixelStyleOverride: null,
  preferredLive2DModelId: null
}

const windows = new Map()
const senderIds = new Map()
const dragEvents = []
const checks = []
const skipped = []
let dragState = null
let live2dContext = { ...LIVE2D_CONTEXT }
let rendererPreferences = { ...DEFAULT_RENDERER_PREFERENCES }
let mainChatStreamReady = false
let mainChatStreamStatus = 'closed'
let screenObservationPaused = false
let gravityEnabled = false

app.enableSandbox()

app
  .whenReady()
  .then(run)
  .then(() => {
    console.log(
      'ELECTRON_SANDBOX_SMOKE_RESULT=' + JSON.stringify({ passed: true, checks, skipped })
    )
  })
  .catch((error) => {
    process.exitCode = 1
    console.error('ELECTRON_SANDBOX_SMOKE_FAILED')
    console.error(JSON.stringify({ passed: false, checks, skipped }))
    console.error(error)
  })
  .finally(() => {
    const exitCode = process.exitCode || 0
    for (const window of windows.values()) {
      if (!window.isDestroyed()) window.destroy()
    }
    app.exit(exitCode)
  })

async function run() {
  const live2dAssets = detectLive2DAssets()
  if (
    REQUIRE_LIVE2D &&
    (!live2dAssets.hasCubismCore || live2dAssets.installedModelIds.length === 0)
  ) {
    throw new Error(
      `--require-live2d requires both Core/cubism4/live2dcubismcore.min.js (present=${live2dAssets.hasCubismCore}) ` +
        `and at least one out/renderer/live2d/<model-id>/manifest.json (found=${live2dAssets.installedModelIds.length})`
    )
  }

  assertSandboxCompatiblePreloadBundle()
  registerIpc()

  for (const mode of ['startup', 'main', 'live2d-pet']) {
    windows.set(mode, await createSmokeWindow(mode))
  }

  await verifyWindowSecurity()
  await verifyPreloadAndWindowIpc()
  await verifyCrossWindowIpc()
  await verifyScreenCapture()
  await verifyDrag()
  await verifyCubismAndPixi(live2dAssets)
}

function detectLive2DAssets() {
  return {
    hasCubismCore: existsSync(CUBISM_CORE_PATH),
    installedModelIds: discoverInstalledModelIds(LIVE2D_DIR)
  }
}

function discoverInstalledModelIds(live2dDir) {
  if (!existsSync(live2dDir)) return []
  return readdirSync(live2dDir, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(join(live2dDir, entry.name, 'manifest.json'))
    )
    .map((entry) => entry.name)
    .sort()
}

function assertSandboxCompatiblePreloadBundle() {
  const source = readFileSync(PRELOAD_PATH, 'utf8')
  const requiredModules = [...source.matchAll(/require\((['"])([^'"]+)\1\)/g)].map(
    (match) => match[2]
  )

  assert.deepEqual([...new Set(requiredModules)], ['electron'])
  checks.push('sandboxed-production-preload-bundle')
}

function registerIpc() {
  ipcMain.handle(CHANNELS.chatStreamGetReadyState, () => ({ ready: mainChatStreamReady }))
  ipcMain.on(CHANNELS.chatStreamReportReadyState, (_event, ready) => {
    mainChatStreamReady = Boolean(ready)
    mainChatStreamStatus = mainChatStreamReady ? 'open' : 'closed'
  })
  ipcMain.handle(CHANNELS.chatStreamGetStatus, () => mainChatStreamStatus)
  ipcMain.on(CHANNELS.chatStreamReportStatus, (_event, status) => {
    mainChatStreamStatus = typeof status === 'string' ? status : 'closed'
    mainChatStreamReady = mainChatStreamStatus === 'open'
  })
  ipcMain.handle(CHANNELS.completeStartup, (event) => {
    senderIds.set('startup', event.sender.id)
  })
  ipcMain.handle(CHANNELS.getMainWindowState, (event) => {
    senderIds.set('main', event.sender.id)
    return { maximized: false }
  })
  ipcMain.handle(CHANNELS.getPetSettings, (event) => {
    senderIds.set('live2d-pet', event.sender.id)
    return { visible: true, alwaysOnTop: true, gravityEnabled, scaleMultiplier: 1 }
  })
  ipcMain.handle(CHANNELS.setPetGravityEnabled, (_event, enabled) => {
    gravityEnabled = Boolean(enabled)
    const petWindow = windows.get('live2d-pet')
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send(CHANNELS.command, {
        type: 'set-gravity-enabled',
        enabled: gravityEnabled
      })
    }
    return { visible: true, alwaysOnTop: true, gravityEnabled, scaleMultiplier: 1 }
  })
  ipcMain.handle(CHANNELS.getPetContext, () => ({ ...live2dContext }))
  ipcMain.handle(CHANNELS.getPetRendererPreferences, () => ({ ...rendererPreferences }))
  ipcMain.handle(CHANNELS.setPetRendererPreferences, (_event, patch) => {
    rendererPreferences = {
      ...rendererPreferences,
      ...patch
    }
    const petWindow = windows.get('live2d-pet')
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send(CHANNELS.command, {
        type: 'set-renderer-preference',
        preferences: { ...rendererPreferences }
      })
    }
    return { ...rendererPreferences }
  })
  ipcMain.handle(CHANNELS.captureAllowedWindow, async (event) => {
    senderIds.set('capture', event.sender.id)
    return captureSmokeImage()
  })
  ipcMain.handle(CHANNELS.captureAndDiff, async (event) => {
    senderIds.set('capture-and-diff', event.sender.id)
    return captureSmokeDiffFrame()
  })
  ipcMain.handle(CHANNELS.getCapturePermissionStatus, () => ({
    granted: true,
    platform: process.platform,
    canOpenSettings: process.platform === 'darwin'
  }))
  ipcMain.handle(CHANNELS.clearScreenObservationGrants, () => undefined)
  ipcMain.on(CHANNELS.reportChatActivity, () => undefined)
  ipcMain.handle(CHANNELS.getScreenObservationPaused, () => screenObservationPaused)
  ipcMain.handle(CHANNELS.setScreenObservationPaused, (_event, paused) => {
    screenObservationPaused = Boolean(paused)
    return screenObservationPaused
  })
  ipcMain.on(CHANNELS.openMainChat, (_event, anchor) => {
    const mainWindow = windows.get('main')
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(CHANNELS.openMainChat, anchor)
    }
  })

  ipcMain.on(CHANNELS.command, (_event, command) => {
    if (command.type === 'select-character') {
      live2dContext = {
        characterId: command.characterId,
        modelId: command.modelId,
        emotion: command.emotion
      }
    } else if (command.type === 'set-renderer-preference') {
      rendererPreferences = {
        ...rendererPreferences,
        ...command.preferences
      }
    } else if (live2dContext.characterId === command.characterId) {
      live2dContext = {
        ...live2dContext,
        modelId: command.modelId
      }
    }
    const petWindow = windows.get('live2d-pet')
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send(CHANNELS.command, command)
    }
  })

  ipcMain.on(CHANNELS.dragStart, (event, point) => {
    const window = windows.get('live2d-pet')
    assert.equal(event.sender.id, window.webContents.id)
    dragEvents.push({ channel: CHANNELS.dragStart, point })
    dragState = {
      point,
      position: window.getPosition()
    }
  })
  ipcMain.on(CHANNELS.dragMove, (event, point) => {
    const window = windows.get('live2d-pet')
    assert.equal(event.sender.id, window.webContents.id)
    dragEvents.push({ channel: CHANNELS.dragMove, point })
    if (!dragState) return
    window.setPosition(
      dragState.position[0] + point.screenX - dragState.point.screenX,
      dragState.position[1] + point.screenY - dragState.point.screenY
    )
  })
  ipcMain.on(CHANNELS.dragEnd, (event) => {
    const window = windows.get('live2d-pet')
    assert.equal(event.sender.id, window.webContents.id)
    dragEvents.push({ channel: CHANNELS.dragEnd })
    dragState = null
  })
}

async function createSmokeWindow(mode) {
  const window = new BrowserWindow({
    width: 360,
    height: 520,
    x: 200,
    y: 200,
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })
  const html = encodeURIComponent(
    '<!doctype html><html><body><main data-window="' + mode + '"></main></body></html>'
  )
  await window.loadURL('data:text/html;charset=utf-8,' + html)
  return window
}

async function verifyWindowSecurity() {
  for (const [mode, window] of windows) {
    const preferences = window.webContents.getLastWebPreferences()
    assert.equal(preferences.contextIsolation, true, mode + ' contextIsolation')
    assert.equal(preferences.nodeIntegration, false, mode + ' nodeIntegration')
    assert.equal(preferences.sandbox, true, mode + ' sandbox')

    const globals = await window.webContents.executeJavaScript(
      '({ platform: window.api && window.api.platform, requireType: typeof require, processType: typeof process })'
    )
    assert.equal(typeof globals.platform, 'string', mode + ' preload platform')
    assert.equal(globals.requireType, 'undefined', mode + ' renderer require')
    assert.equal(globals.processType, 'undefined', mode + ' renderer process')
  }
  checks.push('three-window-web-preferences')
}

async function verifyPreloadAndWindowIpc() {
  const startupWindow = windows.get('startup')
  const mainWindow = windows.get('main')
  const petWindow = windows.get('live2d-pet')

  await startupWindow.webContents.executeJavaScript('window.api.mainWindow.completeStartup()')
  const mainState = await mainWindow.webContents.executeJavaScript(
    'window.api.mainWindow.getState()'
  )
  const petSettings = await petWindow.webContents.executeJavaScript(
    'window.api.live2dPet.getSettings()'
  )
  const initialPrefs = await petWindow.webContents.executeJavaScript(
    'window.api.live2dPet.getRendererPreferences()'
  )
  const updatedPrefs = await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.setRendererPreferences({ defaultPixelStyle: "dog" })'
  )
  const resetPrefs = await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.setRendererPreferences({ defaultPixelStyle: "cat" })'
  )

  const enabledGravity = await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.setGravityEnabled(true)'
  )
  const disabledGravity = await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.setGravityEnabled(false)'
  )

  assert.deepEqual(mainState, { maximized: false })
  assert.deepEqual(petSettings, {
    visible: true,
    alwaysOnTop: true,
    gravityEnabled: false,
    scaleMultiplier: 1
  })
  assert.equal(enabledGravity.gravityEnabled, true)
  assert.equal(disabledGravity.gravityEnabled, false)
  assert.deepEqual(initialPrefs, DEFAULT_RENDERER_PREFERENCES)
  assert.equal(updatedPrefs.defaultPixelStyle, 'dog')
  assert.equal(resetPrefs.defaultPixelStyle, 'cat')
  assert.equal(senderIds.get('startup'), startupWindow.webContents.id)
  assert.equal(senderIds.get('main'), mainWindow.webContents.id)
  assert.equal(senderIds.get('live2d-pet'), petWindow.webContents.id)
  assert.equal(new Set(senderIds.values()).size, 3)
  checks.push('preload-and-window-specific-ipc')
}

async function verifyCrossWindowIpc() {
  const mainWindow = windows.get('main')
  const petWindow = windows.get('live2d-pet')

  await petWindow.webContents.executeJavaScript(
    'window.__sandboxSmokeCommand = null; window.api.live2dPet.onCommand(function (value) { window.__sandboxSmokeCommand = value }); true'
  )
  await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.sendCommand(' + JSON.stringify(LIVE2D_COMMAND) + '); true'
  )
  const received = await waitForRendererValue(
    petWindow,
    'window.__sandboxSmokeCommand',
    (value) => value && value.type === LIVE2D_COMMAND.type
  )
  const context = await petWindow.webContents.executeJavaScript('window.api.live2dPet.getContext()')

  assert.deepEqual(received, LIVE2D_COMMAND)
  assert.deepEqual(context, {
    characterId: LIVE2D_COMMAND.characterId,
    modelId: LIVE2D_COMMAND.modelId,
    emotion: LIVE2D_COMMAND.emotion
  })

  await mainWindow.webContents.executeJavaScript(
    'window.api.chatStream.reportReadyState(true); true'
  )
  const streamReady = await petWindow.webContents.executeJavaScript(
    'window.api.chatStream.getReadyState()'
  )
  assert.deepEqual(streamReady, { ready: true })

  const sampleAnchor = {
    characterId: 1,
    proactiveMessageId: 42,
    observationId: 'obs_smoke_1',
    interactionId: 'int_smoke_1',
    bubbleText: '这段报错我刚好看到啦'
  }
  await mainWindow.webContents.executeJavaScript(
    'window.__sandboxSmokeAnchor = null; window.api.live2dPet.onOpenMainChat(function (value) { window.__sandboxSmokeAnchor = value }); true'
  )
  await petWindow.webContents.executeJavaScript(
    'window.api.live2dPet.openMainChat(' + JSON.stringify(sampleAnchor) + '); true'
  )
  const receivedAnchor = await waitForRendererValue(
    mainWindow,
    'window.__sandboxSmokeAnchor',
    (value) => value && value.observationId === sampleAnchor.observationId
  )
  assert.deepEqual(receivedAnchor, sampleAnchor)
  checks.push('multi-window-ipc-round-trip')
}

async function verifyScreenCapture() {
  const mainWindow = windows.get('main')
  const result = await mainWindow.webContents.executeJavaScript(
    'window.api.screenObservation.captureAllowedWindow().then(function (value) {' +
      ' return {' +
      ' kind: value.kind,' +
      ' dataUrlPrefix: value.dataUrl.slice(0, 22),' +
      ' width: value.width,' +
      ' height: value.height,' +
      ' sourceName: value.sourceName,' +
      ' capturedAt: value.capturedAt' +
      ' }' +
      '})'
  )

  assert.equal(result.kind, 'captured')
  assert.equal(result.dataUrlPrefix, 'data:image/png;base64,')
  assert.ok(result.width > 0)
  assert.ok(result.height > 0)
  assert.equal(typeof result.sourceName, 'string')
  assert.ok(Number.isFinite(Date.parse(result.capturedAt)))
  assert.equal(senderIds.get('capture'), mainWindow.webContents.id)
  const diffResult = await mainWindow.webContents.executeJavaScript(
    'window.api.screenObservation.captureAndDiff().then(async function (value) {' +
      ' if (value.kind !== "ready") return { kind: value.kind };' +
      ' const copy = new Uint8Array(value.currentFrame.bytes.byteLength);' +
      ' copy.set(value.currentFrame.bytes);' +
      ' const bitmap = await createImageBitmap(new Blob([copy], { type: "image/png" }));' +
      ' const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);' +
      ' const ctx = canvas.getContext("2d");' +
      ' ctx.drawImage(bitmap, 0, 0);' +
      ' bitmap.close();' +
      ' const webp = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 });' +
      ' return {' +
      ' kind: value.kind,' +
      ' pixelFormat: value.currentFrame.pixelFormat,' +
      ' pngBytes: value.currentFrame.bytes.byteLength,' +
      ' webpType: webp.type,' +
      ' webpBytes: webp.size,' +
      ' width: value.currentFrame.width,' +
      ' height: value.currentFrame.height' +
      ' };' +
      '})'
  )
  assert.equal(diffResult.kind, 'ready')
  assert.equal(diffResult.pixelFormat, 'png')
  assert.ok(diffResult.pngBytes > 0)
  assert.equal(diffResult.webpType, 'image/webp')
  assert.ok(diffResult.webpBytes > 0 && diffResult.webpBytes <= 350 * 1024)
  assert.ok(diffResult.width > 0 && diffResult.width <= 1280)
  assert.ok(diffResult.height > 0 && diffResult.height <= 720)
  assert.equal(senderIds.get('capture-and-diff'), mainWindow.webContents.id)
  checks.push('screen-capture-through-preload-ipc')
}

async function verifyDrag() {
  const petWindow = windows.get('live2d-pet')
  const initialPosition = petWindow.getPosition()

  await petWindow.webContents.executeJavaScript(
    'window.api.live2dPet.startDrag({ screenX: 100, screenY: 100 });' +
      'window.api.live2dPet.moveDrag({ screenX: 140, screenY: 125 });' +
      'window.api.live2dPet.endDrag(); true'
  )
  await waitUntil(() => dragEvents.length === 3)

  assert.deepEqual(
    dragEvents.map((event) => event.channel),
    [CHANNELS.dragStart, CHANNELS.dragMove, CHANNELS.dragEnd]
  )
  assert.deepEqual(petWindow.getPosition(), [initialPosition[0] + 40, initialPosition[1] + 25])
  checks.push('main-process-window-drag-ipc')
}

async function verifyCubismAndPixi({ hasCubismCore, installedModelIds }) {
  const petWindow = windows.get('live2d-pet')
  const pageErrors = []
  const onPageError = (error) => {
    pageErrors.push(error && error.message ? error.message : String(error))
  }
  petWindow.webContents.on('pageerror', onPageError)

  try {
    // 1. Verify default Pixel Pet renderer mounts cleanly with modelId='default' and zero Cubism Core
    live2dContext = { ...LIVE2D_CONTEXT }
    rendererPreferences = { ...DEFAULT_RENDERER_PREFERENCES }
    await petWindow.loadFile(RENDERER_PATH, { query: { window: 'live2d-pet' } })

    const pixelRuntime = await waitForRendererValue(
      petWindow,
      '(function () {' +
        ' const datasetWindow = document.documentElement.dataset.window;' +
        ' const page = document.querySelector(".live2d-pet-page");' +
        ' const hitLayer = document.querySelector(".pet-hit-layer");' +
        ' const stage = document.querySelector(".pixel-pet-stage");' +
        ' const canvas = document.querySelector(".pixel-pet-stage canvas");' +
        ' if (datasetWindow !== "live2d-pet" || !page || !hitLayer || !stage || !canvas) return null;' +
        ' return {' +
        ' datasetWindow: datasetWindow,' +
        ' hasPage: Boolean(page),' +
        ' hasHitLayer: Boolean(hitLayer),' +
        ' canvasWidth: canvas.width,' +
        ' canvasHeight: canvas.height,' +
        ' live2dStageExists: document.querySelector(".live2d-stage") !== null,' +
        ' cubismCoreType: typeof window.Live2DCubismCore' +
        ' };' +
        '})()',
      (value) => value && value.canvasWidth > 0 && value.canvasHeight > 0
    )

    assert.equal(pixelRuntime.datasetWindow, 'live2d-pet')
    assert.equal(pixelRuntime.hasPage, true)
    assert.equal(pixelRuntime.hasHitLayer, true)
    assert.ok(pixelRuntime.canvasWidth > 0)
    assert.ok(pixelRuntime.canvasHeight > 0)
    assert.equal(pixelRuntime.live2dStageExists, false)
    assert.equal(pixelRuntime.cubismCoreType, 'undefined')
    assert.deepEqual(pageErrors, [])
    checks.push('default-pixel-pet-production-renderer')

    // 2. Preserve --require-live2d verification when local Cubism 4 Core and model manifests are present
    if (hasCubismCore && installedModelIds.length > 0) {
      live2dContext = {
        ...live2dContext,
        modelId: installedModelIds[0]
      }
      await petWindow.loadFile(RENDERER_PATH, { query: { window: 'live2d-pet' } })

      const runtime = await waitForRendererValue(
        petWindow,
        '(function () {' +
          ' const stage = document.querySelector(".live2d-stage");' +
          ' const canvas = document.querySelector(".live2d-canvas-host canvas");' +
          ' const core = window.Live2DCubismCore;' +
          ' const pixi = window.PIXI;' +
          ' if (!stage || stage.classList.contains("loading") || !canvas || !core || !pixi) return null;' +
          ' return {' +
          ' coreVersion: core.Version.csmGetVersion(),' +
          ' pixiVersion: pixi.VERSION,' +
          ' canvasWidth: canvas.width,' +
          ' canvasHeight: canvas.height' +
          ' };' +
          '})()',
        (value) => value && value.canvasWidth > 0 && value.canvasHeight > 0
      )

      assert.equal(runtime.coreVersion >>> 24, 4)
      assert.match(runtime.pixiVersion, /^6\.5\./)
      assert.ok(runtime.canvasWidth > 0)
      assert.ok(runtime.canvasHeight > 0)
      assert.deepEqual(pageErrors, [])
      checks.push('cubism4-pixi-production-renderer')
      return
    }

    skipped.push('cubism4-pixi-production-renderer')
    console.log(
      '[smoke] skipped cubism4-pixi-production-renderer: Live2D Cubism Core or model manifests not installed'
    )
  } finally {
    petWindow.webContents.removeListener('pageerror', onPageError)
  }
}

async function captureSmokeDiffFrame() {
  const display = screen.getPrimaryDisplay()
  const width = Math.max(1, Math.round(display.size.width * display.scaleFactor))
  const height = Math.max(1, Math.round(display.size.height * display.scaleFactor))
  const scale = Math.min(1, 1280 / width, 720 / height)
  const thumbnailSize = {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  }
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize,
    fetchWindowIcons: false
  })
  const source = sources.find((item) => item.display_id === String(display.id))

  assert.ok(source, 'primary display capture-and-diff source')
  assert.equal(source.thumbnail.isEmpty(), false)
  const size = source.thumbnail.getSize()
  const pngBuffer = source.thumbnail.toPNG()
  return {
    kind: 'ready',
    captureSessionId: 'smoke-session',
    sourceName: source.name,
    appName: 'SmokeScreen',
    currentFrame: {
      pixelFormat: 'png',
      bytes: new Uint8Array(pngBuffer.buffer, pngBuffer.byteOffset, pngBuffer.byteLength),
      width: size.width,
      height: size.height,
      capturedAt: new Date().toISOString()
    },
    anchorFrame: null,
    anchorObservationId: null,
    diffMetrics: {
      dhashFingerprint: 'dhash256-v1:' + '0'.repeat(64),
      hashSimilarity: null,
      changedPixelRatio: null,
      maxBlockChangedRatio: null,
      localChangeLevel: 'initial',
      localSuppressedCount: 0,
      contextSwitched: false,
      dwellMs: 8000
    }
  }
}

async function captureSmokeImage() {
  const display = screen.getPrimaryDisplay()
  const width = Math.max(1, Math.round(display.size.width * display.scaleFactor))
  const height = Math.max(1, Math.round(display.size.height * display.scaleFactor))
  const scale = Math.min(1, 1920 / width, 1080 / height)
  const thumbnailSize = {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  }
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize,
    fetchWindowIcons: false
  })
  const source = sources.find((item) => item.display_id === String(display.id))

  assert.ok(source, 'primary display capture source')
  assert.equal(source.thumbnail.isEmpty(), false)
  const size = source.thumbnail.getSize()
  return {
    kind: 'captured',
    dataUrl: source.thumbnail.toDataURL(),
    width: size.width,
    height: size.height,
    sourceName: source.name,
    capturedAt: new Date().toISOString()
  }
}

async function waitForRendererValue(window, expression, predicate) {
  let latest = null
  await waitUntil(async () => {
    latest = await window.webContents.executeJavaScript(expression)
    return predicate(latest)
  })
  return latest
}

async function waitUntil(predicate) {
  const deadline = Date.now() + TIMEOUT_MS
  let lastError = null

  while (Date.now() < deadline) {
    try {
      if (await predicate()) return
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }

  if (lastError) throw lastError
  throw new Error('sandbox smoke timed out after ' + TIMEOUT_MS + ' ms')
}
