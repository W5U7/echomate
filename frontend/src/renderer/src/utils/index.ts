import { getApiOrigin } from '@renderer/config/runtime'
import { ApiRequestError } from '@renderer/types/common'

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
  if (url.startsWith('blob:') || url.startsWith('data:')) return url

  const apiOrigin = getApiOrigin()
  if (/^https?:\/\//i.test(url)) return url

  if (!apiOrigin) return url
  return new URL(url.startsWith('/') ? url : `/${url}`, apiOrigin).toString()
}
