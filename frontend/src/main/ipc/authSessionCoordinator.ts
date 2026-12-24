import type { AuthRefreshTurnResult } from '../../shared/electronIpcContract'

export type { AuthRefreshTurnResult }

interface PendingRefreshWaiter {
  resolve: (result: AuthRefreshTurnResult) => void
}

interface ActiveRefreshLease {
  leaseId: number
  ownerId: number
  timeout: ReturnType<typeof setTimeout>
}

export interface AuthSessionCoordinatorOptions {
  leaseTimeoutMs?: number
  setTimeoutFn?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  clearTimeoutFn?: (timer: ReturnType<typeof setTimeout>) => void
}

const DEFAULT_LEASE_TIMEOUT_MS = 20_000

export class AuthSessionCoordinator {
  private generation = 0
  private nextLeaseId = 1
  private activeLease: ActiveRefreshLease | null = null
  private readonly waiters: PendingRefreshWaiter[] = []
  private readonly leaseTimeoutMs: number
  private readonly setTimeoutFn: (
    callback: () => void,
    delayMs: number
  ) => ReturnType<typeof setTimeout>
  private readonly clearTimeoutFn: (timer: ReturnType<typeof setTimeout>) => void

  constructor(options: AuthSessionCoordinatorOptions = {}) {
    this.leaseTimeoutMs = options.leaseTimeoutMs ?? DEFAULT_LEASE_TIMEOUT_MS
    this.setTimeoutFn =
      options.setTimeoutFn ?? ((callback, delayMs) => setTimeout(callback, delayMs))
    this.clearTimeoutFn = options.clearTimeoutFn ?? ((timer) => clearTimeout(timer))
  }

  getGeneration(): number {
    return this.generation
  }

  beginRefresh(seenGeneration: number, ownerId: number): Promise<AuthRefreshTurnResult> {
    if (seenGeneration < this.generation) {
      return Promise.resolve({
        status: 'already-refreshed',
        generation: this.generation
      })
    }

    if (!this.activeLease) {
      const leaseId = this.nextLeaseId
      this.nextLeaseId += 1
      const timeout = this.setTimeoutFn(() => {
        if (this.activeLease?.leaseId === leaseId) {
          this.finishRefresh(leaseId, false)
        }
      }, this.leaseTimeoutMs)
      this.activeLease = { leaseId, ownerId, timeout }
      return Promise.resolve({
        status: 'run',
        generation: this.generation,
        leaseId
      })
    }

    return new Promise<AuthRefreshTurnResult>((resolve) => {
      this.waiters.push({ resolve })
    })
  }

  finishRefresh(leaseId: number, succeeded: boolean, expired = false): { generation: number } {
    if (!this.activeLease || this.activeLease.leaseId !== leaseId) {
      return { generation: this.generation }
    }

    this.clearTimeoutFn(this.activeLease.timeout)
    this.activeLease = null

    if (succeeded) {
      this.generation += 1
    }

    const waiterResult: AuthRefreshTurnResult = succeeded
      ? {
          status: 'already-refreshed',
          generation: this.generation
        }
      : {
          status: 'failed',
          generation: this.generation,
          expired: Boolean(expired)
        }
    this.drainWaiters(waiterResult)
    return { generation: this.generation }
  }

  releaseOwnerLeases(ownerId: number): void {
    if (this.activeLease?.ownerId === ownerId) {
      this.finishRefresh(this.activeLease.leaseId, false, false)
    }
  }

  resetForSessionEnd(): void {
    if (this.activeLease) {
      this.clearTimeoutFn(this.activeLease.timeout)
      this.activeLease = null
    }
    this.generation += 1
    this.drainWaiters({
      status: 'failed',
      generation: this.generation,
      expired: true
    })
  }

  resetForOriginSwitch(): void {
    if (this.activeLease) {
      this.clearTimeoutFn(this.activeLease.timeout)
      this.activeLease = null
    }
    this.generation += 1
    this.drainWaiters({
      status: 'failed',
      generation: this.generation,
      expired: false
    })
  }

  private drainWaiters(result: AuthRefreshTurnResult): void {
    const pending = this.waiters.splice(0, this.waiters.length)
    for (const waiter of pending) {
      waiter.resolve(result)
    }
  }
}
