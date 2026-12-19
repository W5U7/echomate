import type { ServerConnectionTestResult } from '../../shared/electronIpcContract'
import { isRecord } from '../../shared/guards'
import {
  DESKTOP_API_PROTOCOL_HOST,
  DESKTOP_API_PROTOCOL_SCHEME,
  isValidServerApiPath,
  normalizeServerApiOrigin
} from '../../shared/serverOriginContract'
import type { DesktopAuthTokenPair, DesktopAuthTokenStore } from '../auth/desktopAuthTokenStore'

export const AUTH_TRANSPORT_HEADER = 'X-EchoMate-Auth-Transport'
export const ACCESS_TOKEN_RESPONSE_HEADER = 'x-echomate-access-token'
export const REFRESH_TOKEN_HEADER = 'X-EchoMate-Refresh-Token'

const BEARER_AUTH_TRANSPORT_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/change-password',
  '/auth/password-reset/confirm'
])
const BEARER_ISSUING_PATHS = new Set(['/auth/login', '/auth/register', '/auth/refresh'])
const REFRESH_TOKEN_PATHS = new Set(['/auth/refresh', '/auth/logout'])
const CLEAR_TOKEN_ON_SUCCESS_PATHS = new Set([
  '/auth/logout',
  '/auth/change-password',
  '/auth/password-reset/confirm'
])
const ANONYMOUS_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/password-reset/question',
  '/auth/password-reset/confirm',
  '/system/ready'
])
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const REQUEST_STRIPPED_HEADERS = new Set([
  'authorization',
  'cookie',
  'host',
  'origin',
  'referer',
  'content-length',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
  'te',
  'trailer',
  AUTH_TRANSPORT_HEADER.toLowerCase(),
  ACCESS_TOKEN_RESPONSE_HEADER,
  REFRESH_TOKEN_HEADER.toLowerCase()
])
const RESPONSE_STRIPPED_HEADERS = new Set([
  ACCESS_TOKEN_RESPONSE_HEADER,
  REFRESH_TOKEN_HEADER.toLowerCase(),
  'set-cookie',
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-headers',
  'access-control-allow-methods',
  'access-control-expose-headers'
])
const DEFAULT_EXPOSED_HEADERS = ['Content-Disposition', 'X-Trace-Id'] as const
const DEFAULT_ALLOWED_HEADERS = 'Content-Type, Accept, X-Trace-Id, Last-Event-ID, Cache-Control'
const MAX_REQUEST_BODY_BYTES = 20 * 1024 * 1024
const CONNECTION_TEST_TIMEOUT_MS = 3000
const REVOKE_SESSION_TIMEOUT_MS = 2000

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type DesktopApiProtocolHandlerOptions = {
  getActiveOrigin: () => string
  tokenStore: DesktopAuthTokenStore
  fetchImpl: FetchLike
  allowedRendererOrigins?: readonly string[]
}

type AllowedOriginResolution =
  | { allowed: false }
  | { allowed: true; headerValue: string; echoOrigin: boolean }

type BodyReadResult = { ok: true; body: Uint8Array<ArrayBuffer> | undefined } | { ok: false }

type ParsedDesktopApiUrl = {
  url: URL
  canonicalRoutePath: string
}

export class DesktopApiProtocolHandler {
  private readonly getActiveOrigin: () => string
  private readonly tokenStore: DesktopAuthTokenStore
  private readonly fetchImpl: FetchLike
  private readonly allowedRendererOrigins: ReadonlySet<string>
  private readonly activeRequests = new Set<AbortController>()
  private readonly activeStreams = new Set<AbortController>()
  private sessionEpoch = 0
  private originSwitchInProgress = false

  constructor(options: DesktopApiProtocolHandlerOptions) {
    this.getActiveOrigin = options.getActiveOrigin
    this.tokenStore = options.tokenStore
    this.fetchImpl = options.fetchImpl
    this.allowedRendererOrigins = new Set(options.allowedRendererOrigins ?? ['null', 'file://'])
  }

  async handleRequest(request: Request): Promise<Response> {
    const originCheck = this.resolveAllowedOrigin(request)
    if (!originCheck.allowed) {
      return new Response(JSON.stringify({ error: 'FORBIDDEN_ORIGIN' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      })
    }

    const baseCorsHeaders = buildBaseCorsHeaders(originCheck)

    const parsedUrl = parseDesktopApiUrl(request.url)
    if (!parsedUrl) {
      return buildJsonErrorResponse(400, 'INVALID_API_PATH', 'Invalid API path', baseCorsHeaders)
    }

    const method = request.method.toUpperCase()
    if (method === 'OPTIONS') {
      const preflightHeaders = new Headers(baseCorsHeaders)
      preflightHeaders.set(
        'Access-Control-Allow-Methods',
        'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS'
      )
      preflightHeaders.set(
        'Access-Control-Allow-Headers',
        request.headers.get('access-control-request-headers')?.trim() || DEFAULT_ALLOWED_HEADERS
      )
      preflightHeaders.set('Access-Control-Max-Age', '600')
      return new Response(null, { status: 204, headers: preflightHeaders })
    }

    if (!ALLOWED_METHODS.has(method)) {
      return buildJsonErrorResponse(
        405,
        'METHOD_NOT_ALLOWED',
        `Unsupported HTTP method: ${method}`,
        baseCorsHeaders
      )
    }

    const bodyResult = await readRequestBodyWithLimit(request, method, MAX_REQUEST_BODY_BYTES)
    if (!bodyResult.ok) {
      return buildJsonErrorResponse(413, 'REQUEST_BODY_TOO_LARGE', '上传内容过大', baseCorsHeaders)
    }

    if (this.originSwitchInProgress) {
      return Response.error()
    }

    const requestEpoch = this.sessionEpoch
    const origin = this.getActiveOrigin()
    const routePath = parsedUrl.canonicalRoutePath
    const targetUrl = `${origin}${parsedUrl.url.pathname}${parsedUrl.url.search}`
    const forwardHeaders = this.buildForwardHeaders(request.headers, origin, routePath)

    const upstreamController = new AbortController()
    const requestSignal = request.signal
    const onRequestAbort = (): void => {
      upstreamController.abort()
    }
    if (requestSignal) {
      if (requestSignal.aborted) {
        upstreamController.abort()
      } else {
        requestSignal.addEventListener('abort', onRequestAbort, { once: true })
      }
    }

    this.activeRequests.add(upstreamController)
    let upstreamResponse: Response
    try {
      upstreamResponse = await this.fetchImpl(targetUrl, {
        method,
        headers: forwardHeaders,
        body: bodyResult.body,
        credentials: 'omit',
        redirect: 'manual',
        signal: upstreamController.signal
      })
    } catch (error) {
      this.activeRequests.delete(upstreamController)
      requestSignal?.removeEventListener('abort', onRequestAbort)
      if (isUpstreamRedirectError(error)) {
        return buildJsonErrorResponse(
          502,
          'UPSTREAM_REDIRECT_BLOCKED',
          '后端返回了重定向响应，请检查服务器地址协议（如 http/https）与反向代理配置',
          baseCorsHeaders
        )
      }
      if (
        routePath === '/auth/logout' &&
        requestEpoch === this.sessionEpoch &&
        origin === this.getActiveOrigin()
      ) {
        this.tokenStore.clearOrigin(origin)
      }
      return Response.error()
    }

    if (
      upstreamResponse.type === 'opaqueredirect' ||
      REDIRECT_STATUSES.has(upstreamResponse.status)
    ) {
      this.activeRequests.delete(upstreamController)
      requestSignal?.removeEventListener('abort', onRequestAbort)
      void upstreamResponse.body?.cancel().catch(() => undefined)
      return buildJsonErrorResponse(
        502,
        'UPSTREAM_REDIRECT_BLOCKED',
        '后端返回了重定向响应，请检查服务器地址协议（如 http/https）与反向代理配置',
        baseCorsHeaders
      )
    }

    this.syncTokensFromResponse(origin, routePath, upstreamResponse, requestEpoch)

    const responseHeaders = buildForwardResponseHeaders(upstreamResponse.headers, baseCorsHeaders)
    const isNullBodyStatus =
      upstreamResponse.status === 101 ||
      upstreamResponse.status === 204 ||
      upstreamResponse.status === 205 ||
      upstreamResponse.status === 304

    if (isNullBodyStatus || method === 'HEAD') {
      this.activeRequests.delete(upstreamController)
      requestSignal?.removeEventListener('abort', onRequestAbort)
      void upstreamResponse.body?.cancel().catch(() => undefined)
      return new Response(null, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers: responseHeaders
      })
    }

    const contentType = (upstreamResponse.headers.get('content-type') || '').toLowerCase()
    const isEventStream = contentType.includes('text/event-stream')
    return this.createWrappedStreamResponse(
      upstreamResponse,
      responseHeaders,
      upstreamController,
      requestSignal,
      onRequestAbort,
      isEventStream
    )
  }

  beginOriginSwitch(): void {
    this.originSwitchInProgress = true
    this.invalidateSessionRequests()
  }

  endOriginSwitch(): void {
    this.originSwitchInProgress = false
    this.sessionEpoch += 1
  }

  invalidateSessionRequests(): void {
    this.sessionEpoch += 1
    this.activeStreams.clear()
    for (const controller of this.activeRequests) {
      this.activeRequests.delete(controller)
      if (!controller.signal.aborted) {
        controller.abort()
      }
    }
  }

  closeAllStreams(): void {
    for (const controller of this.activeStreams) {
      this.activeStreams.delete(controller)
      this.activeRequests.delete(controller)
      if (!controller.signal.aborted) {
        controller.abort()
      }
    }
  }

  getActiveStreamCount(): number {
    return this.activeStreams.size
  }

  async testConnection(candidateOrigin: string): Promise<ServerConnectionTestResult> {
    const normalized = normalizeServerApiOrigin(candidateOrigin)
    if (!normalized) {
      return {
        ok: false,
        origin: candidateOrigin.trim(),
        status: null,
        message:
          '服务器地址格式无效，请使用 http:// 或 https:// 开头且不含路径（例如 http://127.0.0.1:8000）'
      }
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), CONNECTION_TEST_TIMEOUT_MS)
    try {
      const response = await this.fetchImpl(`${normalized}/api/system/ready`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        redirect: 'manual',
        signal: controller.signal
      })
      if (response.type === 'opaqueredirect' || REDIRECT_STATUSES.has(response.status)) {
        await response.body?.cancel().catch(() => undefined)
        const location = response.headers.get('location')?.trim()
        return {
          ok: false,
          origin: normalized,
          status: response.status || null,
          message: location
            ? `目标地址发生重定向（HTTP ${response.status} -> ${location}），请直接填写重定向后的服务器地址`
            : `目标地址发生重定向（HTTP ${response.status || '3xx'}），请确认服务器协议（http/https）后重试`
        }
      }
      const rawText = await response.text()
      const parsed = tryParseJson(rawText)

      if (
        response.ok &&
        isRecord(parsed) &&
        parsed.success === true &&
        isRecord(parsed.data) &&
        parsed.data.status === 'ready'
      ) {
        return {
          ok: true,
          origin: normalized,
          status: response.status,
          message: '连接成功，后端服务已就绪',
          debugEnabled:
            typeof parsed.data.debug_enabled === 'boolean' ? parsed.data.debug_enabled : undefined
        }
      }

      if (response.status === 503 && isRecord(parsed) && typeof parsed.message === 'string') {
        return {
          ok: false,
          origin: normalized,
          status: response.status,
          message: parsed.message
        }
      }

      return {
        ok: false,
        origin: normalized,
        status: response.status,
        message: `目标地址响应异常（HTTP ${response.status}），请确认该地址运行的是 EchoMate 后端服务`
      }
    } catch (error) {
      if (isUpstreamRedirectError(error)) {
        return {
          ok: false,
          origin: normalized,
          status: null,
          message: '目标地址发生重定向，请检查服务器协议（http/https）或直接填写最终服务器地址'
        }
      }
      const isTimeout = error instanceof Error && error.name === 'AbortError'
      return {
        ok: false,
        origin: normalized,
        status: null,
        message: isTimeout
          ? '连接超时，请检查服务器地址、端口及防火墙设置'
          : '无法连接到服务器，请确认后端服务已启动且网络可达'
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async revokeOriginSession(origin: string, tokens: DesktopAuthTokenPair): Promise<void> {
    const normalized = normalizeServerApiOrigin(origin)
    if (!normalized) return

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REVOKE_SESSION_TIMEOUT_MS)
    try {
      const response = await this.fetchImpl(`${normalized}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          [AUTH_TRANSPORT_HEADER]: 'bearer',
          Authorization: `Bearer ${tokens.accessToken}`,
          [REFRESH_TOKEN_HEADER]: tokens.refreshToken
        },
        credentials: 'omit',
        redirect: 'manual',
        signal: controller.signal
      })
      await response.body?.cancel().catch(() => undefined)
    } catch {
      // Best-effort remote logout; unreachable old servers must not block switching origins.
    } finally {
      clearTimeout(timer)
    }
  }

  private resolveAllowedOrigin(request: Request): AllowedOriginResolution {
    const requestOrigin = request.headers.get('origin')
    if (!requestOrigin) {
      return { allowed: true, headerValue: '*', echoOrigin: false }
    }
    if (!this.allowedRendererOrigins.has(requestOrigin)) {
      return { allowed: false }
    }
    return { allowed: true, headerValue: requestOrigin, echoOrigin: true }
  }

  private buildForwardHeaders(
    incomingHeaders: Headers,
    origin: string,
    routePath: string
  ): Headers {
    const headers = new Headers()
    incomingHeaders.forEach((value, key) => {
      const lower = key.toLowerCase()
      if (
        REQUEST_STRIPPED_HEADERS.has(lower) ||
        lower.startsWith('sec-fetch-') ||
        lower.startsWith('sec-ch-')
      ) {
        return
      }
      headers.set(key, value)
    })

    const storedTokens = this.tokenStore.getTokens(origin)
    if (BEARER_AUTH_TRANSPORT_PATHS.has(routePath)) {
      headers.set(AUTH_TRANSPORT_HEADER, 'bearer')
    }
    if (REFRESH_TOKEN_PATHS.has(routePath) && storedTokens?.refreshToken) {
      headers.set(REFRESH_TOKEN_HEADER, storedTokens.refreshToken)
    }
    if (!ANONYMOUS_PATHS.has(routePath) && storedTokens?.accessToken) {
      headers.set('Authorization', `Bearer ${storedTokens.accessToken}`)
    }
    return headers
  }

  private syncTokensFromResponse(
    origin: string,
    routePath: string,
    response: Response,
    requestEpoch: number
  ): void {
    if (requestEpoch !== this.sessionEpoch || origin !== this.getActiveOrigin()) {
      return
    }

    if (response.ok && BEARER_ISSUING_PATHS.has(routePath)) {
      const accessToken = response.headers.get(ACCESS_TOKEN_RESPONSE_HEADER)?.trim()
      const refreshToken = response.headers.get(REFRESH_TOKEN_HEADER.toLowerCase())?.trim()
      if (accessToken && refreshToken) {
        this.tokenStore.setTokens(origin, { accessToken, refreshToken })
      }
      return
    }

    if (routePath === '/auth/refresh' && response.status === 401) {
      this.tokenStore.clearOrigin(origin)
      return
    }

    if (
      routePath === '/auth/logout' ||
      (response.ok && CLEAR_TOKEN_ON_SUCCESS_PATHS.has(routePath))
    ) {
      this.tokenStore.clearOrigin(origin)
    }
  }

  private createWrappedStreamResponse(
    upstreamResponse: Response,
    responseHeaders: Headers,
    upstreamController: AbortController,
    requestSignal: AbortSignal | undefined,
    onRequestAbort: () => void,
    isEventStream: boolean
  ): Response {
    const upstreamBody = upstreamResponse.body
    if (!upstreamBody) {
      this.activeRequests.delete(upstreamController)
      requestSignal?.removeEventListener('abort', onRequestAbort)
      return new Response(null, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers: responseHeaders
      })
    }

    if (upstreamController.signal.aborted) {
      this.activeRequests.delete(upstreamController)
      requestSignal?.removeEventListener('abort', onRequestAbort)
      void upstreamBody.cancel().catch(() => undefined)
      return Response.error()
    }

    const reader = upstreamBody.getReader()
    if (isEventStream) {
      this.activeStreams.add(upstreamController)
    }
    let cleanedUp = false

    const cleanup = (abortUpstream: boolean): void => {
      if (cleanedUp) return
      cleanedUp = true
      this.activeRequests.delete(upstreamController)
      if (isEventStream) {
        this.activeStreams.delete(upstreamController)
      }
      requestSignal?.removeEventListener('abort', onRequestAbort)
      if (abortUpstream && !upstreamController.signal.aborted) {
        upstreamController.abort()
      }
      void reader.cancel().catch(() => undefined)
    }

    const wrappedStream = new ReadableStream<Uint8Array>({
      async pull(controller): Promise<void> {
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) {
              const alreadyCleaned = cleanedUp
              cleanup(false)
              if (!alreadyCleaned) {
                try {
                  controller.close()
                } catch {
                  // Stream may already be closed or cancelled
                }
              }
              return
            }
            if (cleanedUp) return
            if (value && value.byteLength > 0) {
              controller.enqueue(value)
              return
            }
          }
        } catch (error) {
          const alreadyCleaned = cleanedUp
          cleanup(false)
          if (!alreadyCleaned) {
            try {
              controller.error(error)
            } catch {
              // Stream may already be closed or cancelled
            }
          }
        }
      },
      cancel(): void {
        // Electron 39 does not trigger request.signal abort when EventSource.close() runs
        // or when a response stream is cancelled. Abort the upstream net.fetch explicitly.
        cleanup(true)
      }
    })

    return new Response(wrappedStream, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders
    })
  }
}

function parseDesktopApiUrl(rawUrl: string): ParsedDesktopApiUrl | null {
  if (rawUrl !== rawUrl.trim() || rawUrl.includes('\\')) return null
  const expectedPrefix = `${DESKTOP_API_PROTOCOL_SCHEME}://${DESKTOP_API_PROTOCOL_HOST}`
  if (!rawUrl.toLowerCase().startsWith(expectedPrefix)) return null

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }

  if (
    parsed.protocol !== `${DESKTOP_API_PROTOCOL_SCHEME}:` ||
    parsed.hostname !== DESKTOP_API_PROTOCOL_HOST ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    return null
  }

  if (!parsed.pathname.startsWith('/api/')) return null

  // Reject raw dot segments, empty segments, and encoded path separators before URL normalization.
  const rawAfterHost = rawUrl.slice(expectedPrefix.length)
  const rawPath = rawAfterHost.split(/[?#]/, 1)[0]
  if (/%2f|%5c/i.test(rawPath)) {
    return null
  }
  if (!isValidServerApiPath(rawPath) || !rawPath.startsWith('/api/')) {
    return null
  }

  let decodedRawPath: string
  try {
    decodedRawPath = decodeURIComponent(rawPath)
  } catch {
    return null
  }
  if (!isValidServerApiPath(decodedRawPath) || !decodedRawPath.startsWith('/api/')) {
    return null
  }

  let decodedPathname: string
  try {
    decodedPathname = decodeURIComponent(parsed.pathname)
  } catch {
    return null
  }

  if (!isValidServerApiPath(decodedPathname) || !decodedPathname.startsWith('/api/')) {
    return null
  }

  const rawRoutePath = decodedPathname.slice('/api'.length)
  const canonicalRoutePath =
    rawRoutePath.length > 1 && rawRoutePath.endsWith('/') ? rawRoutePath.slice(0, -1) : rawRoutePath

  return {
    url: parsed,
    canonicalRoutePath
  }
}

function buildBaseCorsHeaders(
  originCheck: Extract<AllowedOriginResolution, { allowed: true }>
): Headers {
  const headers = new Headers()
  headers.set('Access-Control-Allow-Origin', originCheck.headerValue)
  if (originCheck.echoOrigin) {
    headers.set('Access-Control-Allow-Credentials', 'true')
    headers.set('Vary', 'Origin')
  }
  headers.set('Access-Control-Expose-Headers', DEFAULT_EXPOSED_HEADERS.join(', '))
  return headers
}

function buildForwardResponseHeaders(upstreamHeaders: Headers, baseCorsHeaders: Headers): Headers {
  const headers = new Headers()
  const exposedHeaderSet = new Set<string>(DEFAULT_EXPOSED_HEADERS)

  upstreamHeaders.forEach((value, key) => {
    const lower = key.toLowerCase()
    if (lower === 'access-control-expose-headers') {
      for (const token of value.split(',')) {
        const cleaned = token.trim()
        const cleanedLower = cleaned.toLowerCase()
        if (
          cleaned &&
          cleaned !== '*' &&
          cleanedLower !== ACCESS_TOKEN_RESPONSE_HEADER &&
          cleanedLower !== REFRESH_TOKEN_HEADER.toLowerCase() &&
          cleanedLower !== 'set-cookie'
        ) {
          exposedHeaderSet.add(cleaned)
        }
      }
      return
    }
    if (RESPONSE_STRIPPED_HEADERS.has(lower)) {
      return
    }
    headers.append(key, value)
  })

  baseCorsHeaders.forEach((value, key) => {
    headers.set(key, value)
  })
  headers.set('Access-Control-Expose-Headers', [...exposedHeaderSet].join(', '))
  return headers
}

function buildJsonErrorResponse(
  status: number,
  code: string,
  message: string,
  corsHeaders: Headers
): Response {
  const headers = new Headers(corsHeaders)
  headers.set('Content-Type', 'application/json')
  return new Response(
    JSON.stringify({
      success: false,
      message,
      error: { code, details: null },
      meta: { trace_id: null }
    }),
    { status, headers }
  )
}

async function readRequestBodyWithLimit(
  request: Request,
  method: string,
  maxBytes: number
): Promise<BodyReadResult> {
  if (method === 'GET' || method === 'HEAD') {
    return { ok: true, body: undefined }
  }

  const contentLengthHeader = request.headers.get('content-length')
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader)
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { ok: false }
    }
  }

  if (!request.body) {
    return { ok: true, body: undefined }
  }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return { ok: false }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  if (totalBytes === 0) {
    return { ok: true, body: undefined }
  }

  const combined = new Uint8Array(new ArrayBuffer(totalBytes))
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, body: combined }
}

function isUpstreamRedirectError(error: unknown): boolean {
  return error instanceof Error && /redirect/i.test(error.message)
}

function tryParseJson(rawText: string): unknown {
  if (!rawText) return null
  try {
    return JSON.parse(rawText) as unknown
  } catch {
    return null
  }
}
