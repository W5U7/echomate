import process from 'node:process'

export type NativeWindowPlatform = NodeJS.Platform | 'windows' | 'macos'

export type WindowBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type ForegroundWindowMetadata = {
  handle: string
  title: string
  appName: string
  processId: number
  processPath: string
  bounds: WindowBounds | null
  /** Optional client/content bounds excluding invisible OS window frames (Windows only) */
  contentBounds?: WindowBounds | null
  platform: NativeWindowPlatform
}

export type DisplayScaleLookup = {
  getDisplayMatching(rect: WindowBounds): { scaleFactor?: number } | null | undefined
}

export type GetForegroundWindowOptions = {
  allowScreenRecordingMetadata?: boolean
}

export async function getForegroundWindowMetadata(
  options: GetForegroundWindowOptions = {}
): Promise<ForegroundWindowMetadata | null> {
  const { activeWindow } = await import('get-windows')
  const foregroundWindow = await activeWindow({
    accessibilityPermission: false,
    screenRecordingPermission: options.allowScreenRecordingMetadata ?? false
  })
  if (!foregroundWindow) return null

  const handle = normalizeNativeWindowId(foregroundWindow.id, foregroundWindow.platform)
  if (!handle) return null

  const rawContentBounds =
    'contentBounds' in foregroundWindow ? foregroundWindow.contentBounds : undefined
  return {
    handle,
    title: typeof foregroundWindow.title === 'string' ? foregroundWindow.title : '',
    appName: typeof foregroundWindow.owner?.name === 'string' ? foregroundWindow.owner.name : '',
    processId:
      typeof foregroundWindow.owner?.processId === 'number' ? foregroundWindow.owner.processId : 0,
    processPath:
      typeof foregroundWindow.owner?.path === 'string' ? foregroundWindow.owner.path : '',
    bounds: sanitizeBounds(foregroundWindow.bounds),
    contentBounds: sanitizeBounds(rawContentBounds),
    platform: foregroundWindow.platform
  }
}

export function desktopCaptureSourceMatchesWindowHandle(
  sourceId: string,
  foregroundWindowHandle: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const match = /^window:([^:]+):[^:]+$/.exec(sourceId)
  if (!match) return false

  return normalizeNativeWindowId(match[1], platform) === foregroundWindowHandle
}

export function windowHandleMatchesAnySourceId(
  foregroundWindowHandle: string,
  sourceIds: readonly string[],
  platform: NodeJS.Platform = process.platform
): boolean {
  return sourceIds.some((sourceId) =>
    desktopCaptureSourceMatchesWindowHandle(sourceId, foregroundWindowHandle, platform)
  )
}

export function normalizeNativeWindowId(
  value: number | string,
  platform: NativeWindowPlatform
): string | null {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || !Number.isFinite(value))) {
    return null
  }
  if (typeof value === 'string' && value.trim().length === 0) {
    return null
  }

  try {
    const id = BigInt(value)
    return isWindows(platform) ? BigInt.asUintN(32, id).toString() : id.toString()
  } catch {
    return null
  }
}

export function resolveScaledWindowDimensions(
  bounds: WindowBounds | null | undefined,
  displayLookup?: DisplayScaleLookup | null
): { width: number; height: number } | null {
  const safeBounds = sanitizeBounds(bounds)
  if (!safeBounds) return null

  let scaleFactor = 1
  if (displayLookup) {
    try {
      const display = displayLookup.getDisplayMatching(safeBounds)
      if (
        display &&
        typeof display.scaleFactor === 'number' &&
        Number.isFinite(display.scaleFactor) &&
        display.scaleFactor > 0
      ) {
        scaleFactor = Math.min(4, Math.max(0.5, display.scaleFactor))
      }
    } catch {
      scaleFactor = 1
    }
  }

  return {
    width: Math.max(1, Math.round(safeBounds.width * scaleFactor)),
    height: Math.max(1, Math.round(safeBounds.height * scaleFactor))
  }
}

function sanitizeBounds(bounds: unknown): WindowBounds | null {
  if (typeof bounds !== 'object' || bounds === null) return null
  const candidate = bounds as Partial<WindowBounds>
  if (
    typeof candidate.x !== 'number' ||
    typeof candidate.y !== 'number' ||
    typeof candidate.width !== 'number' ||
    typeof candidate.height !== 'number' ||
    !Number.isFinite(candidate.x) ||
    !Number.isFinite(candidate.y) ||
    !Number.isFinite(candidate.width) ||
    !Number.isFinite(candidate.height) ||
    candidate.width <= 0 ||
    candidate.height <= 0
  ) {
    return null
  }
  return {
    x: Math.round(candidate.x),
    y: Math.round(candidate.y),
    width: Math.round(candidate.width),
    height: Math.round(candidate.height)
  }
}

function isWindows(platform: NativeWindowPlatform): boolean {
  return platform === 'win32' || platform === 'windows'
}
