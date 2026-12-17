import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiServerError } from '@renderer/types/common'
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
