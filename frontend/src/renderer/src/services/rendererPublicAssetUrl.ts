const DEFAULT_RENDERER_PUBLIC_ASSET_BASE_URL = resolveRendererPublicAssetBaseUrl()

export function resolveRendererPublicAssetBaseUrl(
  moduleUrl = import.meta.url,
  pageUrl = window.location.href,
  viteBaseUrl = import.meta.env.BASE_URL,
  production = import.meta.env.PROD
): string {
  // The router may turn a production file URL into file:///login. The current bundle URL keeps
  // pointing at out/renderer/assets, so it remains a stable anchor for public assets.
  if (production) return new URL('../', moduleUrl).toString()
  return new URL(viteBaseUrl, pageUrl).toString()
}

export function resolveRendererPublicAssetUrl(
  assetPath: string,
  baseUrl = DEFAULT_RENDERER_PUBLIC_ASSET_BASE_URL
): string {
  const normalizedPath = assetPath.replace(/^\/+/, '')
  if (!normalizedPath || normalizedPath.startsWith('../') || normalizedPath.includes('\\')) {
    throw new Error(`INVALID_RENDERER_PUBLIC_ASSET_PATH:${assetPath}`)
  }
  return new URL(normalizedPath, baseUrl).toString()
}
