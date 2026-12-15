import type { BrowserWindow } from 'electron'
import { join } from 'path'

export type RendererWindowMode = 'main' | 'startup' | 'live2d-pet'

export interface RendererLoaderOptions {
  dirname: string
  isDevelopment: boolean
  rendererUrl?: string
}

export function loadRendererWindow(
  window: BrowserWindow,
  mode: RendererWindowMode,
  options: RendererLoaderOptions
): void {
  if (options.isDevelopment && options.rendererUrl) {
    if (mode === 'main') {
      void window.loadURL(options.rendererUrl)
      return
    }

    const url = new URL(options.rendererUrl)
    url.searchParams.set('window', mode)
    void window.loadURL(url.toString())
    return
  }

  const rendererPath = join(options.dirname, '../renderer/index.html')
  if (mode === 'main') {
    void window.loadFile(rendererPath)
    return
  }

  void window.loadFile(rendererPath, { query: { window: mode } })
}
