import { getApiOrigin, isDesktopApiProtocolActive } from '@renderer/config/runtime'
import { ApiRequestError } from '@renderer/types/common'
import {
  DESKTOP_API_PROTOCOL_ORIGIN,
  DESKTOP_API_PROTOCOL_SCHEME
} from '@shared/serverOriginContract'

export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError) {
    return error.message || fallback
  }

  if (error instanceof Error) {
    return error.message || fallback
  }

  return fallback
}

export function resolveMediaUrl(value?: string | null): string {
  const url = value?.trim()
  if (!url) return ''
  if (
    url.startsWith('blob:') ||
    url.startsWith('data:') ||
    url.startsWith(`${DESKTOP_API_PROTOCOL_SCHEME}://`) ||
    /^https?:\/\//i.test(url)
  ) {
    return url
  }

  const normalizedPath = url.startsWith('/') ? url : `/${url}`
  if (normalizedPath.startsWith('/api/') && isDesktopApiProtocolActive()) {
    return new URL(normalizedPath, DESKTOP_API_PROTOCOL_ORIGIN).toString()
  }

  const apiOrigin = getApiOrigin()
  if (!apiOrigin) return url
  return new URL(normalizedPath, apiOrigin).toString()
}
