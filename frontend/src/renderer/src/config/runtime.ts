import { ref } from 'vue'

import {
  DEFAULT_SERVER_API_ORIGIN,
  DESKTOP_API_PROTOCOL_ORIGIN,
  normalizeServerApiOrigin
} from '@shared/serverOriginContract'

const BUILD_DEFAULT_API_ORIGIN =
  normalizeServerApiOrigin(import.meta.env.VITE_API_ORIGIN) ?? DEFAULT_SERVER_API_ORIGIN

const activeApiOrigin = ref<string>(BUILD_DEFAULT_API_ORIGIN)
let originListenerRegistered = false

export function getDefaultApiOrigin(): string {
  return BUILD_DEFAULT_API_ORIGIN
}

export function getApiOrigin(): string {
  return activeApiOrigin.value
}

export function setRuntimeApiOrigin(value: string): string {
  const normalized = normalizeServerApiOrigin(value)
  if (!normalized) {
    throw new Error('INVALID_SERVER_API_ORIGIN')
  }
  activeApiOrigin.value = normalized
  return normalized
}

export async function initRuntimeServerOrigin(): Promise<string> {
  if (typeof window === 'undefined') {
    return activeApiOrigin.value
  }
  const serverConfig = window.api?.serverConfig
  if (!serverConfig) {
    return activeApiOrigin.value
  }

  if (!originListenerRegistered && typeof serverConfig.onOriginChanged === 'function') {
    originListenerRegistered = true
    serverConfig.onOriginChanged((nextOrigin) => {
      const normalized = normalizeServerApiOrigin(nextOrigin)
      if (normalized) {
        activeApiOrigin.value = normalized
      }
    })
  }

  try {
    const persisted = await serverConfig.getOrigin()
    const normalized = normalizeServerApiOrigin(persisted)
    if (normalized) {
      activeApiOrigin.value = normalized
    }
  } catch (error) {
    console.warn('[Runtime] failed to load persisted server origin, using default', error)
  }

  return activeApiOrigin.value
}

export function isDesktopApiProtocolActive(): boolean {
  return typeof window !== 'undefined' && typeof window.api?.serverConfig?.getOrigin === 'function'
}

export function resolveApiUrl(path: string): string {
  const normalizedPath = path.trim().replace(/^\/+/, '')
  const baseOrigin = isDesktopApiProtocolActive()
    ? DESKTOP_API_PROTOCOL_ORIGIN
    : activeApiOrigin.value
  return new URL(`${baseOrigin}/api/${normalizedPath}`).toString()
}
