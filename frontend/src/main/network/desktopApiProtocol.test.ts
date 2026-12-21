// @vitest-environment node
import type { IpcMainEvent, IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { IPC_CHANNELS } from '../../shared/electronIpcContract'
import { DESKTOP_API_PROTOCOL_ORIGIN } from '../../shared/serverOriginContract'
import {
  DesktopAuthTokenStore,
  type SafeStorageLike,
  type TokenVaultFileSystem
} from '../auth/desktopAuthTokenStore'
import {
  registerInvokeHandler,
  registerRendererEvent,
  type IpcMainRegistrar
} from '../ipc/typedIpc'
import { createIpcAuthorizer, type WindowKind } from '../ipc/windowIpcCapabilities'
import type { SyncFileSystem } from '../persistence/jsonFileRepository'
import { ServerConfigRepository } from '../persistence/serverConfigRepository'
import {
  ACCESS_TOKEN_RESPONSE_HEADER,
  AUTH_TRANSPORT_HEADER,
  DesktopApiProtocolHandler,
  REFRESH_TOKEN_HEADER
} from './desktopApiProtocol'
import { ServerOriginSwitchCoordinator } from './serverOriginSwitchCoordinator'

function createMemoryFs(): SyncFileSystem & TokenVaultFileSystem {
  const files = new Map<string, string>()
  return {
    exists: (path) => files.has(path),
    readText: (path) => {
      const value = files.get(path)
      if (value === undefined) throw new Error(`ENOENT: ${path}`)
      return value
    },
    ensureDirectory: () => undefined,
    writeText: (path, content) => {
      files.set(path, content)
    },
    remove: (path) => {
      files.delete(path)
    }
  }
}

function createFakeSafeStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`ENC:${plain}`, 'utf8'),
    decryptString: (buf) => {
      const text = buf.toString('utf8')
      if (!text.startsWith('ENC:')) throw new Error('BAD_CIPHERTEXT')
      return text.slice(4)
    }
  }
}

describe('ServerConfigRepository & DesktopAuthTokenStore', () => {
  it('persists normalized runtime server origin and resets cleanly to default', () => {
    const fs = createMemoryFs()
    const repo = new ServerConfigRepository({
      userDataRoot: '/mock-user-data',
      defaultOrigin: 'http://localhost:8000',
      fileSystem: fs
    })

    expect(repo.readOrigin()).toBe('http://localhost:8000')
    expect(repo.writeOrigin('http://192.168.1.50:8000/')).toBe('http://192.168.1.50:8000')
    expect(repo.readOrigin()).toBe('http://192.168.1.50:8000')
    expect(() => repo.writeOrigin('ftp://bad.host')).toThrow('INVALID_SERVER_API_ORIGIN')
    expect(() => repo.writeOrigin('https://host.example/api')).toThrow('INVALID_SERVER_API_ORIGIN')
    expect(repo.resetOrigin()).toBe('http://localhost:8000')
    expect(repo.readOrigin()).toBe('http://localhost:8000')
  })

  it('encrypts tokens per origin via safeStorage and never writes plaintext when encryption is unavailable', () => {
    const fs = createMemoryFs()
    const store = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: fs
    })

    store.setTokens('http://192.168.1.50:8000', {
      accessToken: 'acc-1',
      refreshToken: 'ref-1'
    })

    const rawDisk = fs.readText(store.filePath)
    expect(rawDisk).not.toContain('acc-1')
    expect(rawDisk).not.toContain('ref-1')

    const reloaded = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: fs
    })
    expect(reloaded.getTokens('http://192.168.1.50:8000')).toEqual({
      accessToken: 'acc-1',
      refreshToken: 'ref-1'
    })
    expect(reloaded.getTokens('https://other.example.com')).toBeNull()

    const noEncFs = createMemoryFs()
    const memOnlyStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(false),
      fileSystem: noEncFs
    })
    memOnlyStore.setTokens('http://localhost:8000', {
      accessToken: 'mem-acc',
      refreshToken: 'mem-ref'
    })
    expect(memOnlyStore.getTokens('http://localhost:8000')).toEqual({
      accessToken: 'mem-acc',
      refreshToken: 'mem-ref'
    })
    expect(noEncFs.exists(memOnlyStore.filePath)).toBe(false)
  })
})

describe('DesktopApiProtocolHandler', () => {
  it('handles login, Bearer auth, FormData upload, CSV export, refresh rotation, logout, and credentials: omit', async () => {
    const fs = createMemoryFs()
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: fs
    })

    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit')
      expect(init?.redirect).toBe('manual')
      const headers = new Headers(init?.headers)

      if (input.endsWith('/api/system/ready')) {
        return new Response(
          JSON.stringify({
            success: true,
            message: 'ok',
            data: { status: 'ready', service: 'backend_cloud' },
            meta: { trace_id: 't-ready' }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }

      if (input.endsWith('/api/auth/login')) {
        expect(headers.get(AUTH_TRANSPORT_HEADER)).toBe('bearer')
        expect(headers.get('origin')).toBeNull()
        expect(headers.get('cookie')).toBeNull()
        return new Response(
          JSON.stringify({
            success: true,
            message: 'ok',
            data: { result: 'success', user: { id: 1, account: 'demo' } },
            meta: { trace_id: 't-login' }
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Encoding': 'gzip',
              'Set-Cookie': 'access_token=should_be_stripped; Path=/',
              [ACCESS_TOKEN_RESPONSE_HEADER]: 'access-v1',
              [REFRESH_TOKEN_HEADER]: 'refresh-v1'
            }
          }
        )
      }

      if (input.endsWith('/api/me')) {
        expect(headers.get('Authorization')).toBe('Bearer access-v1')
        expect(headers.get('cookie')).toBeNull()
        return new Response(
          JSON.stringify({
            success: true,
            message: 'ok',
            data: { id: 1, account: 'demo' },
            meta: { trace_id: 't-me' }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 't-me' } }
        )
      }

      if (input.endsWith('/api/me/avatar')) {
        expect(headers.get('Authorization')).toBe('Bearer access-v1')
        expect(headers.get('content-type')).toContain('multipart/form-data; boundary=')
        const rawBody = new TextDecoder().decode(init?.body as Uint8Array)
        expect(rawBody).toContain('filename="avatar.png"')
        expect(rawBody).toContain('PNGDATA')
        return new Response(
          JSON.stringify({
            success: true,
            message: 'ok',
            data: { id: 1, avatar_url: '/uploads/avatars/a.png' },
            meta: { trace_id: 't-avatar' }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }

      if (input.includes('/api/export/sample.csv')) {
        expect(headers.get('Authorization')).toBe('Bearer access-v1')
        return new Response('col1,col2\n1,2\n', {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="sample.csv"'
          }
        })
      }

      if (input.endsWith('/api/auth/refresh')) {
        expect(headers.get(AUTH_TRANSPORT_HEADER)).toBe('bearer')
        expect(headers.get(REFRESH_TOKEN_HEADER)).toBe('refresh-v1')
        return new Response(
          JSON.stringify({
            success: true,
            message: 'ok',
            data: { result: 'success', user: { id: 1, account: 'demo' } },
            meta: { trace_id: 't-refresh' }
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              [ACCESS_TOKEN_RESPONSE_HEADER]: 'access-v2',
              [REFRESH_TOKEN_HEADER]: 'refresh-v2'
            }
          }
        )
      }

      if (input.endsWith('/api/auth/logout')) {
        expect(headers.get(AUTH_TRANSPORT_HEADER)).toBe('bearer')
        expect(headers.get(REFRESH_TOKEN_HEADER)).toBe('refresh-v2')
        return new Response(
          JSON.stringify({
            success: true,
            message: 'ok',
            data: { result: 'success' },
            meta: { trace_id: 't-logout' }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }

      return new Response('not found', { status: 404 })
    })

    const handler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => 'http://192.168.1.50:8000',
      tokenStore,
      fetchImpl,
      allowedRendererOrigins: ['http://localhost:5173', 'null', 'file://']
    })

    // 1. Test connection probe
    const probe = await handler.testConnection('http://192.168.1.50:8000/')
    expect(probe.ok).toBe(true)
    expect(probe.origin).toBe('http://192.168.1.50:8000')

    // 2. Login stores tokens and strips token & Set-Cookie & content-encoding headers from response
    const loginRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth/login`, {
        method: 'POST',
        headers: {
          Origin: 'null',
          Cookie: 'spoofed=1',
          Authorization: 'Bearer spoofed',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ account: 'demo', password: 'Password123' })
      })
    )
    expect(loginRes.status).toBe(200)
    expect(loginRes.headers.get(ACCESS_TOKEN_RESPONSE_HEADER)).toBeNull()
    expect(loginRes.headers.get(REFRESH_TOKEN_HEADER)).toBeNull()
    expect(loginRes.headers.get('set-cookie')).toBeNull()
    expect(loginRes.headers.get('content-encoding')).toBeNull()
    expect(loginRes.headers.get('access-control-allow-origin')).toBe('null')
    expect(tokenStore.getTokens('http://192.168.1.50:8000')).toEqual({
      accessToken: 'access-v1',
      refreshToken: 'refresh-v1'
    })

    // 3. Authenticated GET /api/me
    const meRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me`, {
        method: 'GET',
        headers: { Origin: 'http://localhost:5173', Cookie: 'ignore=1' }
      })
    )
    expect(meRes.status).toBe(200)
    expect(meRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(meRes.headers.get('access-control-expose-headers')).toContain('Content-Disposition')

    // 4. Multipart FormData upload preserves boundary & binary bytes
    const formData = new FormData()
    formData.append('file', new Blob(['PNGDATA'], { type: 'image/png' }), 'avatar.png')
    const avatarRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me/avatar`, {
        method: 'POST',
        body: formData
      })
    )
    expect(avatarRes.status).toBe(200)

    // 5. CSV export exposes Content-Disposition header and raw CSV body
    const csvRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/export/sample.csv`, {
        method: 'GET',
        headers: { Origin: 'null' }
      })
    )
    expect(csvRes.status).toBe(200)
    expect(csvRes.headers.get('content-disposition')).toBe('attachment; filename="sample.csv"')
    expect(csvRes.headers.get('access-control-expose-headers')).toContain('Content-Disposition')
    expect(await csvRes.text()).toBe('col1,col2\n1,2\n')

    // 6. Refresh rotates tokens and logout clears vault
    const refreshRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth/refresh`, { method: 'POST' })
    )
    expect(refreshRes.status).toBe(200)
    expect(tokenStore.getTokens('http://192.168.1.50:8000')?.accessToken).toBe('access-v2')

    const logoutRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth/logout`, { method: 'POST' })
    )
    expect(logoutRes.status).toBe(200)
    expect(tokenStore.getTokens('http://192.168.1.50:8000')).toBeNull()
  })

  it('aborts upstream SSE net.fetch when wrapped ReadableStream is cancelled (Electron 39 EventSource.close)', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    tokenStore.setTokens('http://192.168.1.50:8000', {
      accessToken: 'sse-access',
      refreshToken: 'sse-refresh'
    })

    let upstreamSignal: AbortSignal | undefined
    const encoder = new TextEncoder()

    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      expect(input).toBe('http://192.168.1.50:8000/api/aichat/events/stream?last_event_id=10-0')
      expect(init?.credentials).toBe('omit')
      const headers = new Headers(init?.headers)
      expect(headers.get('Authorization')).toBe('Bearer sse-access')
      expect(headers.get('Last-Event-ID')).toBe('10-0')
      upstreamSignal = init?.signal ?? undefined

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode('id: 11-0\nevent: reply_chunk\ndata: {"text":"hi"}\n\n')
          )
        }
      })
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' }
      })
    })

    const handler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => 'http://192.168.1.50:8000',
      tokenStore,
      fetchImpl
    })

    const sseRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/aichat/events/stream?last_event_id=10-0`, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          'Last-Event-ID': '10-0',
          Origin: 'null'
        }
      })
    )

    expect(sseRes.status).toBe(200)
    expect(handler.getActiveStreamCount()).toBe(1)
    expect(upstreamSignal?.aborted).toBe(false)

    const reader = sseRes.body!.getReader()
    const firstChunk = await reader.read()
    expect(firstChunk.done).toBe(false)
    expect(new TextDecoder().decode(firstChunk.value)).toContain('event: reply_chunk')

    // Simulate Electron 39 EventSource.close(): cancels the response stream WITHOUT aborting request.signal.
    await reader.cancel()
    expect(upstreamSignal?.aborted).toBe(true)
    expect(handler.getActiveStreamCount()).toBe(0)
  })

  it('handles OPTIONS preflight locally, rejects untrusted origins, invalid paths, and null-body statuses cleanly', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }))

    const handler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => 'http://localhost:8000',
      tokenStore,
      fetchImpl,
      allowedRendererOrigins: ['http://localhost:5173', 'null']
    })

    // 1. OPTIONS preflight returns 204 locally without hitting upstream
    const preflight = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth/login`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://localhost:5173',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type, x-trace-id'
        }
      })
    )
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(preflight.headers.get('access-control-allow-headers')).toBe('content-type, x-trace-id')
    expect(fetchImpl).not.toHaveBeenCalled()

    // 2. Untrusted Origin is rejected with 403
    const forbidden = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me`, {
        method: 'GET',
        headers: { Origin: 'https://evil.example' }
      })
    )
    expect(forbidden.status).toBe(403)
    expect(fetchImpl).not.toHaveBeenCalled()

    // 3. Traversal, encoded traversal/dot segments, double slashes, encoded slashes, wrong host, and non-/api paths are rejected with 400
    for (const badUrl of [
      `${DESKTOP_API_PROTOCOL_ORIGIN}/api/../secret`,
      `${DESKTOP_API_PROTOCOL_ORIGIN}/api/%2e%2e/secret`,
      `${DESKTOP_API_PROTOCOL_ORIGIN}/api//auth/login`,
      `${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth%2flogin`,
      `${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth%5clogin`,
      `${DESKTOP_API_PROTOCOL_ORIGIN}/uploads/avatar.png`,
      'echomate-api://evil.example/api/me'
    ]) {
      const badRes = await handler.handleRequest(new Request(badUrl, { method: 'GET' }))
      expect(badRes.status).toBe(400)
    }
    // Also verify raw unnormalized dot segments are rejected if passed directly without prior URL normalization
    for (const rawDotUrl of [
      `${DESKTOP_API_PROTOCOL_ORIGIN}/api/./auth/login`,
      `${DESKTOP_API_PROTOCOL_ORIGIN}/api/%2e/auth/login`
    ]) {
      const rawDotRes = await handler.handleRequest({
        url: rawDotUrl,
        method: 'GET',
        headers: new Headers()
      } as unknown as Request)
      expect(rawDotRes.status).toBe(400)
    }
    expect(fetchImpl).not.toHaveBeenCalled()

    // 4. 204 No Content response does not throw
    const noContentRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me/avatar`, { method: 'DELETE' })
    )
    expect(noContentRes.status).toBe(204)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('does not write stale login tokens if active origin changed mid-flight and returns Response.error() on network error', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    let activeOrigin = 'http://server-a:8000'

    const fetchImpl = vi.fn(async (input: string) => {
      if (input.endsWith('/api/auth/login')) {
        // Simulate origin switching mid-flight before response arrives
        activeOrigin = 'http://server-b:8000'
        return new Response(
          JSON.stringify({ success: true, message: 'ok', data: {}, meta: { trace_id: null } }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              [ACCESS_TOKEN_RESPONSE_HEADER]: 'stale-a-acc',
              [REFRESH_TOKEN_HEADER]: 'stale-a-ref'
            }
          }
        )
      }
      throw new TypeError('connect ECONNREFUSED')
    })

    const handler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => activeOrigin,
      tokenStore,
      fetchImpl
    })

    await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth/login`, { method: 'POST' })
    )
    expect(tokenStore.getTokens('http://server-a:8000')).toBeNull()
    expect(tokenStore.getTokens('http://server-b:8000')).toBeNull()

    const netErrRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/system/ready`, { method: 'GET' })
    )
    expect(netErrRes.type).toBe('error')
  })

  it('blocks upstream 3xx redirects without following them or leaking Bearer tokens, and canonicalizes auth paths', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    tokenStore.setTokens('http://server-a:8000', {
      accessToken: 'secret-access',
      refreshToken: 'secret-refresh'
    })

    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit')
      expect(init?.redirect).toBe('manual')
      const headers = new Headers(init?.headers)

      if (input.endsWith('/api/system/ready')) {
        return new Response(null, {
          status: 301,
          headers: { Location: 'https://server-a.example.com/api/system/ready' }
        })
      }
      if (input.endsWith('/api/me')) {
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://evil.example/steal' }
        })
      }
      if (input.endsWith('/api/auth/%6cogin')) {
        expect(headers.get(AUTH_TRANSPORT_HEADER)).toBe('bearer')
        expect(headers.get('Authorization')).toBeNull()
        return new Response(
          JSON.stringify({ success: true, message: 'ok', data: {}, meta: { trace_id: null } }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              [ACCESS_TOKEN_RESPONSE_HEADER]: 'encoded-acc',
              [REFRESH_TOKEN_HEADER]: 'encoded-ref'
            }
          }
        )
      }
      if (input.endsWith('/api/auth/logout/')) {
        expect(headers.get(AUTH_TRANSPORT_HEADER)).toBe('bearer')
        expect(headers.get(REFRESH_TOKEN_HEADER)).toBe('encoded-ref')
        throw new TypeError('network down')
      }
      return new Response('ok', { status: 200 })
    })

    const handler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => 'http://server-a:8000',
      tokenStore,
      fetchImpl
    })

    const probe = await handler.testConnection('http://server-a:8000')
    expect(probe.ok).toBe(false)
    expect(probe.status).toBe(301)
    expect(probe.message).toContain('重定向')

    const redirectRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me`, { method: 'GET' })
    )
    expect(redirectRes.status).toBe(502)
    const redirectPayload = (await redirectRes.json()) as { error: { code: string } }
    expect(redirectPayload.error.code).toBe('UPSTREAM_REDIRECT_BLOCKED')

    const encodedLoginRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth/%6cogin`, { method: 'POST' })
    )
    expect(encodedLoginRes.status).toBe(200)
    expect(tokenStore.getTokens('http://server-a:8000')).toEqual({
      accessToken: 'encoded-acc',
      refreshToken: 'encoded-ref'
    })

    // Trailing slash on /auth/logout/ still matches logout and clears local tokens even on network failure
    const failedLogoutRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth/logout/`, { method: 'POST' })
    )
    expect(failedLogoutRes.type).toBe('error')
    expect(tokenStore.getTokens('http://server-a:8000')).toBeNull()

    // Electron net.fetch throws Error('Redirect was cancelled') under redirect: 'manual'
    const electronRedirectHandler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => 'http://server-a:8000',
      tokenStore,
      fetchImpl: vi.fn(async () => {
        throw new Error('Redirect was cancelled')
      })
    })
    const electronProbe = await electronRedirectHandler.testConnection('http://server-a:8000')
    expect(electronProbe.ok).toBe(false)
    expect(electronProbe.message).toContain('重定向')
    const electronRedirectRes = await electronRedirectHandler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me`, { method: 'GET' })
    )
    expect(electronRedirectRes.status).toBe(502)
    expect(((await electronRedirectRes.json()) as { error: { code: string } }).error.code).toBe(
      'UPSTREAM_REDIRECT_BLOCKED'
    )
  })

  it('prevents in-flight /auth/refresh from resurrecting tokens after invalidateSessionRequests or during origin switch', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    tokenStore.setTokens('http://server-a:8000', {
      accessToken: 'a-acc-1',
      refreshToken: 'a-ref-1'
    })

    let resolveRefresh!: (response: Response) => void
    let resolveRevoke!: (response: Response) => void
    let activeOrigin = 'http://server-a:8000'
    let refreshSignal: AbortSignal | undefined

    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual')
      if (input.endsWith('/api/auth/refresh')) {
        refreshSignal = init?.signal ?? undefined
        return new Promise<Response>((resolve) => {
          resolveRefresh = resolve
        })
      }
      if (input.endsWith('/api/auth/logout')) {
        return new Promise<Response>((resolve) => {
          resolveRevoke = resolve
        })
      }
      return new Response('ok', { status: 200 })
    })

    const handler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => activeOrigin,
      tokenStore,
      fetchImpl
    })

    const coordinator = new ServerOriginSwitchCoordinator({
      getActiveOrigin: () => activeOrigin,
      setActiveOrigin: (next) => {
        activeOrigin = next
      },
      tokenStore,
      revokeOriginSession: (origin, tokens) => handler.revokeOriginSession(origin, tokens),
      onBeforeOriginSwitch: () => handler.beginOriginSwitch(),
      onAfterOriginSwitch: () => handler.endOriginSwitch(),
      onOriginSwitched: () => undefined
    })

    // 1. Start an in-flight /auth/refresh to Server A
    const refreshPromise = handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/auth/refresh`, { method: 'POST' })
    )
    await Promise.resolve()

    // 2. Begin switching to Server B while Server A's /auth/logout is still pending
    const switchPromise = coordinator.switchOrigin(
      'http://server-b:8000',
      () => 'http://server-b:8000'
    )
    await Promise.resolve()
    expect(refreshSignal?.aborted).toBe(true)

    // 3. Any stray request arriving while switch is in progress fails fast without hitting upstream
    const strayRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me`, { method: 'GET' })
    )
    expect(strayRes.type).toBe('error')

    // 4. Even if the in-flight refresh somehow resolved with fresh tokens before revoke finishes,
    // epoch guard MUST prevent resurrecting Server A's tokens.
    resolveRefresh(
      new Response(
        JSON.stringify({ success: true, message: 'ok', data: {}, meta: { trace_id: null } }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            [ACCESS_TOKEN_RESPONSE_HEADER]: 'resurrected-acc',
            [REFRESH_TOKEN_HEADER]: 'resurrected-ref'
          }
        }
      )
    )
    await refreshPromise
    expect(tokenStore.getTokens('http://server-a:8000')).toBeNull()

    // 5. Finish remote revoke; switch completes cleanly and subsequent requests work again
    resolveRevoke(new Response(null, { status: 200 }))
    await switchPromise
    expect(activeOrigin).toBe('http://server-b:8000')
    expect(tokenStore.getTokens('http://server-a:8000')).toBeNull()

    const afterSwitchRes = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me`, { method: 'GET' })
    )
    expect(afterSwitchRes.status).toBe(200)
  })

  it('aborts upstream non-SSE stream on reader cancel and errors stream instead of truncating on main abort', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    const encoder = new TextEncoder()
    const signals: AbortSignal[] = []

    const fetchImpl = vi.fn(async (_input: string, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal
      signals.push(signal)
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('{"part":1'))
          signal.addEventListener(
            'abort',
            () => {
              controller.error(new DOMException('Aborted', 'AbortError'))
            },
            { once: true }
          )
        }
      })
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    })

    const handler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => 'http://server-a:8000',
      tokenStore,
      fetchImpl
    })

    // 1. Reader cancel aborts upstream fetch
    const res1 = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me`, { method: 'GET' })
    )
    const reader1 = res1.body!.getReader()
    await reader1.read()
    await reader1.cancel()
    expect(signals[0]?.aborted).toBe(true)

    // 2. Main-process invalidation surfaces stream error instead of silently closing as valid truncated JSON
    const res2 = await handler.handleRequest(
      new Request(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/me`, { method: 'GET' })
    )
    const reader2 = res2.body!.getReader()
    await reader2.read()
    handler.invalidateSessionRequests()
    await expect(reader2.read()).rejects.toThrow()
  })
})

describe('ServerOriginSwitchCoordinator', () => {
  it('clears OLD origin tokens and revokes OLD remote session before mutating activeApiOrigin while preserving NEW origin tokens', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    tokenStore.setTokens('http://server-a:8000', {
      accessToken: 'a-access',
      refreshToken: 'a-refresh'
    })
    tokenStore.setTokens('http://server-b:8000', {
      accessToken: 'b-access',
      refreshToken: 'b-refresh'
    })

    let activeOrigin = 'http://server-a:8000'
    const events: string[] = []
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      events.push(`revoke:${input}:active=${activeOrigin}`)
      expect(init?.credentials).toBe('omit')
      const headers = new Headers(init?.headers)
      expect(headers.get(AUTH_TRANSPORT_HEADER)).toBe('bearer')
      expect(headers.get('Authorization')).toBe('Bearer a-access')
      expect(headers.get(REFRESH_TOKEN_HEADER)).toBe('a-refresh')
      expect(tokenStore.getTokens('http://server-a:8000')).toBeNull()
      return new Response(null, { status: 200 })
    })

    const protocolHandler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => activeOrigin,
      tokenStore,
      fetchImpl
    })

    const coordinator = new ServerOriginSwitchCoordinator({
      getActiveOrigin: () => activeOrigin,
      setActiveOrigin: (next) => {
        events.push(`setActive:${next}`)
        activeOrigin = next
      },
      tokenStore,
      revokeOriginSession: (origin, tokens) => protocolHandler.revokeOriginSession(origin, tokens),
      onBeforeOriginSwitch: () => {
        events.push(`beforeSwitch:active=${activeOrigin}`)
      },
      onOriginSwitched: (next) => {
        events.push(`switched:${next}`)
      }
    })

    const persisted = await coordinator.switchOrigin(
      'http://server-b:8000',
      () => 'http://server-b:8000'
    )
    expect(persisted).toBe('http://server-b:8000')
    expect(activeOrigin).toBe('http://server-b:8000')
    expect(tokenStore.getTokens('http://server-a:8000')).toBeNull()
    expect(tokenStore.getTokens('http://server-b:8000')).toEqual({
      accessToken: 'b-access',
      refreshToken: 'b-refresh'
    })
    expect(events).toEqual([
      'beforeSwitch:active=http://server-a:8000',
      'revoke:http://server-a:8000/api/auth/logout:active=http://server-a:8000',
      'setActive:http://server-b:8000',
      'switched:http://server-b:8000'
    ])

    // Switching to the same origin is a no-op and does NOT clear Server B's token.
    await coordinator.switchOrigin('http://server-b:8000', () => 'http://server-b:8000')
    expect(tokenStore.getTokens('http://server-b:8000')).toEqual({
      accessToken: 'b-access',
      refreshToken: 'b-refresh'
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('still completes switch and clears OLD origin tokens when OLD server is unreachable', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    tokenStore.setTokens('http://dead-server:8000', {
      accessToken: 'dead-acc',
      refreshToken: 'dead-ref'
    })

    let activeOrigin = 'http://dead-server:8000'
    const protocolHandler = new DesktopApiProtocolHandler({
      getActiveOrigin: () => activeOrigin,
      tokenStore,
      fetchImpl: vi.fn(async () => {
        throw new TypeError('connect ECONNREFUSED')
      })
    })
    const coordinator = new ServerOriginSwitchCoordinator({
      getActiveOrigin: () => activeOrigin,
      setActiveOrigin: (next) => {
        activeOrigin = next
      },
      tokenStore,
      revokeOriginSession: (origin, tokens) => protocolHandler.revokeOriginSession(origin, tokens),
      onBeforeOriginSwitch: () => undefined,
      onOriginSwitched: () => undefined
    })

    await expect(
      coordinator.switchOrigin('http://localhost:8000', () => 'http://localhost:8000')
    ).resolves.toBe('http://localhost:8000')
    expect(activeOrigin).toBe('http://localhost:8000')
    expect(tokenStore.getTokens('http://dead-server:8000')).toBeNull()
  })

  it('preserves active origin, tokens, and session if persisting the new server config fails', async () => {
    const tokenStore = new DesktopAuthTokenStore({
      userDataRoot: '/mock-user-data',
      safeStorage: createFakeSafeStorage(true),
      fileSystem: createMemoryFs()
    })
    tokenStore.setTokens('http://server-a:8000', {
      accessToken: 'a-access',
      refreshToken: 'a-refresh'
    })

    let activeOrigin = 'http://server-a:8000'
    const revokeOriginSession = vi.fn(async () => undefined)
    const onBeforeOriginSwitch = vi.fn()
    const onAfterOriginSwitch = vi.fn()
    const onOriginSwitched = vi.fn()

    const coordinator = new ServerOriginSwitchCoordinator({
      getActiveOrigin: () => activeOrigin,
      setActiveOrigin: (next) => {
        activeOrigin = next
      },
      tokenStore,
      revokeOriginSession,
      onBeforeOriginSwitch,
      onAfterOriginSwitch,
      onOriginSwitched
    })

    await expect(
      coordinator.switchOrigin('http://server-b:8000', () => {
        throw new Error('EACCES: read-only filesystem')
      })
    ).rejects.toThrow('EACCES')

    expect(activeOrigin).toBe('http://server-a:8000')
    expect(tokenStore.getTokens('http://server-a:8000')).toEqual({
      accessToken: 'a-access',
      refreshToken: 'a-refresh'
    })
    expect(revokeOriginSession).not.toHaveBeenCalled()
    expect(onBeforeOriginSwitch).not.toHaveBeenCalled()
    expect(onAfterOriginSwitch).not.toHaveBeenCalled()
    expect(onOriginSwitched).not.toHaveBeenCalled()
  })
})

describe('windowIpcCapabilities createIpcAuthorizer runtime enforcement', () => {
  function createFakeSender(url: string): {
    sender: WebContents
    mainFrame: WebFrameMain
    subFrame: WebFrameMain
  } {
    const mainFrame = { url } as unknown as WebFrameMain
    const subFrame = { url } as unknown as WebFrameMain
    const sender = { mainFrame } as unknown as WebContents
    return { sender, mainFrame, subFrame }
  }

  it('blocks cross-window privileged writes, subframes, untrusted URLs, and unknown windows at runtime', () => {
    const kinds = new Map<WebContents, WindowKind>()
    const authorizer = createIpcAuthorizer(
      (sender) => kinds.get(sender) ?? null,
      (url) => url.startsWith('app://renderer/')
    )

    const mainWin = createFakeSender('app://renderer/index.html')
    const startupWin = createFakeSender('app://renderer/startup.html')
    const petWin = createFakeSender('app://renderer/pet.html')
    const unknownWin = createFakeSender('app://renderer/unknown.html')
    const untrustedWin = createFakeSender('https://evil.example/phish.html')

    kinds.set(mainWin.sender, 'main')
    kinds.set(startupWin.sender, 'startup')
    kinds.set(petWin.sender, 'live2d-pet')
    kinds.set(untrustedWin.sender, 'main')

    // Authorized main-window writes and read-only startup/pet getOrigin succeed
    expect(() =>
      authorizer(mainWin.sender, IPC_CHANNELS.serverConfig.setOrigin, mainWin.mainFrame)
    ).not.toThrow()
    expect(() =>
      authorizer(startupWin.sender, IPC_CHANNELS.serverConfig.getOrigin, startupWin.mainFrame)
    ).not.toThrow()
    expect(() =>
      authorizer(petWin.sender, IPC_CHANNELS.serverConfig.getOrigin, petWin.mainFrame)
    ).not.toThrow()

    // Startup and live2d-pet windows cannot invoke main-only serverConfig write channels
    for (const channel of [
      IPC_CHANNELS.serverConfig.setOrigin,
      IPC_CHANNELS.serverConfig.resetOrigin,
      IPC_CHANNELS.serverConfig.testConnection
    ] as const) {
      expect(() => authorizer(startupWin.sender, channel, startupWin.mainFrame)).toThrow(
        `IPC_UNAUTHORIZED:${channel}`
      )
      expect(() => authorizer(petWin.sender, channel, petWin.mainFrame)).toThrow(
        `IPC_UNAUTHORIZED:${channel}`
      )
    }

    // Subframes, missing frames, untrusted URLs, and unregistered senders are rejected even on allowed channels
    expect(() =>
      authorizer(mainWin.sender, IPC_CHANNELS.serverConfig.getOrigin, mainWin.subFrame)
    ).toThrow(`IPC_UNAUTHORIZED:${IPC_CHANNELS.serverConfig.getOrigin}`)
    expect(() => authorizer(mainWin.sender, IPC_CHANNELS.serverConfig.getOrigin, null)).toThrow(
      `IPC_UNAUTHORIZED:${IPC_CHANNELS.serverConfig.getOrigin}`
    )
    expect(() =>
      authorizer(untrustedWin.sender, IPC_CHANNELS.serverConfig.getOrigin, untrustedWin.mainFrame)
    ).toThrow(`IPC_UNAUTHORIZED:${IPC_CHANNELS.serverConfig.getOrigin}`)
    expect(() =>
      authorizer(unknownWin.sender, IPC_CHANNELS.serverConfig.getOrigin, unknownWin.mainFrame)
    ).toThrow(`IPC_UNAUTHORIZED:${IPC_CHANNELS.serverConfig.getOrigin}`)

    // End-to-end IPC registrar dispatch enforces authorizer before invoking handler/listener
    const invokeHandlers = new Map<
      string,
      (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
    >()
    const eventHandlers = new Map<string, (event: IpcMainEvent, ...args: unknown[]) => void>()
    const ipcMain: IpcMainRegistrar = {
      handle: (channel, listener) => {
        invokeHandlers.set(channel, listener)
      },
      on: (channel, listener) => {
        eventHandlers.set(channel, listener)
      }
    }
    const setOriginHandler = vi.fn((_event: IpcMainInvokeEvent, origin: string) => origin)
    const petCommandListener = vi.fn()
    registerInvokeHandler(
      ipcMain,
      authorizer,
      IPC_CHANNELS.serverConfig.setOrigin,
      setOriginHandler
    )
    registerRendererEvent(ipcMain, authorizer, IPC_CHANNELS.live2dPet.command, petCommandListener)

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const invokeSetOrigin = invokeHandlers.get(IPC_CHANNELS.serverConfig.setOrigin)!
      expect(() =>
        invokeSetOrigin(
          { sender: petWin.sender, senderFrame: petWin.mainFrame } as unknown as IpcMainInvokeEvent,
          'http://127.0.0.1:9000'
        )
      ).toThrow(`IPC_UNAUTHORIZED:${IPC_CHANNELS.serverConfig.setOrigin}`)
      expect(setOriginHandler).not.toHaveBeenCalled()

      invokeSetOrigin(
        { sender: mainWin.sender, senderFrame: mainWin.mainFrame } as unknown as IpcMainInvokeEvent,
        'http://127.0.0.1:8000'
      )
      expect(setOriginHandler).toHaveBeenCalledTimes(1)

      const onPetCommand = eventHandlers.get(IPC_CHANNELS.live2dPet.command)!
      onPetCommand(
        { sender: startupWin.sender, senderFrame: startupWin.mainFrame } as unknown as IpcMainEvent,
        { type: 'select-character', characterId: 1, modelId: 'pixel-cat', emotion: 'calm' }
      )
      expect(petCommandListener).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })
})
