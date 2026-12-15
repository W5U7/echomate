const DEFAULT_API_ORIGIN = 'http://localhost:8000'

export const API_ORIGIN = normalizeApiOrigin(import.meta.env.VITE_API_ORIGIN)
export const API_BASE_URL = `${API_ORIGIN}/api`

export function resolveApiUrl(path: string): string {
  const normalizedPath = path.trim().replace(/^\/+/, '')
  return new URL(`${API_BASE_URL}/${normalizedPath}`, window.location.origin).toString()
}

export function getApiOrigin(): string {
  return API_ORIGIN
}

function normalizeApiOrigin(value?: string): string {
  return value?.trim().replace(/\/+$/, '') || DEFAULT_API_ORIGIN
}
