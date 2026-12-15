import { getCurrentUserMe } from '@renderer/services/authService'
import {
  cacheCurrentUser,
  cacheSessionState,
  getCachedCurrentUser,
  getCachedSessionState,
  type AuthSessionState
} from '@renderer/services/authSessionStateStore'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import { ApiAuthenticationExpiredError } from '@renderer/types/common'

let sessionStateRequest: Promise<AuthSessionState> | null = null

export async function resolveSessionState(): Promise<AuthSessionState> {
  const cachedSessionState = getCachedSessionState()
  if (cachedSessionState) return cachedSessionState

  if (!sessionStateRequest) {
    sessionStateRequest = fetchSessionState()
      .then((state) => {
        cacheSessionState(state)
        return state
      })
      .finally(() => {
        sessionStateRequest = null
      })
  }

  return sessionStateRequest
}

export async function ensureCurrentUser(): Promise<UserMeResponse> {
  const cached = getCachedCurrentUser()
  if (cached) return cached

  const user = await getCurrentUserMe()
  cacheCurrentUser(user)
  cacheSessionState('active')
  return user
}

async function fetchSessionState(): Promise<AuthSessionState> {
  try {
    cacheCurrentUser(await getCurrentUserMe())
    return 'active'
  } catch (error) {
    cacheCurrentUser(null)
    if (error instanceof ApiAuthenticationExpiredError) {
      return 'expired'
    }
    throw error
  }
}
