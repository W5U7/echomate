import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CharacterItem } from '@renderer/types/characterServiceType'

import { createLive2DProactiveScheduler } from './proactiveScheduler'

function createCharacter(id: number): CharacterItem {
  return {
    id,
    user_id: 1,
    name: `角色-${id}`,
    avatar_url: null,
    short_description: '桌宠测试角色',
    created_at: '2026-05-24T00:00:00Z',
    updated_at: '2026-05-24T00:00:00Z',
    profile: null
  }
}

describe('createLive2DProactiveScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('skips remote observation when main window shared SSE stream is not ready', async () => {
    const reportWithScreenObservation = vi.fn().mockResolvedValue({ status: 'queued' })
    const getMainStreamReady = vi.fn().mockResolvedValue({ ready: false })

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail: vi.fn().mockResolvedValue(createCharacter(1)),
      getPetSettings: vi.fn().mockResolvedValue({ visible: true }),
      getMainStreamReady,
      reportWithScreenObservation,
      reportSignal: vi.fn().mockResolvedValue({ status: 'queued' }),
      resolveFrequencyConfig: () => ({
        mode: 'custom',
        interval_minutes: 1,
        probability: 100
      }),
      resolveScreenObservationConfig: () => ({ enabled: true })
    })

    scheduler.start()
    await scheduler.setCharacter(1)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(getMainStreamReady).toHaveBeenCalledTimes(1)
    expect(reportWithScreenObservation).not.toHaveBeenCalled()
    scheduler.stop()
  })

  it('suppresses capture for 180s when main chat is recently active', async () => {
    const reportWithScreenObservation = vi.fn().mockResolvedValue({ status: 'queued' })
    let chatActive = true

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail: vi.fn().mockResolvedValue(createCharacter(2)),
      getPetSettings: vi.fn().mockResolvedValue({ visible: true }),
      getMainStreamReady: vi.fn().mockResolvedValue({ ready: true }),
      isChatRecentlyActive: () => chatActive,
      reportWithScreenObservation,
      reportSignal: vi.fn().mockResolvedValue({ status: 'queued' }),
      resolveFrequencyConfig: () => ({
        mode: 'custom',
        interval_minutes: 1,
        probability: 100
      }),
      resolveScreenObservationConfig: () => ({ enabled: true })
    })

    scheduler.start()
    await scheduler.setCharacter(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportWithScreenObservation).not.toHaveBeenCalled()

    // 180s 抑制期内不会提前触发
    await vi.advanceTimersByTimeAsync(120_000)
    expect(reportWithScreenObservation).not.toHaveBeenCalled()

    // 超过 180s 且主聊天不再活跃后恢复触发
    chatActive = false
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportWithScreenObservation).toHaveBeenCalledTimes(1)
    scheduler.stop()
  })

  it('honors backend retry_after_seconds AIMD backoff delay and cancels stale generation on character switch', async () => {
    const inFlight: {
      resolve: ((value: { status: 'skipped'; retry_after_seconds: number }) => void) | null
    } = { resolve: null }
    const isCurrentSnapshots: boolean[] = []
    const reportWithScreenObservation = vi.fn().mockImplementation(
      (req: { characterId: number; isCurrent: () => boolean }) =>
        new Promise((resolve) => {
          if (req.characterId === 10) {
            inFlight.resolve = (res) => {
              isCurrentSnapshots.push(req.isCurrent())
              resolve(res)
            }
          } else {
            resolve({
              status: 'skipped',
              skip_reason: 'frequency_cooldown',
              retry_after_seconds: 240
            })
          }
        })
    )

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail: vi
        .fn()
        .mockImplementation((id: number) => Promise.resolve(createCharacter(id))),
      getPetSettings: vi.fn().mockResolvedValue({ visible: true }),
      getMainStreamReady: vi.fn().mockResolvedValue({ ready: true }),
      reportWithScreenObservation,
      reportSignal: vi.fn().mockResolvedValue({ status: 'queued' }),
      resolveFrequencyConfig: () => ({
        mode: 'custom',
        interval_minutes: 1,
        probability: 100
      }),
      resolveScreenObservationConfig: () => ({ enabled: true })
    })

    scheduler.start()
    await scheduler.setCharacter(10)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportWithScreenObservation).toHaveBeenCalledTimes(1)

    // 在途切换角色 -> generation 递增使旧请求失效
    await scheduler.setCharacter(20)
    inFlight.resolve?.({ status: 'skipped', retry_after_seconds: 30 })
    await Promise.resolve()
    expect(isCurrentSnapshots).toEqual([false])

    // 角色 20 首次触发返回 retry_after_seconds=240（4分钟退避）
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportWithScreenObservation).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(180_000)
    expect(reportWithScreenObservation).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportWithScreenObservation).toHaveBeenCalledTimes(3)
    scheduler.stop()
  })
})
