export const DEFAULT_SERVER_API_ORIGIN = 'http://localhost:8000'
export const DESKTOP_API_PROTOCOL_SCHEME = 'echomate-api'
export const DESKTOP_API_PROTOCOL_HOST = 'backend'
export const DESKTOP_API_PROTOCOL_ORIGIN = `${DESKTOP_API_PROTOCOL_SCHEME}://${DESKTOP_API_PROTOCOL_HOST}`

export function normalizeServerApiOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password ||
    (parsed.pathname !== '/' && parsed.pathname !== '') ||
    parsed.search ||
    parsed.hash
  ) {
    return null
  }

  return parsed.origin
}

export function isValidServerApiPath(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value !== value.trim()) return false
  if (hasControlCharacters(value)) return false
  if (!value.startsWith('/')) return false
  if (value.startsWith('//')) return false
  if (value.includes('://')) return false

  const pathname = value.split(/[?#]/, 1)[0]
  if (pathname.includes('\\') || pathname.includes('//')) return false
  const segments = pathname.split('/')
  if (segments.some((segment) => segment === '.' || segment === '..')) return false

  return true
}

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}
