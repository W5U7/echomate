const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const http = require('node:http')
const { join } = require('node:path')
const zlib = require('node:zlib')
const esbuild = require('esbuild')
const {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  net,
  protocol,
  screen,
  session
} = require('electron')

const ROOT = join(__dirname, '..')
const PRELOAD_PATH = join(ROOT, 'out', 'preload', 'index.js')
const RENDERER_DIR = join(ROOT, 'out', 'renderer')
const RENDERER_PATH = join(RENDERER_DIR, 'index.html')
const TIMEOUT_MS = 60000
const GLOBAL_TIMEOUT_MS = TIMEOUT_MS * 2
const SCREEN_WEBP_BUDGET_BYTES = 350 * 1024

function loadSharedContracts() {
  const bundled = esbuild.buildSync({
    stdin: {
      contents: [
        "export { IPC_CHANNELS } from './src/shared/electronIpcContract.ts'",
        "export { DEFAULT_PET_RENDERER_PREFERENCES } from './src/shared/petRendererContract.ts'"
      ].join('\n'),
      resolveDir: ROOT,
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false
  })
  const mod = { exports: {} }
  const runner = new Function('require', 'module', 'exports', bundled.outputFiles[0].text)
  runner(require, mod, mod.exports)
  return mod.exports
}

const { IPC_CHANNELS, DEFAULT_PET_RENDERER_PREFERENCES } = loadSharedContracts()

const CHANNELS = {
  getServerOrigin: IPC_CHANNELS.serverConfig.getOrigin,
  chatStreamEvent: IPC_CHANNELS.chatStream.event,
  chatStreamReportStatus: IPC_CHANNELS.chatStream.status,
  chatStreamGetStatus: IPC_CHANNELS.chatStream.getStatus,
  completeStartup: IPC_CHANNELS.mainWindow.completeStartup,
  getMainWindowState: IPC_CHANNELS.mainWindow.getState,
  getPetSyncSnapshot: IPC_CHANNELS.live2dPet.getSyncSnapshot,
  setPetGravityEnabled: IPC_CHANNELS.live2dPet.setGravityEnabled,
  setPetWindowPerchEnabled: IPC_CHANNELS.live2dPet.setWindowPerchEnabled,
  setPetWorkRhythmEnabled: IPC_CHANNELS.live2dPet.setWorkRhythmEnabled,
  setPetRendererPreferences: IPC_CHANNELS.live2dPet.setRendererPreferences,
  captureAndDiff: IPC_CHANNELS.screenObservation.captureAndDiff,
  clearScreenObservationGrants: IPC_CHANNELS.screenObservation.clearSessionGrants,
  reportChatActivity: IPC_CHANNELS.screenObservation.reportChatActivity,
  setScreenObservationPaused: IPC_CHANNELS.screenObservation.setPaused,
  dragStart: IPC_CHANNELS.live2dPet.dragStart,
  dragMove: IPC_CHANNELS.live2dPet.dragMove,
  dragEnd: IPC_CHANNELS.live2dPet.dragEnd,
  command: IPC_CHANNELS.live2dPet.command,
  openMainChat: IPC_CHANNELS.live2dPet.openMainChat
}

const LIVE2D_CONTEXT = {
  characterId: null,
  modelId: 'default',
  emotion: 'calm'
}

const LIVE2D_COMMAND = {
  type: 'select-character',
  characterId: 1,
  modelId: 'pixel-cat',
  emotion: 'happy'
}

const DEFAULT_RENDERER_PREFERENCES = { ...DEFAULT_PET_RENDERER_PREFERENCES }

const windows = new Map()
const senderIds = new Map()
const dragEvents = []
const checks = []
const skipped = []
let dragState = null
let live2dContext = { ...LIVE2D_CONTEXT }
let rendererPreferences = { ...DEFAULT_RENDERER_PREFERENCES }
let mainChatStreamStatus = 'closed'
let screenObservationPaused = false
let gravityEnabled = false
let windowPerchEnabled = true
let workRhythmEnabled = true
let activeDesktopApiProtocolHandler = null

app.enableSandbox()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'echomate-api',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

const globalWatchdog = setTimeout(() => {
  console.error('ELECTRON_SANDBOX_SMOKE_FAILED')
  console.error(JSON.stringify({ passed: false, checks, skipped }))
  console.error(new Error('sandbox smoke exceeded global timeout of ' + GLOBAL_TIMEOUT_MS + ' ms'))
  for (const window of windows.values()) {
    if (!window.isDestroyed()) window.destroy()
  }
  app.exit(1)
}, GLOBAL_TIMEOUT_MS)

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
    clearTimeout(globalWatchdog)
    const exitCode = process.exitCode || 0
    for (const window of windows.values()) {
      if (!window.isDestroyed()) window.destroy()
    }
    app.exit(exitCode)
  })

async function run() {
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
  await verifyPixelPetRenderer()
  await verifyDesktopApiProtocol()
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
  protocol.handle('echomate-api', (request) => {
    if (!activeDesktopApiProtocolHandler) {
      return Response.error()
    }
    return activeDesktopApiProtocolHandler(request)
  })
  ipcMain.handle(IPC_CHANNELS.auth.getGeneration, () => 0)
  ipcMain.handle(CHANNELS.getServerOrigin, () => 'http://localhost:8000')
  ipcMain.handle(CHANNELS.chatStreamGetStatus, () => mainChatStreamStatus)
  ipcMain.on(CHANNELS.chatStreamReportStatus, (_event, status) => {
    mainChatStreamStatus = typeof status === 'string' ? status : 'closed'
  })
  ipcMain.handle(CHANNELS.completeStartup, (event) => {
    senderIds.set('startup', event.sender.id)
  })
  ipcMain.handle(CHANNELS.getMainWindowState, (event) => {
    senderIds.set('main', event.sender.id)
    return { maximized: false }
  })
  ipcMain.handle(CHANNELS.getPetSyncSnapshot, (event) => {
    senderIds.set('live2d-pet', event.sender.id)
    return {
      visible: true,
      alwaysOnTop: true,
      gravityEnabled,
      windowPerchEnabled,
      workRhythmEnabled,
      scaleMultiplier: 1,
      context: { ...live2dContext },
      rendererPreferences: { ...rendererPreferences },
      screenObservationPaused
    }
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
    return {
      visible: true,
      alwaysOnTop: true,
      gravityEnabled,
      windowPerchEnabled,
      workRhythmEnabled,
      scaleMultiplier: 1
    }
  })
  ipcMain.handle(CHANNELS.setPetWindowPerchEnabled, (_event, enabled) => {
    windowPerchEnabled = Boolean(enabled)
    return {
      visible: true,
      alwaysOnTop: true,
      gravityEnabled,
      windowPerchEnabled,
      workRhythmEnabled,
      scaleMultiplier: 1
    }
  })
  ipcMain.handle(CHANNELS.setPetWorkRhythmEnabled, (_event, enabled) => {
    workRhythmEnabled = Boolean(enabled)
    return {
      visible: true,
      alwaysOnTop: true,
      gravityEnabled,
      windowPerchEnabled,
      workRhythmEnabled,
      scaleMultiplier: 1
    }
  })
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
  ipcMain.handle(CHANNELS.captureAndDiff, async (event) => {
    senderIds.set('capture-and-diff', event.sender.id)
    return captureSmokeDiffFrame()
  })
  ipcMain.handle(CHANNELS.clearScreenObservationGrants, () => undefined)
  ipcMain.on(CHANNELS.reportChatActivity, () => undefined)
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
  const petSnapshot = await petWindow.webContents.executeJavaScript(
    'window.api.live2dPet.getSyncSnapshot()'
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
  const disabledPerch = await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.setWindowPerchEnabled(false)'
  )
  const enabledPerch = await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.setWindowPerchEnabled(true)'
  )
  const disabledRhythm = await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.setWorkRhythmEnabled(false)'
  )
  const enabledRhythm = await mainWindow.webContents.executeJavaScript(
    'window.api.live2dPet.setWorkRhythmEnabled(true)'
  )

  const serverOrigin = await mainWindow.webContents.executeJavaScript(
    'window.api.serverConfig.getOrigin()'
  )
  assert.equal(serverOrigin, 'http://localhost:8000')
  assert.deepEqual(mainState, { maximized: false })
  assert.deepEqual(
    {
      visible: petSnapshot.visible,
      alwaysOnTop: petSnapshot.alwaysOnTop,
      gravityEnabled: petSnapshot.gravityEnabled,
      windowPerchEnabled: petSnapshot.windowPerchEnabled,
      workRhythmEnabled: petSnapshot.workRhythmEnabled,
      scaleMultiplier: petSnapshot.scaleMultiplier
    },
    {
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1
    }
  )
  assert.equal(enabledGravity.gravityEnabled, true)
  assert.equal(disabledGravity.gravityEnabled, false)
  assert.equal(disabledPerch.windowPerchEnabled, false)
  assert.equal(enabledPerch.windowPerchEnabled, true)
  assert.equal(disabledRhythm.workRhythmEnabled, false)
  assert.equal(enabledRhythm.workRhythmEnabled, true)
  assert.deepEqual(petSnapshot.rendererPreferences, DEFAULT_RENDERER_PREFERENCES)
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
  const snapshot = await petWindow.webContents.executeJavaScript(
    'window.api.live2dPet.getSyncSnapshot()'
  )
  const context = snapshot.context

  assert.deepEqual(received, LIVE2D_COMMAND)
  assert.deepEqual(context, {
    characterId: LIVE2D_COMMAND.characterId,
    modelId: LIVE2D_COMMAND.modelId,
    emotion: LIVE2D_COMMAND.emotion
  })

  await mainWindow.webContents.executeJavaScript('window.api.chatStream.reportStatus("open"); true')
  const streamStatus = await petWindow.webContents.executeJavaScript(
    'window.api.chatStream.getStatus()'
  )
  assert.equal(streamStatus, 'open')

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
  const petWindow = windows.get('live2d-pet')
  const diffResult = await petWindow.webContents.executeJavaScript(
    'window.api.screenObservation.captureAndDiff().then(async function (value) {' +
      ' if (value.kind !== "ready") return { kind: value.kind };' +
      ' const copy = new Uint8Array(value.currentFrame.bytes.byteLength);' +
      ' copy.set(value.currentFrame.bytes);' +
      ' const bitmap = await createImageBitmap(new Blob([copy], { type: "image/png" }));' +
      ' const budget = ' +
      SCREEN_WEBP_BUDGET_BYTES +
      ';' +
      ' let webp = null;' +
      ' const attempts = [' +
      '   { scale: 1, quality: 0.85 },' +
      '   { scale: 1, quality: 0.72 },' +
      '   { scale: 1, quality: 0.58 },' +
      '   { scale: 0.75, quality: 0.55 },' +
      '   { scale: 0.5, quality: 0.5 }' +
      ' ];' +
      ' for (const attempt of attempts) {' +
      '   const w = Math.max(1, Math.round(bitmap.width * attempt.scale));' +
      '   const h = Math.max(1, Math.round(bitmap.height * attempt.scale));' +
      '   const canvas = new OffscreenCanvas(w, h);' +
      '   const ctx = canvas.getContext("2d");' +
      '   ctx.drawImage(bitmap, 0, 0, w, h);' +
      '   webp = await canvas.convertToBlob({ type: "image/webp", quality: attempt.quality });' +
      '   if (webp.size <= budget) break;' +
      ' }' +
      ' bitmap.close();' +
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
  assert.ok(diffResult.webpBytes > 0 && diffResult.webpBytes <= SCREEN_WEBP_BUDGET_BYTES)
  assert.ok(diffResult.width > 0 && diffResult.width <= 1280)
  assert.ok(diffResult.height > 0 && diffResult.height <= 720)
  assert.equal(senderIds.get('capture-and-diff'), petWindow.webContents.id)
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

async function verifyPixelPetRenderer() {
  const petWindow = windows.get('live2d-pet')
  const pageErrors = []
  const onPageError = (error) => {
    pageErrors.push(error && error.message ? error.message : String(error))
  }
  petWindow.webContents.on('pageerror', onPageError)

  try {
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
        ' canvasHeight: canvas.height' +
        ' };' +
        '})()',
      (value) => value && value.canvasWidth > 0 && value.canvasHeight > 0
    )

    assert.equal(pixelRuntime.datasetWindow, 'live2d-pet')
    assert.equal(pixelRuntime.hasPage, true)
    assert.equal(pixelRuntime.hasHitLayer, true)
    assert.ok(pixelRuntime.canvasWidth > 0)
    assert.ok(pixelRuntime.canvasHeight > 0)

    // Verify real Chromium rendered bounding boxes of bubble, close button, reaction badge,
    // try-on pill, and QuickReply HUD stay strictly inside visible workArea across overhangs
    petWindow.webContents.send(CHANNELS.command, {
      type: 'select-character',
      characterId: 1,
      modelId: 'pixel-cat',
      emotion: 'calm'
    })
    petWindow.webContents.send(CHANNELS.command, {
      type: 'set-renderer-preference',
      preferences: {
        defaultPixelStyle: 'cat',
        pixelStyleOverride: 'slime'
      }
    })
    petWindow.webContents.send(
      CHANNELS.chatStreamEvent,
      'pet_reaction',
      JSON.stringify({
        event_id: 'evt-smoke-inset-badge',
        ts: '2026-12-24T16:00:00Z',
        character_id: 1,
        interaction_id: 'int-smoke-inset-badge',
        emotion: 'happy',
        micro_action: 'cheer',
        duration_ms: 4000,
        display_target: 'live2d'
      })
    )

    const measureRect = (selector) =>
      waitForRendererValue(
        petWindow,
        '(function () {' +
          ' const el = document.querySelector(' +
          JSON.stringify(selector) +
          ');' +
          ' if (!el) return null;' +
          ' const r = el.getBoundingClientRect();' +
          ' if (r.width <= 0 || r.height <= 0) return null;' +
          ' return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, vw: window.innerWidth, vh: window.innerHeight };' +
          '})()',
        (v) => Boolean(v)
      )

    const assertInsideVisible = (rect, insets, label) => {
      const eps = 1
      assert.ok(
        rect.left >= insets.left - eps,
        `${label} left clipped: ${rect.left} < ${insets.left}`
      )
      assert.ok(
        rect.right <= rect.vw - insets.right + eps,
        `${label} right clipped: ${rect.right} > ${rect.vw - insets.right}`
      )
      assert.ok(rect.top >= insets.top - eps, `${label} top clipped: ${rect.top} < ${insets.top}`)
      assert.ok(
        rect.bottom <= rect.vh - insets.bottom + eps,
        `${label} bottom clipped: ${rect.bottom} > ${rect.vh - insets.bottom}`
      )
    }

    // 1. Left + taskbar overhang (108px left, 24px bottom)
    const leftInsets = { left: 108, right: 0, top: 0, bottom: 24 }
    petWindow.webContents.send(CHANNELS.command, {
      type: 'viewport-insets-update',
      insets: leftInsets
    })
    await new Promise((resolve) => setTimeout(resolve, 60))
    assertInsideVisible(await measureRect('.pet-tryon-pill'), leftInsets, 'tryon-pill-left')
    assertInsideVisible(await measureRect('.pet-reaction-badge'), leftInsets, 'reaction-badge-left')

    // 1b. Right + taskbar overhang (80px right, 24px bottom)
    const rightInsets = { left: 0, right: 80, top: 0, bottom: 24 }
    petWindow.webContents.send(CHANNELS.command, {
      type: 'viewport-insets-update',
      insets: rightInsets
    })
    await new Promise((resolve) => setTimeout(resolve, 60))
    assertInsideVisible(await measureRect('.pet-tryon-pill'), rightInsets, 'tryon-pill-right')
    assertInsideVisible(
      await measureRect('.pet-reaction-badge'),
      rightInsets,
      'reaction-badge-right'
    )

    // 2. Severe top + right overhang (280px top, 80px right) with proactive bubble & close button
    const topRightInsets = { left: 0, right: 80, top: 280, bottom: 0 }
    petWindow.webContents.send(CHANNELS.command, {
      type: 'viewport-insets-update',
      insets: topRightInsets
    })
    petWindow.webContents.send(
      CHANNELS.chatStreamEvent,
      'reply_done',
      JSON.stringify({
        event_id: 'evt-smoke-inset-bubble',
        ts: '2026-12-24T16:00:02Z',
        character_id: 1,
        conversation_id: 1,
        merge_history_id: 1,
        assistant_message_ids: [1001],
        assistant_messages: [
          {
            id: 1001,
            conversation_id: 1,
            sender_type: 2,
            content: '高处风景不错哦，气泡和关闭按钮也绝对不会被屏幕边缘切掉～',
            emotion: 'calm',
            created_at: '2026-12-24T16:00:02Z'
          }
        ],
        interaction_id: 'int-smoke-inset-bubble',
        bubble_text: '高处风景不错哦，气泡和关闭按钮也绝对不会被屏幕边缘切掉～',
        compact_text: '气泡不会裁切～',
        display_target: 'live2d',
        companion_mode: true
      })
    )
    await new Promise((resolve) => setTimeout(resolve, 80))
    assertInsideVisible(await measureRect('.pet-bubble'), topRightInsets, 'bubble-top-right')
    assertInsideVisible(
      await measureRect('.pet-bubble-close'),
      topRightInsets,
      'bubble-close-top-right'
    )
    assertInsideVisible(
      await measureRect('.pet-tryon-pill'),
      topRightInsets,
      'tryon-pill-top-right'
    )

    // 3. QuickReply HUD under left + bottom overhang
    petWindow.webContents.send(CHANNELS.command, {
      type: 'viewport-insets-update',
      insets: leftInsets
    })
    petWindow.webContents.send(CHANNELS.command, { type: 'toggle-quick-reply' })
    await new Promise((resolve) => setTimeout(resolve, 80))
    assertInsideVisible(await measureRect('.quick-reply-hud'), leftInsets, 'quick-reply-left')
    assertInsideVisible(
      await measureRect('.quick-reply-close'),
      leftInsets,
      'quick-reply-close-left'
    )
    petWindow.webContents.send(CHANNELS.command, { type: 'toggle-quick-reply' })
    petWindow.webContents.send(CHANNELS.command, {
      type: 'viewport-insets-update',
      insets: { left: 0, right: 0, top: 0, bottom: 0 }
    })

    assert.deepEqual(pageErrors, [])
    checks.push('default-pixel-pet-production-renderer')
  } finally {
    petWindow.webContents.removeListener('pageerror', onPageError)
  }
}

function loadDesktopApiProtocolModules() {
  const bundled = esbuild.buildSync({
    stdin: {
      contents: [
        "export { DesktopApiProtocolHandler } from './src/main/network/desktopApiProtocol.ts'",
        "export { ServerOriginSwitchCoordinator } from './src/main/network/serverOriginSwitchCoordinator.ts'",
        "export { DesktopAuthTokenStore } from './src/main/auth/desktopAuthTokenStore.ts'"
      ].join('\n'),
      resolveDir: ROOT,
      loader: 'ts'
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false
  })
  const mod = { exports: {} }
  const runner = new Function('require', 'module', 'exports', bundled.outputFiles[0].text)
  runner(require, mod, mod.exports)
  return mod.exports
}

async function verifyDesktopApiProtocol() {
  const { DesktopApiProtocolHandler, ServerOriginSwitchCoordinator, DesktopAuthTokenStore } =
    loadDesktopApiProtocolModules()
  const petWindow = windows.get('live2d-pet')
  const memoryFiles = new Map()
  const tokenStore = new DesktopAuthTokenStore({
    userDataRoot: '/sandbox-smoke-user-data',
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from('SMOKE_ENC:' + plain, 'utf8'),
      decryptString: (buf) => buf.toString('utf8').slice('SMOKE_ENC:'.length)
    },
    fileSystem: {
      exists: (filePath) => memoryFiles.has(filePath),
      readText: (filePath) => memoryFiles.get(filePath),
      writeText: (filePath, content) => memoryFiles.set(filePath, content),
      remove: (filePath) => memoryFiles.delete(filePath)
    }
  })

  let redirectedHostHit = false
  let redirectedAuthHeader = null
  const redirectTargetServer = http.createServer((req, res) => {
    redirectedHostHit = true
    redirectedAuthHeader = req.headers.authorization || null
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ leaked: true }))
  })
  await new Promise((resolve) => redirectTargetServer.listen(0, '127.0.0.1', resolve))
  const redirectTargetOrigin = 'http://127.0.0.1:' + redirectTargetServer.address().port

  let sseServerConnected = false
  let sseServerClosed = false
  let sawCookieHeaderOnBackend = false
  let sawBearerOnMe = false
  let sawMultipartUpload = false
  let sawLogoutRevoke = false

  const server = http.createServer((req, res) => {
    if (req.headers.cookie) {
      sawCookieHeaderOnBackend = true
    }

    if (req.method === 'POST' && req.url === '/api/auth/login') {
      assert.equal(req.headers['x-echomate-auth-transport'], 'bearer')
      req.resume()
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'X-EchoMate-Access-Token': 'smoke-access-1',
          'X-EchoMate-Refresh-Token': 'smoke-refresh-1',
          'Set-Cookie': 'echomate_smoke_cookie=must_not_persist; Path=/'
        })
        res.end(
          JSON.stringify({
            success: true,
            message: 'ok',
            data: { result: 'success', user: { id: 1, account: 'smoke' } },
            meta: { trace_id: 'smoke-login' }
          })
        )
      })
      return
    }

    if (req.method === 'POST' && req.url === '/api/auth/refresh') {
      req.resume()
      req.on('end', () => {
        setTimeout(() => {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'X-EchoMate-Access-Token': 'smoke-access-stale-resurrect',
            'X-EchoMate-Refresh-Token': 'smoke-refresh-stale-resurrect'
          })
          res.end(
            JSON.stringify({ success: true, message: 'ok', data: {}, meta: { trace_id: null } })
          )
        }, 80)
      })
      return
    }

    if (req.method === 'POST' && req.url === '/api/auth/logout') {
      assert.equal(req.headers['x-echomate-auth-transport'], 'bearer')
      assert.equal(req.headers.authorization, 'Bearer smoke-access-1')
      assert.equal(req.headers['x-echomate-refresh-token'], 'smoke-refresh-1')
      sawLogoutRevoke = true
      req.resume()
      req.on('end', () => {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({ success: true, message: 'ok', data: {}, meta: { trace_id: null } })
          )
        }, 200)
      })
      return
    }

    if (req.method === 'GET' && req.url === '/api/me') {
      sawBearerOnMe = req.headers.authorization === 'Bearer smoke-access-1'
      const gzipped = zlib.gzipSync(
        JSON.stringify({
          success: true,
          message: 'ok',
          data: { id: 1, account: 'smoke' },
          meta: { trace_id: 'smoke-me' }
        })
      )
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Encoding': 'gzip',
        'X-Trace-Id': 'smoke-me'
      })
      res.end(gzipped)
      return
    }

    if (req.method === 'POST' && req.url === '/api/me/avatar') {
      const contentType = req.headers['content-type'] || ''
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => {
        const bodyText = Buffer.concat(chunks).toString('utf8')
        sawMultipartUpload =
          contentType.includes('multipart/form-data; boundary=') &&
          bodyText.includes('smoke-avatar.png') &&
          bodyText.includes('PNG_SMOKE_BYTES')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            success: true,
            message: 'ok',
            data: { avatar_url: '/uploads/smoke.png' },
            meta: { trace_id: 'smoke-avatar' }
          })
        )
      })
      return
    }

    if (req.method === 'DELETE' && req.url === '/api/me/avatar') {
      res.writeHead(204)
      res.end()
      return
    }

    if (req.method === 'GET' && req.url === '/api/redirect-probe') {
      res.writeHead(302, { Location: redirectTargetOrigin + '/steal' })
      res.end()
      return
    }

    if (req.method === 'GET' && req.url && req.url.startsWith('/api/download-probe')) {
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="smoke-usage.csv"'
      })
      res.end('date,tokens\n2026-01-01,42\n')
      return
    }

    if (req.method === 'GET' && req.url && req.url.startsWith('/api/aichat/events/stream')) {
      assert.equal(req.headers.authorization, 'Bearer smoke-access-1')
      sseServerConnected = true
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })
      res.write('id: 1-0\nevent: connected\ndata: {"ok":true}\n\n')
      req.on('close', () => {
        sseServerClosed = true
      })
      return
    }

    res.writeHead(404)
    res.end('not found')
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const backendOrigin = 'http://127.0.0.1:' + address.port
  const secondBackendOrigin = 'http://127.0.0.1:19999'

  let activeOrigin = backendOrigin
  const protocolHandler = new DesktopApiProtocolHandler({
    getActiveOrigin: () => activeOrigin,
    tokenStore,
    fetchImpl: (input, init) => net.fetch(input, init),
    allowedRendererOrigins: ['null', 'file://']
  })
  activeDesktopApiProtocolHandler = (request) => protocolHandler.handleRequest(request)

  try {
    // Execute inside the real production file:// renderer (with its real CSP meta tag!)
    const result = await petWindow.webContents.executeJavaScript(`(async () => {
      const loginRes = await fetch('echomate-api://backend/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account: 'smoke', password: 'Password123' }),
        credentials: 'omit'
      })
      const leakedAccessHeader = loginRes.headers.get('x-echomate-access-token')
      const leakedSetCookie = loginRes.headers.get('set-cookie')
      const loginJson = await loginRes.json()

      const meRes = await fetch('echomate-api://backend/api/me', { credentials: 'omit' })
      const meTraceId = meRes.headers.get('x-trace-id')
      const meJson = await meRes.json()

      const formData = new FormData()
      formData.append('file', new Blob(['PNG_SMOKE_BYTES'], { type: 'image/png' }), 'smoke-avatar.png')
      const avatarRes = await fetch('echomate-api://backend/api/me/avatar', {
        method: 'POST',
        body: formData,
        credentials: 'omit'
      })
      const avatarJson = await avatarRes.json()

      const deleteRes = await fetch('echomate-api://backend/api/me/avatar', {
        method: 'DELETE',
        credentials: 'omit'
      })

      const redirectRes = await fetch('echomate-api://backend/api/redirect-probe', {
        credentials: 'omit'
      })
      const redirectJson = await redirectRes.json()

      const csvRes = await fetch('echomate-api://backend/api/download-probe', {
        credentials: 'omit'
      })
      const csvDisposition = csvRes.headers.get('content-disposition')
      const csvBlob = await csvRes.blob()
      const csvText = await csvBlob.text()

      const sseData = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('SSE_TIMEOUT')), 5000)
        const es = new EventSource('echomate-api://backend/api/aichat/events/stream', {
          withCredentials: false
        })
        es.addEventListener('connected', (event) => {
          clearTimeout(timer)
          const payload = event.data
          es.close()
          resolve(payload)
        })
        es.onerror = () => {
          clearTimeout(timer)
          es.close()
          reject(new Error('SSE_ERROR'))
        }
      })

      return {
        loginOk: loginRes.ok && loginJson.success === true,
        leakedAccessHeader,
        leakedSetCookie,
        meOk: meRes.ok && meJson.data && meJson.data.account === 'smoke',
        meTraceId,
        avatarOk: avatarRes.ok && avatarJson.success === true,
        deleteStatus: deleteRes.status,
        redirectStatus: redirectRes.status,
        redirectErrorCode: redirectJson && redirectJson.error && redirectJson.error.code,
        csvOk: csvRes.ok && csvText.includes('2026-01-01,42'),
        csvDisposition,
        sseData
      }
    })()`)

    assert.equal(result.loginOk, true)
    assert.equal(result.leakedAccessHeader, null)
    assert.equal(result.leakedSetCookie, null)
    assert.equal(result.meOk, true)
    assert.equal(result.meTraceId, 'smoke-me')
    assert.equal(result.avatarOk, true)
    assert.equal(result.deleteStatus, 204)
    assert.equal(result.redirectStatus, 502)
    assert.equal(result.redirectErrorCode, 'UPSTREAM_REDIRECT_BLOCKED')
    assert.equal(redirectedHostHit, false)
    assert.equal(redirectedAuthHeader, null)
    assert.equal(result.csvOk, true)
    assert.equal(result.csvDisposition, 'attachment; filename="smoke-usage.csv"')
    assert.equal(result.sseData, '{"ok":true}')
    assert.equal(sawBearerOnMe, true)
    assert.equal(sawMultipartUpload, true)
    assert.equal(sawCookieHeaderOnBackend, false)
    assert.equal(sseServerConnected, true)

    await waitUntil(() => sseServerClosed === true && protocolHandler.getActiveStreamCount() === 0)

    // Verify ServerOriginSwitchCoordinator against the real DesktopApiProtocolHandler:
    // preserve NEW origin tokens, revoke OLD origin session, and prevent stale in-flight refresh resurrection.
    tokenStore.setTokens(secondBackendOrigin, {
      accessToken: 'server-b-acc',
      refreshToken: 'server-b-ref'
    })
    const coordinator = new ServerOriginSwitchCoordinator({
      getActiveOrigin: () => activeOrigin,
      setActiveOrigin: (next) => {
        activeOrigin = next
      },
      tokenStore,
      revokeOriginSession: (origin, tokens) => protocolHandler.revokeOriginSession(origin, tokens),
      onBeforeOriginSwitch: () => protocolHandler.beginOriginSwitch(),
      onAfterOriginSwitch: () => protocolHandler.endOriginSwitch(),
      onOriginSwitched: () => undefined
    })

    const inflightRefresh = protocolHandler.handleRequest(
      new Request('echomate-api://backend/api/auth/refresh', { method: 'POST' })
    )
    await new Promise((resolve) => setTimeout(resolve, 15))
    const switchedOrigin = await coordinator.switchOrigin(
      secondBackendOrigin,
      () => secondBackendOrigin
    )
    await inflightRefresh

    assert.equal(switchedOrigin, secondBackendOrigin)
    assert.equal(sawLogoutRevoke, true)
    assert.equal(tokenStore.getTokens(backendOrigin), null)
    assert.deepEqual(tokenStore.getTokens(secondBackendOrigin), {
      accessToken: 'server-b-acc',
      refreshToken: 'server-b-ref'
    })

    const persistedCookies = await session.defaultSession.cookies.get({})
    assert.equal(persistedCookies.length, 0)
    checks.push('desktop-api-protocol-fetch-formdata-csv-sse-cancel-no-cookies')
  } finally {
    activeDesktopApiProtocolHandler = null
    await new Promise((resolve) => server.close(resolve))
    await new Promise((resolve) => redirectTargetServer.close(resolve))
  }
}

function createSyntheticSmokePng(width, height) {
  const stride = width * 4 + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 4
      raw[px] = (x * 3) & 255
      raw[px + 1] = (y * 3) & 255
      raw[px + 2] = 160
      raw[px + 3] = 255
    }
  }
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    crcTable[n] = c >>> 0
  }
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, 'ascii')
    const lenBuf = Buffer.alloc(4)
    lenBuf.writeUInt32BE(data.length, 0)
    let crc = 0xffffffff
    for (const byte of typeBuf) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0)
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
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
  let sourceName = 'SyntheticSmokeDisplay'
  let size = { width: 128, height: 72 }
  let pngBuffer = null
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize,
      fetchWindowIcons: false
    })
    const source = sources.find((item) => item.display_id === String(display.id))
    if (source && !source.thumbnail.isEmpty()) {
      sourceName = source.name
      size = source.thumbnail.getSize()
      pngBuffer = source.thumbnail.toPNG()
    }
  } catch {
    pngBuffer = null
  }
  if (!pngBuffer) {
    pngBuffer = createSyntheticSmokePng(size.width, size.height)
  }
  return {
    kind: 'ready',
    captureSessionId: 'smoke-session',
    sourceName,
    appName: 'SmokeScreen',
    currentFrame: {
      pixelFormat: 'png',
      bytes: new Uint8Array(pngBuffer.buffer, pngBuffer.byteOffset, pngBuffer.byteLength),
      width: size.width,
      height: size.height,
      capturedAt: new Date().toISOString()
    },
    anchorFrame: null,
    diffMetrics: {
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
