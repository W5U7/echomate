import { describe, expect, it } from 'vitest'

import {
  resolveRendererPublicAssetBaseUrl,
  resolveRendererPublicAssetUrl
} from './rendererPublicAssetUrl'

describe('rendererPublicAssetUrl', () => {
  it('resolves startup and auth icons relative to out/renderer in production file URLs without root-leading slashes', () => {
    const baseUrl = resolveRendererPublicAssetBaseUrl(
      'file:///D:/apps/EchoMate/resources/app.asar/out/renderer/assets/index-abc123.js',
      'file:///login',
      '/',
      true
    )

    expect(baseUrl).toBe('file:///D:/apps/EchoMate/resources/app.asar/out/renderer/')

    const startupIconUrl = resolveRendererPublicAssetUrl('echomate-icon.png', baseUrl)
    const authIconUrl = resolveRendererPublicAssetUrl('echomate-auth-icon.png', baseUrl)

    expect(startupIconUrl).toBe(
      'file:///D:/apps/EchoMate/resources/app.asar/out/renderer/echomate-icon.png'
    )
    expect(authIconUrl).toBe(
      'file:///D:/apps/EchoMate/resources/app.asar/out/renderer/echomate-auth-icon.png'
    )
    expect(startupIconUrl.startsWith('/')).toBe(false)
    expect(authIconUrl.startsWith('/')).toBe(false)
    expect(startupIconUrl).not.toBe('file:///echomate-icon.png')
    expect(authIconUrl).not.toBe('file:///echomate-auth-icon.png')
  })

  it('strips leading slashes from asset paths before resolving', () => {
    const baseUrl = 'file:///D:/apps/EchoMate/out/renderer/'
    expect(resolveRendererPublicAssetUrl('/echomate-icon.png', baseUrl)).toBe(
      'file:///D:/apps/EchoMate/out/renderer/echomate-icon.png'
    )
  })

  it('resolves against vite base url during development', () => {
    const baseUrl = resolveRendererPublicAssetBaseUrl(
      'http://localhost:5173/src/services/rendererPublicAssetUrl.ts',
      'http://localhost:5173/login',
      '/',
      false
    )

    expect(resolveRendererPublicAssetUrl('echomate-auth-icon.png', baseUrl)).toBe(
      'http://localhost:5173/echomate-auth-icon.png'
    )
  })

  it('rejects empty or directory-traversal asset paths', () => {
    const baseUrl = 'file:///D:/apps/EchoMate/out/renderer/'
    expect(() => resolveRendererPublicAssetUrl('', baseUrl)).toThrow(
      'INVALID_RENDERER_PUBLIC_ASSET_PATH:'
    )
    expect(() => resolveRendererPublicAssetUrl('/', baseUrl)).toThrow(
      'INVALID_RENDERER_PUBLIC_ASSET_PATH:/'
    )
    expect(() => resolveRendererPublicAssetUrl('../secret.png', baseUrl)).toThrow(
      'INVALID_RENDERER_PUBLIC_ASSET_PATH:../secret.png'
    )
    expect(() => resolveRendererPublicAssetUrl('dir\\icon.png', baseUrl)).toThrow(
      'INVALID_RENDERER_PUBLIC_ASSET_PATH:dir\\icon.png'
    )
  })
})
