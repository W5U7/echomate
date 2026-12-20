import type { DesktopAuthTokenPair, DesktopAuthTokenStore } from '../auth/desktopAuthTokenStore'

export interface ServerOriginSwitchCoordinatorOptions {
  getActiveOrigin: () => string
  setActiveOrigin: (origin: string) => void
  tokenStore: Pick<DesktopAuthTokenStore, 'getTokens' | 'clearOrigin'>
  revokeOriginSession: (origin: string, tokens: DesktopAuthTokenPair) => Promise<void>
  onBeforeOriginSwitch: () => void
  onAfterOriginSwitch?: () => void
  onOriginSwitched: (nextOrigin: string) => void
}

export class ServerOriginSwitchCoordinator {
  private readonly options: ServerOriginSwitchCoordinatorOptions
  private pendingSwitch: Promise<void> = Promise.resolve()

  constructor(options: ServerOriginSwitchCoordinatorOptions) {
    this.options = options
  }

  switchOrigin(nextOrigin: string, persistOrigin: () => string): Promise<string> {
    const run = async (): Promise<string> => {
      const previousOrigin = this.options.getActiveOrigin()
      if (nextOrigin === previousOrigin) {
        return persistOrigin()
      }

      const previousTokens = this.options.tokenStore.getTokens(previousOrigin)
      // Clear the OLD server's tokens and tear down old session state BEFORE mutating activeApiOrigin
      // so the old server's credentials are removed and the new server's stored credentials remain intact.
      this.options.tokenStore.clearOrigin(previousOrigin)
      this.options.onBeforeOriginSwitch()

      let persisted: string
      try {
        if (previousTokens) {
          await this.options.revokeOriginSession(previousOrigin, previousTokens)
        }

        persisted = persistOrigin()
        this.options.setActiveOrigin(persisted)
      } finally {
        this.options.onAfterOriginSwitch?.()
      }

      this.options.onOriginSwitched(persisted)
      return persisted
    }

    const nextPromise = this.pendingSwitch.then(run, run)
    this.pendingSwitch = nextPromise.then(
      () => undefined,
      () => undefined
    )
    return nextPromise
  }
}
