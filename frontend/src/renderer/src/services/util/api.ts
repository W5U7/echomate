import { getApiOrigin, isDesktopApiProtocolActive, resolveApiUrl } from '@renderer/config/runtime'
import {
  cacheCurrentUser,
  getLocalAuthRefreshGeneration,
  setLocalAuthRefreshGeneration
} from '@renderer/services/authSessionStateStore'
import { expireSession, getSessionEpoch } from '@renderer/services/sessionCoordinator'
import {
  ApiAuthenticationExpiredError,
  ApiMalformedResponseError,
  ApiNetworkError,
  ApiRequestError,
  ApiServerError,
  type ApiMeta
} from '@renderer/types/common'
import type { AuthSessionResponse } from '@renderer/types/authServiceType'
import { isRecord } from '@shared/guards'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type RequestBody = object | FormData | string | number | boolean | null

interface RequestOptions<TBody = RequestBody> {
  method?: HttpMethod
  body?: TBody
  headers?: Record<string, string>
  timeout?: number
  signal?: AbortSignal
}

export interface ApiHttpTransportRequest {
  url: string
  path: string
  method: HttpMethod
  body?: RequestBody
  headers: Record<string, string>
  timeout: number
  signal?: AbortSignal
}

export interface ApiHttpTransportResponse {
  status: number
  data: unknown
}

export type ApiHttpTransport = (
  request: ApiHttpTransportRequest
) => Promise<ApiHttpTransportResponse>

const DEFAULT_TIMEOUT_MS = 15000

const AUTH_ENDPOINT_PATHS = new Set([
  '/auth/register',
  '/auth/login',
  '/auth/password-reset/question',
  '/auth/password-reset/confirm',
  '/auth/logout',
  '/auth/refresh',
  '/system/ready'
])

// 401 codes representing credential verification failures rather than an expired session token.
const NON_SESSION_UNAUTHORIZED_CODES = new Set([
  'INVALID_CURRENT_PASSWORD',
  'INVALID_PASSWORD_RESET_ANSWER'
])

class HttpStatusError extends Error {
  readonly status: number
  readonly data: unknown

  constructor(status: number, data: unknown) {
    super(`Request failed with status code ${status}`)
    this.name = 'HttpStatusError'
    this.status = status
    this.data = data
  }
}

class HttpTransportError extends Error {
  readonly code: 'ECONNABORTED' | 'ERR_NETWORK'

  constructor(message: string, code: 'ECONNABORTED' | 'ERR_NETWORK') {
    super(message)
    this.name = 'HttpTransportError'
    this.code = code
  }
}

let customTransport: ApiHttpTransport | undefined
let refreshPromiseState: { epoch: number; promise: Promise<void> } | null = null

async function defaultFetchTransport(
  request: ApiHttpTransportRequest
): Promise<ApiHttpTransportResponse> {
  const controller = new AbortController()
  let timedOut = false
  let abortedExternally = false
  const externalSignal = request.signal
  const onExternalAbort = (): void => {
    abortedExternally = true
    controller.abort()
  }
  if (externalSignal) {
    if (externalSignal.aborted) {
      abortedExternally = true
      controller.abort()
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  const timer =
    request.timeout > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort()
        }, request.timeout)
      : null

  const headers = new Headers(request.headers)
  let fetchBody: BodyInit | undefined
  if (request.body !== undefined && request.body !== null && request.method !== 'GET') {
    if (request.body instanceof FormData) {
      fetchBody = request.body
    } else if (typeof request.body === 'string') {
      fetchBody = request.body
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json')
      }
    } else {
      fetchBody = JSON.stringify(request.body)
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json')
      }
    }
  }

  let response: Response
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers,
      body: fetchBody,
      credentials: isDesktopApiProtocolActive() ? 'omit' : 'include',
      signal: controller.signal
    })
  } catch (error) {
    if (abortedExternally) {
      const abortErr = new Error('请求已取消')
      abortErr.name = 'AbortError'
      throw abortErr
    }
    if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
      throw new HttpTransportError('请求超时', 'ECONNABORTED')
    }
    throw new HttpTransportError(
      error instanceof Error && error.message ? error.message : '网络请求失败',
      'ERR_NETWORK'
    )
  } finally {
    if (timer !== null) clearTimeout(timer)
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort)
    }
  }

  let data: unknown = null
  const rawText = await response.text()
  if (rawText) {
    try {
      data = JSON.parse(rawText) as unknown
    } catch {
      data = rawText
    }
  }

  if (!response.ok) {
    throw new HttpStatusError(response.status, data)
  }

  return { status: response.status, data }
}

async function sendHttpRequest(
  request: ApiHttpTransportRequest
): Promise<ApiHttpTransportResponse> {
  if (customTransport) {
    return customTransport(request)
  }
  return defaultFetchTransport(request)
}

async function readLatestAuthRefreshGeneration(): Promise<number> {
  const authBridge = typeof window !== 'undefined' ? window.api?.auth : undefined
  if (!authBridge?.getGeneration) {
    const existing = getLocalAuthRefreshGeneration()
    if (existing !== null) return existing
    setLocalAuthRefreshGeneration(0)
    return 0
  }

  try {
    const generation = await authBridge.getGeneration()
    const normalized =
      typeof generation === 'number' && Number.isInteger(generation) && generation >= 0
        ? generation
        : 0
    const current = getLocalAuthRefreshGeneration()
    const resolved = current === null ? normalized : Math.max(current, normalized)
    setLocalAuthRefreshGeneration(resolved)
    return resolved
  } catch (error) {
    console.warn('[API] failed to sync auth refresh generation', error)
    return getLocalAuthRefreshGeneration() ?? 0
  }
}

async function syncAuthRefreshGeneration(): Promise<number> {
  const existing = getLocalAuthRefreshGeneration()
  if (existing !== null) return existing
  return readLatestAuthRefreshGeneration()
}

async function executeHttpRefresh(): Promise<void> {
  try {
    const response = await sendHttpRequest({
      url: resolveApiUrl('/auth/refresh'),
      path: '/auth/refresh',
      method: 'POST',
      body: {},
      headers: {},
      timeout: DEFAULT_TIMEOUT_MS
    })
    const session = readSuccessEnvelope<AuthSessionResponse>(response.data, {
      status: response.status,
      context: 'POST /auth/refresh'
    })
    if (session?.user) {
      cacheCurrentUser(session.user)
    }
  } catch (error: unknown) {
    throw toApiRequestError(error, {
      context: 'POST /auth/refresh',
      authenticationExpiredOnUnauthorized: true
    })
  }
}

async function runCoordinatedRefresh(requestSeenGeneration?: number): Promise<void> {
  const authBridge = typeof window !== 'undefined' ? window.api?.auth : undefined
  if (!authBridge?.beginRefresh || !authBridge?.finishRefresh) {
    await executeHttpRefresh()
    return
  }

  const seenGeneration =
    typeof requestSeenGeneration === 'number'
      ? requestSeenGeneration
      : await syncAuthRefreshGeneration()

  let turn: Awaited<ReturnType<typeof authBridge.beginRefresh>>
  try {
    turn = await authBridge.beginRefresh(seenGeneration)
  } catch (error) {
    console.warn('[API] auth refresh lock unavailable, falling back to local refresh', error)
    await executeHttpRefresh()
    return
  }

  const currentLocal = getLocalAuthRefreshGeneration() ?? 0
  if (turn.status === 'already-refreshed') {
    setLocalAuthRefreshGeneration(Math.max(currentLocal, turn.generation))
    return
  }

  if (turn.status === 'failed') {
    setLocalAuthRefreshGeneration(Math.max(currentLocal, turn.generation))
    if (turn.expired) {
      throw new ApiAuthenticationExpiredError('登录状态已过期，请重新登录', {
        code: 'AUTH_REFRESH_FAILED',
        details: null,
        traceId: null,
        status: 401
      })
    }
    throw new ApiNetworkError('登录状态刷新暂时失败，请稍后重试', {
      details: null,
      traceId: null
    })
  }

  const leaseId = turn.leaseId
  let succeeded = false
  let expired = false
  try {
    await executeHttpRefresh()
    succeeded = true
  } catch (error) {
    if (error instanceof ApiAuthenticationExpiredError) {
      expired = true
    }
    throw error
  } finally {
    if (typeof leaseId === 'number') {
      try {
        const finished = await authBridge.finishRefresh({ leaseId, succeeded, expired })
        const latestLocal = getLocalAuthRefreshGeneration() ?? 0
        setLocalAuthRefreshGeneration(Math.max(latestLocal, finished.generation))
      } catch (finishError) {
        console.warn('[API] failed to release auth refresh lock', finishError)
      }
    }
  }
}

export async function refreshAccessToken(seenGeneration?: number): Promise<void> {
  const currentEpoch = getSessionEpoch()
  if (!refreshPromiseState || refreshPromiseState.epoch !== currentEpoch) {
    const requestPromise = runCoordinatedRefresh(seenGeneration).finally(() => {
      if (refreshPromiseState?.promise === requestPromise) {
        refreshPromiseState = null
      }
    })
    refreshPromiseState = { epoch: currentEpoch, promise: requestPromise }
  }

  return refreshPromiseState.promise
}

export function resetApiAuthRefreshStateForTests(): void {
  refreshPromiseState = null
  setLocalAuthRefreshGeneration(null)
}

export function setApiClientAdapterForTests(
  transport: ApiHttpTransport | undefined
): ApiHttpTransport | undefined {
  const previous = customTransport
  customTransport = transport
  return previous
}

export async function apiRequest<TResponse, TBody = RequestBody>(
  path: string,
  options: RequestOptions<TBody> = {}
): Promise<TResponse> {
  const method = options.method || 'GET'
  const requestPath = resolveRequestPath(path)
  const isAuthEndpoint = AUTH_ENDPOINT_PATHS.has(requestPath)
  const requestSessionEpoch = getSessionEpoch()
  const requestOrigin = getApiOrigin()
  const authGeneration = isAuthEndpoint ? undefined : await readLatestAuthRefreshGeneration()
  const request: ApiHttpTransportRequest = {
    url: resolveApiUrl(path),
    path: requestPath,
    method,
    body: options.body as RequestBody | undefined,
    headers: options.headers ? { ...options.headers } : {},
    timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    ...(options.signal ? { signal: options.signal } : {})
  }
  const context = `${method} ${requestPath}`

  try {
    let response: ApiHttpTransportResponse
    try {
      response = await sendHttpRequest(request)
    } catch (error) {
      if (
        error instanceof HttpStatusError &&
        error.status === 401 &&
        !isAuthEndpoint &&
        !isNonSessionUnauthorizedCode(extractServerErrorCode(error.data))
      ) {
        try {
          await refreshAccessToken(authGeneration)
          response = await sendHttpRequest(request)
        } catch (refreshOrRetryError) {
          if (refreshOrRetryError instanceof Error && refreshOrRetryError.name === 'AbortError') {
            throw refreshOrRetryError
          }
          const retryErrorCode =
            refreshOrRetryError instanceof HttpStatusError
              ? extractServerErrorCode(refreshOrRetryError.data)
              : refreshOrRetryError instanceof ApiRequestError
                ? refreshOrRetryError.code
                : null
          const apiError = toApiRequestError(refreshOrRetryError, {
            context,
            authenticationExpiredOnUnauthorized: !isNonSessionUnauthorizedCode(retryErrorCode)
          })
          if (
            apiError instanceof ApiAuthenticationExpiredError &&
            getSessionEpoch() === requestSessionEpoch &&
            getApiOrigin() === requestOrigin
          ) {
            await expireSession()
          }
          throw apiError
        }
      } else {
        throw error
      }
    }

    return readSuccessEnvelope<TResponse>(response.data, {
      status: response.status,
      context: `${method} ${path}`
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw error
    }
    if (error instanceof ApiRequestError) {
      throw error
    }

    throw toApiRequestError(error, {
      context: `${method} ${path}`,
      authenticationExpiredOnUnauthorized: false
    })
  }
}

export function createHttpStatusErrorForTests(status: number, data: unknown): Error {
  return new HttpStatusError(status, data)
}

function readSuccessEnvelope<TResponse>(
  payload: unknown,
  options: { status: number | null; context: string }
): TResponse {
  if (!isRecord(payload)) {
    throw malformedResponse(options, '响应体不是对象')
  }

  if (payload.success === false) {
    throw readErrorEnvelope(payload, options.status)
  }

  if (payload.success !== true) {
    throw malformedResponse(options, '缺少 success=true')
  }

  if (typeof payload.message !== 'string') {
    throw malformedResponse(options, 'message 不是字符串')
  }

  if (!hasOwn(payload, 'data')) {
    throw malformedResponse(options, '缺少 data 字段')
  }

  readMeta(payload.meta, options)
  return payload.data as TResponse
}

function toApiRequestError(
  error: unknown,
  options: { context: string; authenticationExpiredOnUnauthorized: boolean }
): ApiRequestError {
  if (error instanceof ApiRequestError) {
    return error
  }

  if (error instanceof HttpTransportError) {
    return new ApiNetworkError(
      error.code === 'ECONNABORTED' ? '请求超时' : error.message || '网络请求失败',
      {
        details: {
          error_code: error.code,
          context: options.context
        },
        traceId: null
      }
    )
  }

  if (error instanceof HttpStatusError) {
    const serverError = parseHttpErrorResponse(error.data, error.status)
    if (
      error.status === 401 &&
      options.authenticationExpiredOnUnauthorized &&
      !isNonSessionUnauthorizedCode(serverError.code)
    ) {
      return new ApiAuthenticationExpiredError(serverError.message, {
        code: serverError.code,
        details: serverError.details,
        traceId: serverError.traceId,
        status: error.status
      })
    }
    return serverError
  }

  return new ApiRequestError('请求错误', {
    code: 'CLIENT_REQUEST_ERROR',
    details: {
      error_type: error instanceof Error ? error.name : typeof error
    },
    traceId: null,
    status: null
  })
}

function parseHttpErrorResponse(payload: unknown, status: number | null): ApiRequestError {
  if (isStandardErrorEnvelope(payload)) {
    return readErrorEnvelope(payload, status)
  }

  if (status === 422 && isRecord(payload) && Array.isArray(payload.detail)) {
    return new ApiServerError(extractValidationDetailMessage(payload.detail), {
      code: 'VALIDATION_ERROR',
      details: payload.detail,
      traceId: null,
      status
    })
  }

  if (isRecord(payload) && typeof payload.detail === 'string' && payload.detail.trim()) {
    return new ApiServerError(payload.detail.trim(), {
      code: status ? `HTTP_${status}` : 'HTTP_ERROR',
      details: null,
      traceId: null,
      status
    })
  }

  return new ApiServerError(fallbackHttpStatusMessage(status), {
    code: status ? `HTTP_${status}` : 'HTTP_ERROR',
    details: null,
    traceId: null,
    status
  })
}

function isStandardErrorEnvelope(payload: unknown): payload is Record<string, unknown> {
  return (
    isRecord(payload) &&
    payload.success === false &&
    typeof payload.message === 'string' &&
    isRecord(payload.error) &&
    typeof payload.error.code === 'string' &&
    payload.error.code.trim().length > 0 &&
    hasOwn(payload.error, 'details') &&
    isRecord(payload.meta) &&
    hasOwn(payload.meta, 'trace_id')
  )
}

function extractValidationDetailMessage(details: unknown[]): string {
  for (const item of details) {
    if (isRecord(item) && typeof item.msg === 'string' && item.msg.trim()) {
      return item.msg.trim()
    }
  }
  return '请求参数格式不正确，请检查输入内容'
}

function fallbackHttpStatusMessage(status: number | null): string {
  if (status === 401) return '登录状态已过期，请重新登录'
  if (status === 403) return '没有权限执行该操作'
  if (status === 404) return '请求的资源不存在'
  if (status === 413) return '上传内容过大'
  if (status === 422) return '请求参数格式不正确'
  if (status === 429) return '请求过于频繁，请稍后重试'
  if (status && status >= 500) return '服务端暂时异常，请稍后重试'
  return '请求失败，请稍后重试'
}

function extractServerErrorCode(payload: unknown): string | null {
  if (!isRecord(payload) || !isRecord(payload.error)) return null
  return typeof payload.error.code === 'string' ? payload.error.code : null
}

function isNonSessionUnauthorizedCode(code: string | null): boolean {
  return code !== null && NON_SESSION_UNAUTHORIZED_CODES.has(code)
}

function readErrorEnvelope(payload: unknown, status: number | null): ApiRequestError {
  const options = { status, context: 'error response' }
  if (!isRecord(payload)) {
    throw malformedResponse(options, '错误响应体不是对象')
  }

  if (payload.success !== false) {
    throw malformedResponse(options, '缺少 success=false')
  }

  if (typeof payload.message !== 'string') {
    throw malformedResponse(options, 'message 不是字符串')
  }

  if (!isRecord(payload.error)) {
    throw malformedResponse(options, 'error 不是对象')
  }

  if (typeof payload.error.code !== 'string' || payload.error.code.trim().length === 0) {
    throw malformedResponse(options, 'error.code 不是非空字符串')
  }

  if (!hasOwn(payload.error, 'details')) {
    throw malformedResponse(options, '缺少 error.details 字段')
  }

  const meta = readMeta(payload.meta, options)
  return new ApiServerError(payload.message, {
    code: payload.error.code,
    details: payload.error.details,
    traceId: meta.trace_id,
    status
  })
}

function readMeta(payload: unknown, options: { status: number | null; context: string }): ApiMeta {
  if (!isRecord(payload)) {
    throw malformedResponse(options, 'meta 不是对象')
  }

  if (!hasOwn(payload, 'trace_id')) {
    throw malformedResponse(options, '缺少 meta.trace_id 字段')
  }

  if (payload.trace_id !== null && typeof payload.trace_id !== 'string') {
    throw malformedResponse(options, 'meta.trace_id 不是字符串或 null')
  }

  return { trace_id: payload.trace_id }
}

function malformedResponse(
  options: { status: number | null; context: string },
  reason: string
): ApiMalformedResponseError {
  return new ApiMalformedResponseError(`API 响应结构不合法：${options.context}，${reason}`, {
    details: {
      context: options.context,
      reason
    },
    traceId: null,
    status: options.status
  })
}

function resolveRequestPath(rawUrl: string): string {
  const pathname = extractPathname(rawUrl)
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`
  return normalized.startsWith('/api/') ? normalized.slice('/api'.length) : normalized
}

function extractPathname(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).pathname
    } catch {
      return trimmed.split(/[?#]/, 1)[0]
    }
  }

  return trimmed.split(/[?#]/, 1)[0]
}

function hasOwn(source: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key)
}
