import type { WebContents } from 'electron'

import type { RendererLoaderOptions } from './rendererLoader'

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:'])

export interface RendererSecurityPolicy {
  isTrustedFrameUrl(url: string): boolean
  isAllowedNavigationUrl(url: string): boolean
}

export function createRendererSecurityPolicy(
  options: Pick<RendererLoaderOptions, 'isDevelopment' | 'rendererUrl'>
): RendererSecurityPolicy {
  const developmentOrigin =
    options.isDevelopment && options.rendererUrl ? parseUrl(options.rendererUrl)?.origin : undefined

  return {
    isTrustedFrameUrl: (url) => {
      const parsed = parseUrl(url)
      return developmentOrigin ? parsed?.origin === developmentOrigin : parsed?.protocol === 'file:'
    },
    isAllowedNavigationUrl: (url) => {
      return !!developmentOrigin && parseUrl(url)?.origin === developmentOrigin
    }
  }
}

export function installWindowSecurityPolicy(
  webContents: WebContents,
  policy: RendererSecurityPolicy,
  openExternal: (url: string) => void
): void {
  webContents.on('will-navigate', (event) => {
    if (policy.isAllowedNavigationUrl(event.url)) return

    event.preventDefault()
    if (!policy.isTrustedFrameUrl(event.url) && isAllowedExternalUrl(event.url)) {
      openExternal(event.url)
    }
  })

  webContents.setWindowOpenHandler(({ url }) => {
    if (!policy.isTrustedFrameUrl(url) && isAllowedExternalUrl(url)) {
      openExternal(url)
    }
    return { action: 'deny' }
  })
}

export function isAllowedExternalUrl(url: string): boolean {
  const parsed = parseUrl(url)
  return !!parsed && ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}
