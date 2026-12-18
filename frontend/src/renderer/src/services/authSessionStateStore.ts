import type { UserMeResponse } from '@renderer/types/authServiceType'

export type AuthSessionState = 'active' | 'expired'

let cachedSessionState: AuthSessionState | null = null
let cachedCurrentUser: UserMeResponse | null = null
let localAuthRefreshGeneration: number | null = null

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

export function getLocalAuthRefreshGeneration(): number | null {
  return localAuthRefreshGeneration
}

export function setLocalAuthRefreshGeneration(generation: number | null): void {
  localAuthRefreshGeneration = generation
}

export function markSessionActive(): void {
  cacheSessionState('active')
  localAuthRefreshGeneration = null
}

export function markSessionExpired(): void {
  cacheSessionState('expired')
  cachedCurrentUser = null
  localAuthRefreshGeneration = null
}
