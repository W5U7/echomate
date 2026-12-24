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

let sessionStateRequest: { epoch: number; promise: Promise<AuthSessionState> } | null = null
let currentUserRequest: { epoch: number; promise: Promise<UserMeResponse> } | null = null

export async function resolveSessionState(): Promise<AuthSessionState> {
  const cachedSessionState = getCachedSessionState()
  if (cachedSessionState) return cachedSessionState

  const currentEpoch = getSessionEpoch()
  if (!sessionStateRequest || sessionStateRequest.epoch !== currentEpoch) {
    const startEpoch = currentEpoch
    const requestPromise = fetchSessionState(startEpoch)
      .then((state) => {
        if (getSessionEpoch() === startEpoch) {
          cacheSessionState(state)
          return state
        }
        return getCachedSessionState() ?? state
      })
      .finally(() => {
        if (sessionStateRequest?.promise === requestPromise) {
          sessionStateRequest = null
        }
      })
    sessionStateRequest = { epoch: startEpoch, promise: requestPromise }
  }

  return sessionStateRequest.promise
}

export async function ensureCurrentUser(options?: { force?: boolean }): Promise<UserMeResponse> {
  if (!options?.force) {
    const cached = getCachedCurrentUser()
    if (cached) return cached
  }

  const currentEpoch = getSessionEpoch()
  if (!currentUserRequest || currentUserRequest.epoch !== currentEpoch) {
    const startEpoch = currentEpoch
    const requestPromise = getCurrentUserMe()
      .then((user) => {
        if (getSessionEpoch() === startEpoch) {
          cacheCurrentUser(user)
          cacheSessionState('active')
        }
        return user
      })
      .finally(() => {
        if (currentUserRequest?.promise === requestPromise) {
          currentUserRequest = null
        }
      })
    currentUserRequest = { epoch: startEpoch, promise: requestPromise }
  }

  return currentUserRequest.promise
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
