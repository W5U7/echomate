import type { EchoMatePreloadApi } from '../shared/electronIpcContract'

declare global {
  interface Window {
    api: EchoMatePreloadApi
  }
}
