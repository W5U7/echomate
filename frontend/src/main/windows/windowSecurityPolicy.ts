import type { WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { RendererLoaderOptions } from './rendererLoader'

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:'])

export interface RendererSecurityPolicy {
  isTrustedFrameUrl(url: string): boolean
  isAllowedNavigationUrl(url: string): boolean
}

export function createRendererSecurityPolicy(
  options: Pick<RendererLoaderOptions, 'isDevelopment' | 'rendererUrl'> & { dirname?: string }
): RendererSecurityPolicy {
  const developmentOrigin =
    options.isDevelopment && options.rendererUrl ? parseUrl(options.rendererUrl)?.origin : undefined
  const trustedProductionPathname =
    !developmentOrigin && options.dirname
      ? normalizeFilePathname(
          pathToFileURL(join(options.dirname, '../renderer/index.html')).pathname
        )
      : undefined

  return {
    isTrustedFrameUrl: (url) => {
      const parsed = parseUrl(url)
      if (!parsed) return false
      if (developmentOrigin) return parsed.origin === developmentOrigin
      if (parsed.protocol !== 'file:') return false
      if (!trustedProductionPathname) return true
      return normalizeFilePathname(parsed.pathname) === trustedProductionPathname
    },
    isAllowedNavigationUrl: (url) => {
      return !!developmentOrigin && parseUrl(url)?.origin === developmentOrigin
    }
  }
}

function normalizeFilePathname(pathname: string): string {
  let decoded = pathname
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    decoded = pathname
  }
  return process.platform === 'win32' ? decoded.toLowerCase() : decoded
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
