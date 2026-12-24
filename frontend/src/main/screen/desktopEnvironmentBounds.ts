import type { BrowserWindow } from 'electron'

import {
  windowHandleMatchesAnySourceId,
  type ForegroundWindowMetadata,
  type NativeWindowPlatform,
  type WindowBounds
} from './foregroundWindow'

export const MIN_FOREGROUND_BOUNDS_DEBOUNCE_MS = 250
export const DEFAULT_FOREGROUND_BOUNDS_DEBOUNCE_MS = 280
export const DEFAULT_DPI_SETTLE_COOLDOWN_MS = 320
export const DEFAULT_BOUNDS_JITTER_TOLERANCE_PX = 3

const MIN_VALID_WINDOW_WIDTH_DIP = 140
const MIN_VALID_WINDOW_HEIGHT_DIP = 90
const MIN_VISIBLE_WORKAREA_OVERLAP_W = 80
const MIN_VISIBLE_WORKAREA_OVERLAP_H = 60
const WINDOWS_MINIMIZED_SENTINEL = -20_000
const MAX_DWM_HORIZONTAL_BORDER_PX = 36

const WINDOWS_IGNORED_APP_NAMES = new Set([
  'shellexperiencehost',
  'shellexperiencehost.exe',
  'searchhost',
  'searchhost.exe',
  'searchapp',
  'searchapp.exe',
  'startmenuexperiencehost',
  'startmenuexperiencehost.exe',
  'lockapp',
  'lockapp.exe',
  'progman',
  'workerw',
  'windows shell experience host'
])

const MACOS_IGNORED_APP_NAMES = new Set([
  'window server',
  'windowserver',
  'dock',
  'control center',
  'controlcenter',
  'notification center',
  'notificationcenter',
  'spotlight',
  'systemuiserver',
  'loginwindow',
  'screencaptureui'
])

export interface DesktopDisplayInfo {
  id?: number
  bounds: WindowBounds
  workArea: WindowBounds
  scaleFactor?: number
}

export interface DesktopScreenCoordinatePort {
  getPrimaryDisplay(): DesktopDisplayInfo
  getDisplayMatching(rect: WindowBounds): DesktopDisplayInfo
  getAllDisplays?(): readonly DesktopDisplayInfo[]
  screenToDipRect?(window: BrowserWindow | null, rect: WindowBounds): WindowBounds
  dipToScreenPoint?(point: { x: number; y: number }): { x: number; y: number }
}

export interface NormalizedForegroundWindowTarget {
  handle: string
  bounds: WindowBounds
  workArea: WindowBounds
  displayBounds: WindowBounds
  scaleFactor: number
  platform: NodeJS.Platform
}

export interface NormalizeForegroundBoundsOptions {
  platform?: NodeJS.Platform
  selfProcessId?: number
  selfSourceIds?: readonly string[]
}

export function isWindowsNativePlatform(platform: NativeWindowPlatform): boolean {
  return platform === 'win32' || platform === 'windows'
}

export function isMacNativePlatform(platform: NativeWindowPlatform): boolean {
  return platform === 'darwin' || platform === 'macos'
}

export function isSelfForegroundWindow(
  foreground: Pick<ForegroundWindowMetadata, 'handle' | 'processId'>,
  selfProcessId?: number,
  selfSourceIds: readonly string[] = [],
  platform: NodeJS.Platform = process.platform
): boolean {
  if (
    typeof selfProcessId === 'number' &&
    selfProcessId > 0 &&
    foreground.processId === selfProcessId
  ) {
    return true
  }
  if (
    selfSourceIds.length > 0 &&
    windowHandleMatchesAnySourceId(foreground.handle, selfSourceIds, platform)
  ) {
    return true
  }
  return false
}

/**
 * Normalizes a foreground window from `get-windows` into Electron DIP coordinates
 * across both Windows (Win32 physical pixels -> DIP via `screenToDipRect` or display scale)
 * and macOS (CoreGraphics Quartz coordinates are already in logical DIP points).
 *
 * Returns `null` for EchoMate's own windows, OS shell overlays, minimized sentinels,
 * off-screen windows, or fullscreen surfaces where perching is unsafe.
 */
export function normalizeForegroundWindowBoundsToDip(
  foreground: ForegroundWindowMetadata | null | undefined,
  screen: DesktopScreenCoordinatePort,
  options: NormalizeForegroundBoundsOptions = {}
): NormalizedForegroundWindowTarget | null {
  if (!foreground || !foreground.bounds) return null

  const runtimePlatform: NodeJS.Platform =
    options.platform ??
    (isMacNativePlatform(foreground.platform)
      ? 'darwin'
      : isWindowsNativePlatform(foreground.platform)
        ? 'win32'
        : process.platform)

  if (
    isSelfForegroundWindow(
      foreground,
      options.selfProcessId,
      options.selfSourceIds,
      runtimePlatform
    )
  ) {
    return null
  }

  const rawBounds = foreground.bounds
  if (!isFiniteBounds(rawBounds)) return null
  if (
    isWindowsNativePlatform(foreground.platform) &&
    (rawBounds.x <= WINDOWS_MINIMIZED_SENTINEL || rawBounds.y <= WINDOWS_MINIMIZED_SENTINEL)
  ) {
    return null
  }

  const trimmedRaw = trimWindowsDwmShadowFrame(rawBounds, foreground.contentBounds, runtimePlatform)
  const dipBounds = convertPlatformRectToDip(trimmedRaw, screen, runtimePlatform)
  if (!dipBounds || !isFiniteBounds(dipBounds)) return null

  if (
    dipBounds.width < MIN_VALID_WINDOW_WIDTH_DIP ||
    dipBounds.height < MIN_VALID_WINDOW_HEIGHT_DIP
  ) {
    return null
  }

  const matchedDisplay = safeGetDisplayMatching(screen, dipBounds)
  if (!matchedDisplay) return null

  if (isIgnoredSystemShellWindow(foreground, dipBounds, matchedDisplay.bounds, runtimePlatform)) {
    return null
  }

  // Reject fullscreen windows covering the entire display (e.g. fullscreen games/videos or macOS Spaces)
  if (isFullscreenCoveringDisplay(dipBounds, matchedDisplay.bounds)) {
    return null
  }

  // Ensure the window meaningfully overlaps this display's visible workArea
  const overlap = computeRectIntersection(dipBounds, matchedDisplay.workArea)
  if (
    !overlap ||
    overlap.width < MIN_VISIBLE_WORKAREA_OVERLAP_W ||
    overlap.height < MIN_VISIBLE_WORKAREA_OVERLAP_H
  ) {
    return null
  }

  const rawScale = matchedDisplay.scaleFactor
  const scaleFactor =
    typeof rawScale === 'number' && Number.isFinite(rawScale) && rawScale > 0
      ? Math.min(4, Math.max(0.5, rawScale))
      : 1

  return {
    handle: foreground.handle,
    bounds: dipBounds,
    workArea: { ...matchedDisplay.workArea },
    displayBounds: { ...matchedDisplay.bounds },
    scaleFactor,
    platform: runtimePlatform
  }
}

function trimWindowsDwmShadowFrame(
  rawBounds: WindowBounds,
  rawContentBounds: WindowBounds | null | undefined,
  platform: NodeJS.Platform
): WindowBounds {
  if (platform !== 'win32' || !rawContentBounds || !isFiniteBounds(rawContentBounds)) {
    return rawBounds
  }

  const leftInset = rawContentBounds.x - rawBounds.x
  const rightInset = rawBounds.x + rawBounds.width - (rawContentBounds.x + rawContentBounds.width)
  const bottomInset =
    rawBounds.y + rawBounds.height - (rawContentBounds.y + rawContentBounds.height)

  const validHorizontalTrim =
    leftInset >= 0 &&
    leftInset <= MAX_DWM_HORIZONTAL_BORDER_PX &&
    rightInset >= 0 &&
    rightInset <= MAX_DWM_HORIZONTAL_BORDER_PX &&
    rawContentBounds.width > 0

  const validBottomTrim = bottomInset >= 0 && bottomInset <= MAX_DWM_HORIZONTAL_BORDER_PX

  return {
    x: validHorizontalTrim ? rawContentBounds.x : rawBounds.x,
    y: rawBounds.y,
    width: validHorizontalTrim ? rawContentBounds.width : rawBounds.width,
    height: validBottomTrim ? Math.max(1, rawBounds.height - bottomInset) : rawBounds.height
  }
}

function convertPlatformRectToDip(
  rect: WindowBounds,
  screen: DesktopScreenCoordinatePort,
  platform: NodeJS.Platform
): WindowBounds | null {
  // On macOS, CoreGraphics CGWindowListCopyWindowInfo already returns logical DIP points.
  // Never call screenToDipRect (Windows-only in Electron) or divide by Retina scaleFactor!
  if (platform === 'darwin') {
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    }
  }

  if (platform === 'win32') {
    if (typeof screen.screenToDipRect === 'function') {
      try {
        const converted = screen.screenToDipRect(null, rect)
        if (isFiniteBounds(converted)) {
          return {
            x: Math.round(converted.x),
            y: Math.round(converted.y),
            width: Math.round(converted.width),
            height: Math.round(converted.height)
          }
        }
      } catch {
        // Fall through to display-aware physical-to-DIP conversion
      }
    }

    return fallbackPhysicalToDipRect(rect, screen)
  }

  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  }
}

interface PhysicalDisplayFootprint {
  display: DesktopDisplayInfo
  scale: number
  physX: number
  physY: number
  physW: number
  physH: number
}

function estimatePhysicalDisplayFootprints(
  displays: readonly DesktopDisplayInfo[],
  primary: DesktopDisplayInfo,
  screen: DesktopScreenCoordinatePort
): PhysicalDisplayFootprint[] {
  const primaryScale = normalizeScale(primary.scaleFactor)
  const resolved = new Map<number, { physX: number; physY: number }>()

  // 1. If Electron's dipToScreenPoint is available, read exact OS physical origin per display.
  if (typeof screen.dipToScreenPoint === 'function') {
    for (let i = 0; i < displays.length; i += 1) {
      try {
        const pt = screen.dipToScreenPoint({ x: displays[i].bounds.x, y: displays[i].bounds.y })
        if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          resolved.set(i, { physX: Math.round(pt.x), physY: Math.round(pt.y) })
        }
      } catch {
        // Fall back to adjacency propagation below
      }
    }
  }

  // 2. Seed primary display (Windows origin (0,0) in both DIP and physical pixels) and propagate
  //    exact touching edges across mixed-DPI monitors via BFS.
  const primaryIndex = displays.findIndex(
    (d) =>
      d === primary ||
      (d.bounds.x === primary.bounds.x &&
        d.bounds.y === primary.bounds.y &&
        d.bounds.width === primary.bounds.width &&
        d.bounds.height === primary.bounds.height)
  )
  const queue: number[] = []
  if (primaryIndex >= 0 && !resolved.has(primaryIndex)) {
    resolved.set(primaryIndex, {
      physX: Math.round(primary.bounds.x * primaryScale),
      physY: Math.round(primary.bounds.y * primaryScale)
    })
  }
  for (const idx of resolved.keys()) {
    queue.push(idx)
  }

  while (queue.length > 0) {
    const curIdx = queue.shift()!
    const cur = displays[curIdx]
    const curOrig = resolved.get(curIdx)!
    const curScale = normalizeScale(cur.scaleFactor)
    const curPhysW = Math.round(cur.bounds.width * curScale)
    const curPhysH = Math.round(cur.bounds.height * curScale)

    for (let nextIdx = 0; nextIdx < displays.length; nextIdx += 1) {
      if (resolved.has(nextIdx)) continue
      const next = displays[nextIdx]
      const nextScale = normalizeScale(next.scaleFactor)
      const nextPhysW = Math.round(next.bounds.width * nextScale)
      const nextPhysH = Math.round(next.bounds.height * nextScale)

      let nextPhysX: number | null = null
      let nextPhysY: number | null = null

      const touchesRight = Math.abs(next.bounds.x - (cur.bounds.x + cur.bounds.width)) <= 2
      const touchesLeft = Math.abs(next.bounds.x + next.bounds.width - cur.bounds.x) <= 2
      const verticalOverlap =
        next.bounds.y < cur.bounds.y + cur.bounds.height &&
        next.bounds.y + next.bounds.height > cur.bounds.y

      const touchesBottom = Math.abs(next.bounds.y - (cur.bounds.y + cur.bounds.height)) <= 2
      const touchesTop = Math.abs(next.bounds.y + next.bounds.height - cur.bounds.y) <= 2
      const horizontalOverlap =
        next.bounds.x < cur.bounds.x + cur.bounds.width &&
        next.bounds.x + next.bounds.width > cur.bounds.x

      if ((touchesRight || touchesLeft) && verticalOverlap) {
        nextPhysX = touchesRight ? curOrig.physX + curPhysW : curOrig.physX - nextPhysW
        nextPhysY = Math.round(curOrig.physY + (next.bounds.y - cur.bounds.y) * curScale)
      } else if ((touchesBottom || touchesTop) && horizontalOverlap) {
        nextPhysY = touchesBottom ? curOrig.physY + curPhysH : curOrig.physY - nextPhysH
        nextPhysX = Math.round(curOrig.physX + (next.bounds.x - cur.bounds.x) * curScale)
      }

      if (nextPhysX !== null && nextPhysY !== null) {
        resolved.set(nextIdx, { physX: nextPhysX, physY: nextPhysY })
        queue.push(nextIdx)
      }
    }
  }

  return displays.map((display, idx) => {
    const scale = normalizeScale(display.scaleFactor)
    const origin = resolved.get(idx) ?? {
      physX: Math.round(display.bounds.x * primaryScale),
      physY: Math.round(display.bounds.y * primaryScale)
    }
    return {
      display,
      scale,
      physX: origin.physX,
      physY: origin.physY,
      physW: Math.round(display.bounds.width * scale),
      physH: Math.round(display.bounds.height * scale)
    }
  })
}

function fallbackPhysicalToDipRect(
  physicalRect: WindowBounds,
  screen: DesktopScreenCoordinatePort
): WindowBounds | null {
  const displays = screen.getAllDisplays?.()
  const primary = screen.getPrimaryDisplay()
  const list = displays && displays.length > 0 ? displays : [primary]
  const footprints = estimatePhysicalDisplayFootprints(list, primary, screen)

  // Match against each display's physical footprint
  const centerX = physicalRect.x + physicalRect.width / 2
  const centerY = physicalRect.y + physicalRect.height / 2

  let chosen = footprints[0]
  let bestDistSq = Infinity

  for (const fp of footprints) {
    if (
      centerX >= fp.physX &&
      centerX <= fp.physX + fp.physW &&
      centerY >= fp.physY &&
      centerY <= fp.physY + fp.physH
    ) {
      chosen = fp
      break
    }
    const dx = centerX - (fp.physX + fp.physW / 2)
    const dy = centerY - (fp.physY + fp.physH / 2)
    const distSq = dx * dx + dy * dy
    if (distSq < bestDistSq) {
      bestDistSq = distSq
      chosen = fp
    }
  }

  return {
    x: Math.round(chosen.display.bounds.x + (physicalRect.x - chosen.physX) / chosen.scale),
    y: Math.round(chosen.display.bounds.y + (physicalRect.y - chosen.physY) / chosen.scale),
    width: Math.max(1, Math.round(physicalRect.width / chosen.scale)),
    height: Math.max(1, Math.round(physicalRect.height / chosen.scale))
  }
}

function isIgnoredSystemShellWindow(
  foreground: Pick<ForegroundWindowMetadata, 'appName' | 'title'>,
  dipBounds: WindowBounds,
  displayBounds: WindowBounds,
  platform: NodeJS.Platform
): boolean {
  const normalizedApp = foreground.appName.trim().toLowerCase()
  const normalizedTitle = foreground.title.trim().toLowerCase()

  if (platform === 'darwin') {
    if (MACOS_IGNORED_APP_NAMES.has(normalizedApp)) return true
    if (normalizedApp === 'finder' && isFullscreenCoveringDisplay(dipBounds, displayBounds)) {
      return true
    }
    return false
  }

  if (platform === 'win32') {
    if (WINDOWS_IGNORED_APP_NAMES.has(normalizedApp)) return true
    if (normalizedTitle === 'program manager') return true
    if (
      (normalizedApp === 'explorer.exe' || normalizedApp === 'windows explorer') &&
      isFullscreenCoveringDisplay(dipBounds, displayBounds)
    ) {
      return true
    }
  }

  return false
}

function isFullscreenCoveringDisplay(rect: WindowBounds, displayBounds: WindowBounds): boolean {
  return (
    rect.x <= displayBounds.x + 2 &&
    rect.y <= displayBounds.y + 2 &&
    rect.width >= displayBounds.width - 4 &&
    rect.height >= displayBounds.height - 4
  )
}

function safeGetDisplayMatching(
  screen: DesktopScreenCoordinatePort,
  rect: WindowBounds
): DesktopDisplayInfo | null {
  try {
    return screen.getDisplayMatching(rect) ?? screen.getPrimaryDisplay()
  } catch {
    try {
      return screen.getPrimaryDisplay()
    } catch {
      return null
    }
  }
}

function computeRectIntersection(a: WindowBounds, b: WindowBounds): WindowBounds | null {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (right <= left || bottom <= top) return null
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top
  }
}

function isFiniteBounds(rect: WindowBounds | null | undefined): rect is WindowBounds {
  return (
    !!rect &&
    typeof rect.x === 'number' &&
    typeof rect.y === 'number' &&
    typeof rect.width === 'number' &&
    typeof rect.height === 'number' &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  )
}

function normalizeScale(scaleFactor: number | undefined): number {
  if (typeof scaleFactor !== 'number' || !Number.isFinite(scaleFactor) || scaleFactor <= 0) {
    return 1
  }
  return Math.min(4, Math.max(0.5, scaleFactor))
}

export interface ForegroundBoundsDebouncerOptions {
  /** Debounce window in ms (enforced >= 250ms for multi-monitor DPI stability) */
  debounceMs?: number
  /** Sub-pixel DPI rounding jitter tolerance in DIP px */
  jitterTolerancePx?: number
  /** Cooldown window after OS display-metrics-changed / display-added / display-removed */
  dpiSettleCooldownMs?: number
  now?: () => number
  setTimer?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void
  onEmit: (target: NormalizedForegroundWindowTarget | null) => void
}

/**
 * Multi-monitor DPI-safe debouncer for foreground window bounds.
 * Coalesces rapid window moves, cross-DPI monitor transitions, and OS scaling changes
 * with a minimum >=250ms settle interval and sub-pixel jitter suppression.
 */
export class ForegroundBoundsDebouncer {
  private readonly debounceMs: number
  private readonly jitterTolerancePx: number
  private readonly dpiSettleCooldownMs: number
  private readonly now: () => number
  private readonly setTimer: (
    callback: () => void,
    delayMs: number
  ) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void
  private readonly onEmit: (target: NormalizedForegroundWindowTarget | null) => void

  private emitted: NormalizedForegroundWindowTarget | null = null
  private pending: NormalizedForegroundWindowTarget | null | undefined = undefined
  private timer: ReturnType<typeof setTimeout> | null = null
  private dpiCooldownUntilMs = 0

  constructor(options: ForegroundBoundsDebouncerOptions) {
    this.debounceMs = Math.max(
      MIN_FOREGROUND_BOUNDS_DEBOUNCE_MS,
      Math.round(options.debounceMs ?? DEFAULT_FOREGROUND_BOUNDS_DEBOUNCE_MS)
    )
    this.jitterTolerancePx = Math.max(
      0,
      Math.round(options.jitterTolerancePx ?? DEFAULT_BOUNDS_JITTER_TOLERANCE_PX)
    )
    this.dpiSettleCooldownMs = Math.max(
      MIN_FOREGROUND_BOUNDS_DEBOUNCE_MS,
      Math.round(options.dpiSettleCooldownMs ?? DEFAULT_DPI_SETTLE_COOLDOWN_MS)
    )
    this.now = options.now ?? (() => Date.now())
    this.setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms))
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle))
    this.onEmit = options.onEmit
  }

  getEmitted(): NormalizedForegroundWindowTarget | null {
    return this.emitted ? cloneTarget(this.emitted) : null
  }

  push(candidate: NormalizedForegroundWindowTarget | null): void {
    const nowMs = this.now()
    const inDpiCooldown = nowMs < this.dpiCooldownUntilMs

    // Suppress tiny sub-pixel DPI rounding jitter on the already-emitted target
    if (
      !inDpiCooldown &&
      this.timer === null &&
      areTargetsWithinJitter(this.emitted, candidate, this.jitterTolerancePx)
    ) {
      return
    }

    // If an identical pending candidate is already scheduled, keep waiting for it to settle
    if (
      this.timer !== null &&
      this.pending !== undefined &&
      areTargetsWithinJitter(this.pending, candidate, this.jitterTolerancePx)
    ) {
      return
    }

    this.pending = candidate ? cloneTarget(candidate) : null
    if (this.timer !== null) {
      this.clearTimer(this.timer)
      this.timer = null
    }

    const delayMs = inDpiCooldown
      ? Math.max(this.debounceMs, this.dpiCooldownUntilMs - nowMs)
      : this.debounceMs

    this.timer = this.setTimer(() => {
      this.timer = null
      const next = this.pending === undefined ? null : this.pending
      this.pending = undefined
      if (areTargetsWithinJitter(this.emitted, next, this.jitterTolerancePx)) {
        return
      }
      this.emitted = next ? cloneTarget(next) : null
      this.onEmit(this.emitted ? cloneTarget(this.emitted) : null)
    }, delayMs)
  }

  /**
   * Called on Electron screen `display-metrics-changed` / `display-added` / `display-removed`.
   * Invalidates cached bounds immediately and enforces a >=250ms DPI settle hold.
   */
  notifyDisplayMetricsChanged(): void {
    this.dpiCooldownUntilMs = this.now() + this.dpiSettleCooldownMs
    if (this.timer !== null) {
      this.clearTimer(this.timer)
      this.timer = null
    }
    this.pending = undefined
    if (this.emitted !== null) {
      this.emitted = null
      this.onEmit(null)
    }
  }

  reset(emitNull = false): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer)
      this.timer = null
    }
    this.pending = undefined
    this.dpiCooldownUntilMs = 0
    const hadEmitted = this.emitted !== null
    this.emitted = null
    if (emitNull && hadEmitted) {
      this.onEmit(null)
    }
  }
}

function areTargetsWithinJitter(
  a: NormalizedForegroundWindowTarget | null,
  b: NormalizedForegroundWindowTarget | null,
  tolerancePx: number
): boolean {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  if (a.handle !== b.handle) return false
  if (Math.abs(a.scaleFactor - b.scaleFactor) > 0.01) return false
  return (
    Math.abs(a.bounds.x - b.bounds.x) <= tolerancePx &&
    Math.abs(a.bounds.y - b.bounds.y) <= tolerancePx &&
    Math.abs(a.bounds.width - b.bounds.width) <= tolerancePx &&
    Math.abs(a.bounds.height - b.bounds.height) <= tolerancePx
  )
}

function cloneTarget(target: NormalizedForegroundWindowTarget): NormalizedForegroundWindowTarget {
  return {
    handle: target.handle,
    bounds: { ...target.bounds },
    workArea: { ...target.workArea },
    displayBounds: { ...target.displayBounds },
    scaleFactor: target.scaleFactor,
    platform: target.platform
  }
}
