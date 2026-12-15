import type { UserMeResponse } from '@renderer/types/authServiceType'

export type AuthSessionState = 'active' | 'expired'

let cachedSessionState: AuthSessionState | null = null
let cachedCurrentUser: UserMeResponse | null = null

export function getCachedSessionState(): AuthSessionState | null {
  return cachedSessionState
}

export function cacheSessionState(state: AuthSessionState): void {
  cachedSessionState = state
}

export function getCachedCurrentUser(): UserMeResponse | null {
  return cachedCurrentUser
}

export function cacheCurrentUser(user: UserMeResponse | null): void {
  cachedCurrentUser = user
}

export function markSessionActive(): void {
  cacheSessionState('active')
}

export function markSessionExpired(): void {
  cacheSessionState('expired')
  cachedCurrentUser = null
}
