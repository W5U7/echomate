import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { UserMeResponse } from '@renderer/types/authServiceType'

let mockEpoch = 1
const getCurrentUserMeMock = vi.fn<() => Promise<UserMeResponse>>()

vi.mock('@renderer/services/authService', () => ({
  getCurrentUserMe: () => getCurrentUserMeMock()
}))

vi.mock('@renderer/services/sessionCoordinator', () => ({
  getSessionEpoch: () => mockEpoch
}))

import { ensureCurrentUser } from './authSessionState'
import { cacheCurrentUser } from './authSessionStateStore'

function createUser(id: number, account: string): UserMeResponse {
  return {
    id,
    account,
    nickname: account,
    gender: null,
    birthday: null,
    avatar_url: null,
    last_login_at: null,
    created_at: '2026-12-24T00:00:00Z',
    updated_at: '2026-12-24T00:00:00Z'
  }
}

describe('authSessionState ensureCurrentUser epoch isolation', () => {
  beforeEach(() => {
    mockEpoch = 1
    getCurrentUserMeMock.mockReset()
    cacheCurrentUser(null)
  })

  it('starts a new request instead of reusing an in-flight promise from a previous sessionEpoch', async () => {
    const hooks: {
      resolveUserA: ((user: UserMeResponse) => void) | null
      resolveUserB: ((user: UserMeResponse) => void) | null
    } = {
      resolveUserA: null,
      resolveUserB: null
    }

    getCurrentUserMeMock
      .mockImplementationOnce(
        () =>
          new Promise<UserMeResponse>((resolve) => {
            hooks.resolveUserA = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<UserMeResponse>((resolve) => {
            hooks.resolveUserB = resolve
          })
      )

    const requestA = ensureCurrentUser({ force: true })

    // Simulate logout / account switch advancing sessionEpoch before requestA resolves
    mockEpoch = 2
    cacheCurrentUser(null)

    const requestB = ensureCurrentUser({ force: true })
    expect(getCurrentUserMeMock).toHaveBeenCalledTimes(2)

    hooks.resolveUserA?.(createUser(1, 'alice'))
    hooks.resolveUserB?.(createUser(2, 'bob'))

    await expect(requestA).resolves.toMatchObject({ id: 1, account: 'alice' })
    await expect(requestB).resolves.toMatchObject({ id: 2, account: 'bob' })
  })
})
