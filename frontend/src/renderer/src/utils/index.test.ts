// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { setRuntimeApiOrigin } from '@renderer/config/runtime'
import { DESKTOP_API_PROTOCOL_ORIGIN } from '@shared/serverOriginContract'

import { resolveMediaUrl } from './index'

describe('resolveMediaUrl', () => {
  afterEach(() => {
    delete (window as { api?: unknown }).api
  })

  it('passes through empty, blob, data, http(s), and echomate-api URLs unchanged', () => {
    expect(resolveMediaUrl('')).toBe('')
    expect(resolveMediaUrl(null)).toBe('')
    expect(resolveMediaUrl('blob:http://localhost/123')).toBe('blob:http://localhost/123')
    expect(resolveMediaUrl('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA')
    expect(resolveMediaUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png')
    expect(resolveMediaUrl(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/media/1`)).toBe(
      `${DESKTOP_API_PROTOCOL_ORIGIN}/api/media/1`
    )
  })

  it('routes /api/* paths through echomate-api:// in desktop mode while keeping /uploads/* on HTTP API origin', () => {
    setRuntimeApiOrigin('http://127.0.0.1:8000')
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { serverConfig: { getOrigin: async () => 'http://127.0.0.1:8000' } }
    })

    // /api/* goes through authenticated desktop custom protocol
    expect(resolveMediaUrl('/api/avatars/1')).toBe(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/avatars/1`)
    expect(resolveMediaUrl('api/avatars/1')).toBe(`${DESKTOP_API_PROTOCOL_ORIGIN}/api/avatars/1`)

    // /uploads/* stays on activeApiOrigin because backend serves StaticFiles at /uploads
    // and DesktopApiProtocolHandler intentionally restricts proxy paths strictly to /api/*
    expect(resolveMediaUrl('/uploads/avatars/a.png')).toBe(
      'http://127.0.0.1:8000/uploads/avatars/a.png'
    )
  })

  it('resolves /api/* and /uploads/* against activeApiOrigin in non-desktop browser mode', () => {
    setRuntimeApiOrigin('http://192.168.1.10:8000')
    expect(resolveMediaUrl('/api/avatars/1')).toBe('http://192.168.1.10:8000/api/avatars/1')
    expect(resolveMediaUrl('/uploads/avatars/a.png')).toBe(
      'http://192.168.1.10:8000/uploads/avatars/a.png'
    )
  })
})
