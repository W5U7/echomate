import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiNetworkError, ApiServerError } from '@renderer/types/common'
import { isSafeAppPath } from '@renderer/utils/authRedirect'

const expireSessionMock = vi.fn<() => Promise<void>>(async () => undefined)

vi.mock('@renderer/services/sessionCoordinator', () => ({
  expireSession: () => expireSessionMock()
}))

import { apiRequest, resetApiAuthRefreshStateForTests, setApiClientAdapterForTests } from './api'

describe('apiRequest error handling and auth 401 classification', () => {
  let originalAdapter: ReturnType<typeof setApiClientAdapterForTests>

  beforeEach(() => {
    expireSessionMock.mockClear()
    resetApiAuthRefreshStateForTests()
    originalAdapter = setApiClientAdapterForTests(undefined)
  })

  afterEach(() => {
    setApiClientAdapterForTests(originalAdapter)
    vi.restoreAllMocks()
  })

  it('does not refresh token or log out on 401 INVALID_CURRENT_PASSWORD', async () => {
    const postSpy = vi.spyOn(axios, 'post')
    setApiClientAdapterForTests(async (config) => {
      throw new axios.AxiosError(
        'Request failed with status code 401',
        'ERR_BAD_REQUEST',
        config,
        null,
        {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config,
          data: {
            success: false,
            message: '当前密码错误',
            error: {
              code: 'INVALID_CURRENT_PASSWORD',
              details: null
            },
            meta: { trace_id: 'trace-1' }
          }
        }
      )
    })

    await expect(
      apiRequest('/auth/change-password', {
        method: 'POST',
        body: {
          current_password: 'wrong',
          new_password: 'NewPassword123',
          confirm_password: 'NewPassword123'
        }
      })
    ).rejects.toMatchObject({
      code: 'INVALID_CURRENT_PASSWORD',
      message: '当前密码错误',
      status: 401
    })

    expect(postSpy).not.toHaveBeenCalled()
    expect(expireSessionMock).not.toHaveBeenCalled()
  })

  it('syncs main auth generation before first request so re-login or late window still refreshes on 401', async () => {
    const beginRefresh = vi.fn(async (seenGeneration: number) => ({
      status: seenGeneration < 2 ? ('already-refreshed' as const) : ('run' as const),
      generation: 2,
      leaseId: seenGeneration < 2 ? undefined : 9
    }))
    const finishRefresh = vi.fn(async () => ({ generation: 3 }))
    const getGeneration = vi.fn(async () => 2)
    vi.stubGlobal('window', {
      api: {
        auth: {
          getGeneration,
          beginRefresh,
          finishRefresh
        }
      }
    })

    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({
      status: 200,
      data: {
        success: true,
        message: 'ok',
        data: { user: { id: 1, account: 'tester', nickname: 'T' } },
        meta: { trace_id: 't-refresh' }
      }
    })

    let calls = 0
    setApiClientAdapterForTests(async (config) => {
      calls += 1
      if (calls === 1) {
        throw new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config,
          data: {
            success: false,
            message: 'expired',
            error: { code: 'TOKEN_EXPIRED', details: null },
            meta: { trace_id: 't-1' }
          }
        })
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          success: true,
          message: 'ok',
          data: { ok: true },
          meta: { trace_id: 't-2' }
        }
      }
    })

    const result = await apiRequest<{ ok: boolean }>('/aichat/characters')
    expect(result).toEqual({ ok: true })
    expect(getGeneration).toHaveBeenCalledTimes(1)
    expect(beginRefresh).toHaveBeenCalledWith(2)
    expect(postSpy).toHaveBeenCalledTimes(1)
    expect(finishRefresh).toHaveBeenCalledWith({ leaseId: 9, succeeded: true, expired: false })
    expect(expireSessionMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('does not log out waiting window when coordinated refresh reports transient failure', async () => {
    vi.stubGlobal('window', {
      api: {
        auth: {
          getGeneration: vi.fn(async () => 1),
          beginRefresh: vi.fn(async () => ({
            status: 'failed' as const,
            generation: 1,
            expired: false
          })),
          finishRefresh: vi.fn(async () => ({ generation: 1 }))
        }
      }
    })

    setApiClientAdapterForTests(async (config) => {
      throw new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config,
        data: {
          success: false,
          message: 'expired',
          error: { code: 'TOKEN_EXPIRED', details: null },
          meta: { trace_id: 't-1' }
        }
      })
    })

    await expect(apiRequest('/aichat/characters')).rejects.toBeInstanceOf(ApiNetworkError)
    expect(expireSessionMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('reads latest main auth generation for subsequent requests after another window refreshes', async () => {
    let mainGeneration = 0
    const getGeneration = vi.fn(async () => mainGeneration)
    const beginRefresh = vi.fn(async (seenGeneration: number) => {
      if (seenGeneration < mainGeneration) {
        return {
          status: 'already-refreshed' as const,
          generation: mainGeneration
        }
      }
      return {
        status: 'run' as const,
        generation: mainGeneration,
        leaseId: 12
      }
    })
    const finishRefresh = vi.fn(async ({ succeeded }: { succeeded: boolean }) => {
      if (succeeded) mainGeneration += 1
      return { generation: mainGeneration }
    })

    vi.stubGlobal('window', {
      api: {
        auth: {
          getGeneration,
          beginRefresh,
          finishRefresh
        }
      }
    })

    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({
      status: 200,
      data: {
        success: true,
        message: 'ok',
        data: { user: { id: 1, account: 'tester', nickname: 'T' } },
        meta: { trace_id: 't-refresh-2' }
      }
    })

    let calls = 0
    setApiClientAdapterForTests(async (config) => {
      calls += 1
      // Call 1 succeeds at gen 0; Call 2 fails with 401 after another window refreshed to gen 1; Call 3 succeeds after gen 2 refresh
      if (calls === 2) {
        throw new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config,
          data: {
            success: false,
            message: 'expired',
            error: { code: 'TOKEN_EXPIRED', details: null },
            meta: { trace_id: 't-exp-2' }
          }
        })
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          success: true,
          message: 'ok',
          data: { call: calls },
          meta: { trace_id: `t-ok-${calls}` }
        }
      }
    })

    await expect(apiRequest<{ call: number }>('/aichat/characters')).resolves.toEqual({ call: 1 })
    // Another window refreshes the session in the background
    mainGeneration = 1

    // Later, the refreshed access token expires; this window must see generation 1 (not stale 0) and truly refresh
    await expect(apiRequest<{ call: number }>('/aichat/characters')).resolves.toEqual({ call: 3 })
    expect(beginRefresh).toHaveBeenCalledWith(1)
    expect(postSpy).toHaveBeenCalledTimes(1)
    expect(finishRefresh).toHaveBeenCalledWith({ leaseId: 12, succeeded: true, expired: false })
    expect(expireSessionMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('parses FastAPI native 422 validation responses without crashing as malformed envelope', async () => {
    setApiClientAdapterForTests(async (config) => {
      throw new axios.AxiosError(
        'Request failed with status code 422',
        'ERR_BAD_REQUEST',
        config,
        null,
        {
          status: 422,
          statusText: 'Unprocessable Entity',
          headers: {},
          config,
          data: {
            detail: [{ loc: ['body', 'account'], msg: '账号格式不正确', type: 'value_error' }]
          }
        }
      )
    })

    try {
      await apiRequest('/auth/login', {
        method: 'POST',
        body: { account: 'bad@email.com', password: 'x' }
      })
      expect.unreachable('expected apiRequest to reject')
    } catch (error) {
      expect(error).toBeInstanceOf(ApiServerError)
      const apiError = error as ApiServerError
      expect(apiError.code).toBe('VALIDATION_ERROR')
      expect(apiError.message).toBe('账号格式不正确')
      expect(apiError.status).toBe(422)
    }
  })
})

describe('authRedirect isSafeAppPath', () => {
  it('blocks protocol-relative paths and auth entry paths with queries', () => {
    expect(isSafeAppPath('/dashboard')).toBe(true)
    expect(isSafeAppPath('/contacts/7/profile/create')).toBe(true)
    expect(isSafeAppPath('//evil.com')).toBe(false)
    expect(isSafeAppPath('/\\evil.com')).toBe(false)
    expect(isSafeAppPath('/login')).toBe(false)
    expect(isSafeAppPath('/login?redirect=/dashboard')).toBe(false)
    expect(isSafeAppPath('/register#step2')).toBe(false)
    expect(isSafeAppPath('/forgot-password/')).toBe(false)
  })
})
