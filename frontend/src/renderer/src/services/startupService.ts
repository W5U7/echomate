import { apiRequest } from '@renderer/services/util/api'

const BACKEND_READY_RETRY_DELAY_MS = 600
const BACKEND_READY_TIMEOUT_MS = 1800
const BACKEND_READY_MAX_ATTEMPTS = 5

export interface SystemReadyResponse {
  status: 'ready'
  service: 'backend_cloud'
  debug_enabled: boolean
}

let backendReadyPromise: Promise<SystemReadyResponse> | null = null

export function resetBackendReadyState(): void {
  backendReadyPromise = null
}

export function ensureBackendReady(): Promise<SystemReadyResponse> {
  if (!backendReadyPromise) {
    backendReadyPromise = waitForBackendReady().catch((error) => {
      backendReadyPromise = null
      throw error
    })
  }
  return backendReadyPromise
}

async function waitForBackendReady(): Promise<SystemReadyResponse> {
  let lastError: unknown
  for (let attempt = 0; attempt < BACKEND_READY_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await apiRequest<SystemReadyResponse>('/system/ready', {
        timeout: BACKEND_READY_TIMEOUT_MS
      })
    } catch (error) {
      lastError = error
      if (attempt + 1 < BACKEND_READY_MAX_ATTEMPTS) {
        await delay(BACKEND_READY_RETRY_DELAY_MS)
      }
    }
  }
  throw lastError
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}
