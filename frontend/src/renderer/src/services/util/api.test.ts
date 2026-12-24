import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiNetworkError, ApiServerError } from '@renderer/types/common'
import { isSafeAppPath } from '@renderer/utils/authRedirect'
import { openGlobalChatEventsSSE } from '@renderer/services/chatStreamManager'

const expireSessionMock = vi.fn<() => Promise<void>>(async () => undefined)
let mockSessionEpoch = 0

vi.mock('@renderer/services/sessionCoordinator', () => ({
  expireSession: () => expireSessionMock(),
  getSessionEpoch: () => mockSessionEpoch
}))

import {
  apiRequest,
  createHttpStatusErrorForTests,
  refreshAccessToken,
  resetApiAuthRefreshStateForTests,
  setApiClientAdapterForTests
} from './api'

describe('apiRequest error handling and auth 401 classification', () => {
  let originalAdapter: ReturnType<typeof setApiClientAdapterForTests>

  beforeEach(() => {
    expireSessionMock.mockClear()
    mockSessionEpoch = 0
    resetApiAuthRefreshStateForTests()
    originalAdapter = setApiClientAdapterForTests(undefined)
  })

  afterEach(() => {
    setApiClientAdapterForTests(originalAdapter)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('does not refresh token or log out on 401 INVALID_CURRENT_PASSWORD', async () => {
    let refreshCalls = 0
    setApiClientAdapterForTests(async (request) => {
      if (request.path === '/auth/refresh') {
        refreshCalls += 1
      }
      throw createHttpStatusErrorForTests(401, {
        success: false,
        message: '当前密码错误',
        error: { code: 'INVALID_CURRENT_PASSWORD', details: null },
        meta: { trace_id: 'trace-1' }
      })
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

    expect(refreshCalls).toBe(0)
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
      api: { auth: { getGeneration, beginRefresh, finishRefresh } }
    })

    let calls = 0
    let refreshCalls = 0
    setApiClientAdapterForTests(async (request) => {
      if (request.path === '/auth/refresh') {
        refreshCalls += 1
        return {
          status: 200,
          data: {
            success: true,
            message: 'ok',
            data: { user: { id: 1, account: 'tester', nickname: 'T' } },
            meta: { trace_id: 't-refresh' }
          }
        }
      }
      calls += 1
      if (calls === 1) {
        throw createHttpStatusErrorForTests(401, {
          success: false,
          message: 'expired',
          error: { code: 'TOKEN_EXPIRED', details: null },
          meta: { trace_id: 't-1' }
        })
      }
      return {
        status: 200,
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
    expect(refreshCalls).toBe(1)
    expect(finishRefresh).toHaveBeenCalledWith({ leaseId: 9, succeeded: true, expired: false })
    expect(expireSessionMock).not.toHaveBeenCalled()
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

    setApiClientAdapterForTests(async () => {
      throw createHttpStatusErrorForTests(401, {
        success: false,
        message: 'expired',
        error: { code: 'TOKEN_EXPIRED', details: null },
        meta: { trace_id: 't-1' }
      })
    })

    await expect(apiRequest('/aichat/characters')).rejects.toBeInstanceOf(ApiNetworkError)
    expect(expireSessionMock).not.toHaveBeenCalled()
  })

  it('reads latest main auth generation for subsequent requests after another window refreshes', async () => {
    let mainGeneration = 0
    const getGeneration = vi.fn(async () => mainGeneration)
    const beginRefresh = vi.fn(async (seenGeneration: number) => {
      if (seenGeneration < mainGeneration) {
        return { status: 'already-refreshed' as const, generation: mainGeneration }
      }
      return { status: 'run' as const, generation: mainGeneration, leaseId: 12 }
    })
    const finishRefresh = vi.fn(async ({ succeeded }: { succeeded: boolean }) => {
      if (succeeded) mainGeneration += 1
      return { generation: mainGeneration }
    })

    vi.stubGlobal('window', {
      api: { auth: { getGeneration, beginRefresh, finishRefresh } }
    })

    let calls = 0
    let refreshCalls = 0
    setApiClientAdapterForTests(async (request) => {
      if (request.path === '/auth/refresh') {
        refreshCalls += 1
        return {
          status: 200,
          data: {
            success: true,
            message: 'ok',
            data: { user: { id: 1, account: 'tester', nickname: 'T' } },
            meta: { trace_id: 't-refresh-2' }
          }
        }
      }
      calls += 1
      if (calls === 2) {
        throw createHttpStatusErrorForTests(401, {
          success: false,
          message: 'expired',
          error: { code: 'TOKEN_EXPIRED', details: null },
          meta: { trace_id: 't-exp-2' }
        })
      }
      return {
        status: 200,
        data: {
          success: true,
          message: 'ok',
          data: { call: calls },
          meta: { trace_id: `t-ok-${calls}` }
        }
      }
    })

    await expect(apiRequest<{ call: number }>('/aichat/characters')).resolves.toEqual({ call: 1 })
    mainGeneration = 1
    await expect(apiRequest<{ call: number }>('/aichat/characters')).resolves.toEqual({ call: 3 })
    expect(beginRefresh).toHaveBeenCalledWith(1)
    expect(refreshCalls).toBe(1)
    expect(finishRefresh).toHaveBeenCalledWith({ leaseId: 12, succeeded: true, expired: false })
    expect(expireSessionMock).not.toHaveBeenCalled()
  })

  it('parses FastAPI native 422 validation responses without crashing as malformed envelope', async () => {
    setApiClientAdapterForTests(async () => {
      throw createHttpStatusErrorForTests(422, {
        detail: [{ loc: ['body', 'account'], msg: '账号格式不正确', type: 'value_error' }]
      })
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

  it('routes through echomate-api:// with credentials: omit in Electron desktop mode and falls back to active origin in browser mode', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          success: true,
          message: 'ok',
          data: { items: [1, 2] },
          meta: { trace_id: 't-desktop' }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })
    const eventSourceCtor = vi.fn(function (
      this: Record<string, unknown>,
      url: string,
      init?: EventSourceInit
    ) {
      this.url = url
      this.withCredentials = init?.withCredentials ?? false
      this.readyState = 0
      this.onopen = null
      this.onerror = null
      this.addEventListener = vi.fn()
      this.close = vi.fn()
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('EventSource', eventSourceCtor)

    // 1. Electron desktop runtime (window.api.serverConfig available)
    vi.stubGlobal('window', {
      api: {
        serverConfig: {
          getOrigin: vi.fn(async () => 'http://192.168.1.50:8000')
        }
      }
    })

    const result = await apiRequest<{ items: number[] }>('/usage/summary?tz=Asia%2FShanghai')
    expect(result).toEqual({ items: [1, 2] })
    expect(fetchMock).toHaveBeenCalledWith(
      'echomate-api://backend/api/usage/summary?tz=Asia%2FShanghai',
      expect.objectContaining({
        method: 'GET',
        credentials: 'omit'
      })
    )

    openGlobalChatEventsSSE('12-0')
    expect(eventSourceCtor).toHaveBeenLastCalledWith(
      'echomate-api://backend/api/aichat/events/stream?last_event_id=12-0',
      { withCredentials: false }
    )

    // 2. Browser / Vitest fallback (no window.api.serverConfig)
    vi.stubGlobal('window', {})
    await apiRequest<{ items: number[] }>('/usage/summary?tz=UTC')
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/usage/summary?tz=UTC',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include'
      })
    )

    openGlobalChatEventsSSE('15-0')
    expect(eventSourceCtor).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/aichat/events/stream?last_event_id=15-0',
      { withCredentials: true }
    )
  })

  it('skips expireSession when sessionEpoch advances during an in-flight 401 refresh failure', async () => {
    setApiClientAdapterForTests(async (request) => {
      if (request.path === '/auth/refresh') {
        // Server origin switch advances sessionEpoch while refresh is in flight
        mockSessionEpoch += 1
        throw createHttpStatusErrorForTests(401, {
          success: false,
          message: 'refresh expired on old origin',
          error: { code: 'TOKEN_EXPIRED', details: null },
          meta: { trace_id: 't-old-refresh' }
        })
      }
      throw createHttpStatusErrorForTests(401, {
        success: false,
        message: 'expired',
        error: { code: 'TOKEN_EXPIRED', details: null },
        meta: { trace_id: 't-old-req' }
      })
    })

    await expect(apiRequest('/aichat/characters')).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
      status: 401
    })
    expect(expireSessionMock).not.toHaveBeenCalled()
  })

  it('propagates AbortError during 401 refresh or retry instead of wrapping as CLIENT_REQUEST_ERROR', async () => {
    let callCount = 0
    setApiClientAdapterForTests(async (request) => {
      if (request.path === '/auth/refresh') {
        return {
          status: 200,
          data: {
            success: true,
            message: 'ok',
            data: { user: { id: 1, account: 'tester', nickname: 'T' } },
            meta: { trace_id: 't-refresh-abort' }
          }
        }
      }
      callCount += 1
      if (callCount === 1) {
        throw createHttpStatusErrorForTests(401, {
          success: false,
          message: 'expired',
          error: { code: 'TOKEN_EXPIRED', details: null },
          meta: { trace_id: 't-401-abort' }
        })
      }
      const abortError = new Error('The operation was aborted')
      abortError.name = 'AbortError'
      throw abortError
    })

    await expect(apiRequest('/usage/summary')).rejects.toMatchObject({
      name: 'AbortError'
    })
    expect(expireSessionMock).not.toHaveBeenCalled()
  })

  it('isolates browser-mode refreshAccessToken across sessionEpoch changes', async () => {
    const hooks: {
      resolveFirst: (() => void) | null
      resolveSecond: (() => void) | null
    } = {
      resolveFirst: null,
      resolveSecond: null
    }
    let refreshCalls = 0
    setApiClientAdapterForTests(async (request) => {
      if (request.path !== '/auth/refresh') {
        throw createHttpStatusErrorForTests(404, {})
      }
      refreshCalls += 1
      const callIndex = refreshCalls
      return new Promise((resolve) => {
        const complete = (): void =>
          resolve({
            status: 200,
            data: {
              success: true,
              message: 'ok',
              data: {
                user: { id: callIndex, account: `u${callIndex}`, nickname: `U${callIndex}` }
              },
              meta: { trace_id: `t-ref-${callIndex}` }
            }
          })
        if (callIndex === 1) hooks.resolveFirst = complete
        else hooks.resolveSecond = complete
      })
    })

    const first = refreshAccessToken()
    mockSessionEpoch += 1
    const second = refreshAccessToken()
    expect(refreshCalls).toBe(2)

    hooks.resolveFirst?.()
    hooks.resolveSecond?.()
    await Promise.all([first, second])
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
