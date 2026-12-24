import {
  cacheCurrentUser,
  markSessionActive,
  markSessionExpired
} from '@renderer/services/authSessionStateStore'
import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { resetChatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import type { UserMeResponse } from '@renderer/types/authServiceType'

export type SessionEndReason = 'expired' | 'logout'

export interface ExpireSessionOptions {
  reason?: SessionEndReason
  notifyMain?: boolean
}

type SessionExpiredNavigator = (reason: SessionEndReason) => Promise<void> | void

let sessionExpiredNavigator: SessionExpiredNavigator | null = null
let expirationPromise: Promise<void> | null = null
let sessionEpoch = 0

export function setSessionExpiredNavigator(navigator: SessionExpiredNavigator | null): void {
  sessionExpiredNavigator = navigator
}

export function getSessionEpoch(): number {
  return sessionEpoch
}

export function advanceSessionEpoch(): number {
  sessionEpoch += 1
  return sessionEpoch
}

export function activateSession(user?: UserMeResponse): void {
  sessionEpoch += 1
  markSessionActive()
  if (user) cacheCurrentUser(user)
  chatStreamManager.connect()
}

export function expireSession(options: ExpireSessionOptions = {}): Promise<void> {
  if (expirationPromise) return expirationPromise

  const reason: SessionEndReason = options.reason ?? 'expired'
  const notifyMain = options.notifyMain ?? true
  sessionEpoch += 1
  const targetEpoch = sessionEpoch

  markSessionExpired()
  resetChatWorkspaceStore()
  chatStreamManager.disconnect()

  expirationPromise = Promise.resolve()
    .then(() => notifyMainSessionEnded(notifyMain))
    .then(() => {
      if (sessionEpoch !== targetEpoch) return
      return sessionExpiredNavigator?.(reason)
    })
    .finally(() => {
      expirationPromise = null
    })
  return expirationPromise
}

async function notifyMainSessionEnded(notifyMain: boolean): Promise<void> {
  if (notifyMain && window.api?.auth?.notifySessionEnded) {
    try {
      await window.api.auth.notifySessionEnded()
      return
    } catch (error) {
      console.warn('[Session] failed to notify main process of session end', error)
    }
  }

  try {
    await window.api?.screenObservation?.clearSessionGrants()
  } catch (error) {
    console.warn('[Session] failed to clear screen-observation grants', error)
  }
}
