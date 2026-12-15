import axios, { type AxiosError, type AxiosRequestConfig, type Method } from 'axios'

import { API_BASE_URL, resolveApiUrl } from '@renderer/config/runtime'
import { expireSession } from '@renderer/services/sessionCoordinator'
import {
  ApiAuthenticationExpiredError,
  ApiMalformedResponseError,
  ApiNetworkError,
  ApiRequestError,
  ApiServerError,
  type ApiMeta
} from '@renderer/types/common'
import type { AuthSessionResponse } from '@renderer/types/authServiceType'

type HttpMethod = Extract<Method, 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'>
type RequestBody = object | FormData | string | number | boolean | null

interface RequestOptions<TBody = RequestBody> {
  method?: HttpMethod
  body?: TBody
  headers?: Record<string, string>
  timeout?: number
}

interface RetryableAxiosRequestConfig extends AxiosRequestConfig {
  _retry?: boolean
}

const AUTH_ENDPOINT_PATHS = new Set([
  '/auth/register',
  '/auth/login',
  '/auth/password-reset/question',
  '/auth/password-reset/confirm',
  '/auth/logout',
  '/auth/refresh',
  '/system/ready'
])

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  withCredentials: true
})

let refreshPromise: Promise<void> | null = null

async function refreshAccessToken(): Promise<void> {
  if (!refreshPromise) {
    refreshPromise = axios
      .post<unknown>(
        resolveApiUrl('/auth/refresh'),
        {},
        {
          withCredentials: true,
          timeout: 15000
        }
      )
      .then((response) => {
        readSuccessEnvelope<AuthSessionResponse>(response.data, {
          status: response.status,
          context: 'POST /auth/refresh'
        })
      })
      .catch((error: unknown) => {
        throw toApiRequestError(error, {
          context: 'POST /auth/refresh',
          authenticationExpiredOnUnauthorized: true
        })
      })
      .finally(() => {
        refreshPromise = null
      })
  }

  return refreshPromise
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error) || !error.config) {
      return Promise.reject(error)
    }

    const originalRequest = error.config as RetryableAxiosRequestConfig
    const status = error.response?.status
    const requestPath = resolveRequestPath(originalRequest)
    const isAuthEndpoint = AUTH_ENDPOINT_PATHS.has(requestPath)

    if (status === 401 && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true
      try {
        await refreshAccessToken()
        return await apiClient.request(originalRequest)
      } catch (refreshOrRetryError) {
        const apiError = toApiRequestError(refreshOrRetryError, {
          context: `${originalRequest.method || 'GET'} ${requestPath}`,
          authenticationExpiredOnUnauthorized: true
        })
        if (apiError instanceof ApiAuthenticationExpiredError) {
          await expireSession()
        }
        return Promise.reject(apiError)
      }
    }

    return Promise.reject(error)
  }
)

export async function apiRequest<TResponse, TBody = RequestBody>(
  path: string,
  options: RequestOptions<TBody> = {}
): Promise<TResponse> {
  try {
    const response = await apiClient.request<unknown>({
      url: path,
      method: options.method || 'GET',
      data: options.body,
      headers: options.headers,
      timeout: options.timeout
    })

    return readSuccessEnvelope<TResponse>(response.data, {
      status: response.status,
      context: `${options.method || 'GET'} ${path}`
    })
  } catch (error) {
    if (error instanceof ApiRequestError) {
      throw error
    }

    throw toApiRequestError(error, {
      context: `${options.method || 'GET'} ${path}`,
      authenticationExpiredOnUnauthorized: false
    })
  }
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

  if (!axios.isAxiosError(error)) {
    return new ApiRequestError('请求错误', {
      code: 'CLIENT_REQUEST_ERROR',
      details: {
        error_type: error instanceof Error ? error.name : typeof error
      },
      traceId: null,
      status: null
    })
  }

  return axiosErrorToApiError(error, options)
}

function axiosErrorToApiError(
  error: AxiosError<unknown>,
  options: { context: string; authenticationExpiredOnUnauthorized: boolean }
): ApiRequestError {
  if (!error.response) {
    return new ApiNetworkError(networkErrorMessage(error), {
      details: {
        axios_code: error.code ?? null,
        context: options.context
      },
      traceId: null
    })
  }

  const status = error.response.status
  const serverError = readErrorEnvelope(error.response.data, status)
  if (status === 401 && options.authenticationExpiredOnUnauthorized) {
    return new ApiAuthenticationExpiredError(serverError.message, {
      code: serverError.code,
      details: serverError.details,
      traceId: serverError.traceId,
      status
    })
  }

  return serverError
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
  const errorOptions = {
    code: payload.error.code,
    details: payload.error.details,
    traceId: meta.trace_id,
    status
  }

  return new ApiServerError(payload.message, errorOptions)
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

  return {
    trace_id: payload.trace_id
  }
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

function resolveRequestPath(config: AxiosRequestConfig): string {
  const rawUrl = typeof config.url === 'string' ? config.url : ''
  const pathname = extractPathname(rawUrl)
  return pathname.startsWith('/api/') ? pathname.slice('/api'.length) : pathname
}

function extractPathname(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''

  if (/^https?:\/\//i.test(trimmed)) {
    return new URL(trimmed).pathname
  }

  return trimmed.split(/[?#]/, 1)[0]
}

function networkErrorMessage(error: AxiosError<unknown>): string {
  if (error.code === 'ECONNABORTED') {
    return '请求超时'
  }
  if (error.code === 'ERR_NETWORK') {
    return '网络请求失败'
  }
  return error.message || '网络请求失败'
}

function hasOwn(source: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
