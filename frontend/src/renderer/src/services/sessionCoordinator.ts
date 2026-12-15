import {
  cacheCurrentUser,
  markSessionActive,
  markSessionExpired
} from '@renderer/services/authSessionStateStore'
import { chatStreamManager } from '@renderer/services/chatStreamManager'
import type { UserMeResponse } from '@renderer/types/authServiceType'

type SessionExpiredNavigator = () => Promise<void> | void

let sessionExpiredNavigator: SessionExpiredNavigator | null = null
let expirationPromise: Promise<void> | null = null

export function setSessionExpiredNavigator(navigator: SessionExpiredNavigator | null): void {
  sessionExpiredNavigator = navigator
}

export function activateSession(user?: UserMeResponse): void {
  markSessionActive()
  if (user) cacheCurrentUser(user)
  chatStreamManager.connect()
}

export function expireSession(): Promise<void> {
  if (expirationPromise) return expirationPromise

  markSessionExpired()
  chatStreamManager.disconnect()
  expirationPromise = Promise.resolve()
    .then(clearScreenObservationSessionGrants)
    .then(() => sessionExpiredNavigator?.())
    .finally(() => {
      expirationPromise = null
    })
  return expirationPromise
}

async function clearScreenObservationSessionGrants(): Promise<void> {
  try {
    await window.api.screenObservation.clearSessionGrants()
  } catch (error) {
    console.warn('[Session] failed to clear screen-observation grants', error)
  }
}
