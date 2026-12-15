import process from 'node:process'

type NativeWindowPlatform = NodeJS.Platform | 'windows' | 'macos'

export async function getForegroundWindowHandle(): Promise<string | null> {
  const { activeWindow } = await import('get-windows')
  const foregroundWindow = await activeWindow({
    accessibilityPermission: false,
    screenRecordingPermission: false
  })
  if (!foregroundWindow) return null

  return normalizeNativeWindowId(foregroundWindow.id, foregroundWindow.platform)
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

export function normalizeNativeWindowId(
  value: number | string,
  platform: NativeWindowPlatform
): string | null {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || !Number.isFinite(value))) {
    return null
  }

  try {
    const id = BigInt(value)
    return isWindows(platform) ? BigInt.asUintN(32, id).toString() : id.toString()
  } catch {
    return null
  }
}

function isWindows(platform: NativeWindowPlatform): boolean {
  return platform === 'win32' || platform === 'windows'
}
