import { describe, expect, it } from 'vitest'

import { AuthSessionCoordinator } from './authSessionCoordinator'

describe('AuthSessionCoordinator', () => {
  it('serializes concurrent refresh requests across windows and avoids double rotation', async () => {
    const coordinator = new AuthSessionCoordinator()

    const firstTurn = await coordinator.beginRefresh(0, 101)
    expect(firstTurn).toEqual({ status: 'run', generation: 0, leaseId: 1 })

    const secondTurnPromise = coordinator.beginRefresh(0, 202)
    const finished = coordinator.finishRefresh(firstTurn.leaseId!, true)
    expect(finished).toEqual({ generation: 1 })

    const secondTurn = await secondTurnPromise
    expect(secondTurn).toEqual({ status: 'already-refreshed', generation: 1 })

    // A late third caller that still saw generation 0 also skips redundant refresh
    const thirdTurn = await coordinator.beginRefresh(0, 303)
    expect(thirdTurn).toEqual({ status: 'already-refreshed', generation: 1 })
  })

  it('resolves queued waiters as non-expired transient failed when active refresh owner dies or errors', async () => {
    const coordinator = new AuthSessionCoordinator()

    const firstTurn = await coordinator.beginRefresh(0, 101)
    expect(firstTurn.status).toBe('run')

    const waiterPromise = coordinator.beginRefresh(0, 202)
    coordinator.releaseOwnerLeases(101)

    await expect(waiterPromise).resolves.toEqual({
      status: 'failed',
      generation: 0,
      expired: false
    })
  })

  it('distinguishes expired refresh failure from transient failure for queued waiters', async () => {
    const coordinator = new AuthSessionCoordinator()

    const firstTurn = await coordinator.beginRefresh(0, 101)
    const waiterPromise = coordinator.beginRefresh(0, 202)
    coordinator.finishRefresh(firstTurn.leaseId!, false, true)

    await expect(waiterPromise).resolves.toEqual({
      status: 'failed',
      generation: 0,
      expired: true
    })
  })

  it('resolves queued waiters as non-expired on resetForOriginSwitch so new server tokens are not wiped', async () => {
    const coordinator = new AuthSessionCoordinator()

    const firstTurn = await coordinator.beginRefresh(0, 101)
    expect(firstTurn.status).toBe('run')
    const waiterPromise = coordinator.beginRefresh(0, 202)

    coordinator.resetForOriginSwitch()

    await expect(waiterPromise).resolves.toEqual({
      status: 'failed',
      generation: 1,
      expired: false
    })
    expect(coordinator.getGeneration()).toBe(1)
  })
})
