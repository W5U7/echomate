import { getCurrentUserMe } from '@renderer/services/authService'
import {
  cacheCurrentUser,
  cacheSessionState,
  getCachedCurrentUser,
  getCachedSessionState,
  type AuthSessionState
} from '@renderer/services/authSessionStateStore'
import { getSessionEpoch } from '@renderer/services/sessionCoordinator'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import { ApiAuthenticationExpiredError } from '@renderer/types/common'

let sessionStateRequest: Promise<AuthSessionState> | null = null
let currentUserRequest: Promise<UserMeResponse> | null = null

export async function resolveSessionState(): Promise<AuthSessionState> {
  const cachedSessionState = getCachedSessionState()
  if (cachedSessionState) return cachedSessionState

  if (!sessionStateRequest) {
    const startEpoch = getSessionEpoch()
    sessionStateRequest = fetchSessionState(startEpoch)
      .then((state) => {
        if (getSessionEpoch() === startEpoch) {
          cacheSessionState(state)
          return state
        }
        return getCachedSessionState() ?? state
      })
      .finally(() => {
        sessionStateRequest = null
      })
  }

  return sessionStateRequest
}

export async function ensureCurrentUser(options?: { force?: boolean }): Promise<UserMeResponse> {
  if (!options?.force) {
    const cached = getCachedCurrentUser()
    if (cached) return cached
  }

  if (!currentUserRequest) {
    const startEpoch = getSessionEpoch()
    currentUserRequest = getCurrentUserMe()
      .then((user) => {
        if (getSessionEpoch() === startEpoch) {
          cacheCurrentUser(user)
          cacheSessionState('active')
        }
        return user
      })
      .finally(() => {
        currentUserRequest = null
      })
  }

  return currentUserRequest
}

async function fetchSessionState(startEpoch: number): Promise<AuthSessionState> {
  try {
    const user = await getCurrentUserMe()
    if (getSessionEpoch() === startEpoch) {
      cacheCurrentUser(user)
    }
    return 'active'
  } catch (error) {
    if (getSessionEpoch() === startEpoch) {
      cacheCurrentUser(null)
    }
    if (error instanceof ApiAuthenticationExpiredError) {
      return 'expired'
    }
    throw error
  }
}
