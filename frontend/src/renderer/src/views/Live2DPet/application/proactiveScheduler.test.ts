import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CharacterItem } from '@renderer/types/characterServiceType'
import { ApiAuthenticationExpiredError, ApiServerError } from '@renderer/types/common'

import { createLive2DProactiveScheduler } from './proactiveScheduler'

function createCharacter(id: number, profile: CharacterItem['profile'] = null): CharacterItem {
  return {
    id,
    user_id: 1,
    name: `角色-${id}`,
    avatar_url: null,
    short_description: '桌宠测试角色',
    created_at: '2026-05-24T00:00:00Z',
    updated_at: '2026-05-24T00:00:00Z',
    profile
  }
}

function createProfiledCharacter(
  id: number,
  frequencyMode: 'custom' | 'silent' = 'custom'
): CharacterItem {
  return createCharacter(id, {
    id: 1,
    character_id: id,
    personality_traits: null,
    speaking_style: null,
    system_prompt: null,
    created_at: '2026-12-16T00:00:00Z',
    updated_at: '2026-12-16T00:00:00Z',
    reply_strategy: {
      merge: { window_seconds: 5 },
      chunk_timing: { seconds_per_char: 0.1, min_delay_seconds: 0.2, max_delay_seconds: 2 },
      live2d: {
        model_id: 'default',
        proactive_frequency: {
          mode: frequencyMode,
          interval_minutes: 1,
          probability: frequencyMode === 'silent' ? 0 : 100
        },
        proactive_screen_observation: {
          enabled: false
        }
      }
    }
  })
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
    const isStreamReady = vi.fn().mockResolvedValue(false)

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail: vi.fn().mockResolvedValue(createCharacter(1)),
      getPetSettings: vi.fn().mockResolvedValue({ visible: true }),
      isStreamReady,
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

    expect(isStreamReady).toHaveBeenCalledTimes(1)
    expect(reportWithScreenObservation).not.toHaveBeenCalled()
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
      isStreamReady: vi.fn().mockResolvedValue(true),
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

  it('stops permanently on 404 character deletion without 60s infinite retry polling', async () => {
    const getCharacterDetail = vi.fn(async () => {
      throw new ApiServerError('伙伴不存在', {
        code: 'CHARACTER_NOT_FOUND',
        details: null,
        traceId: null,
        status: 404
      })
    })

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail,
      getPetSettings: vi.fn(async () => ({ visible: true })),
      isStreamReady: vi.fn(async () => true),
      reportSignal: vi.fn()
    })

    scheduler.start()
    await scheduler.setCharacter(7)
    expect(getCharacterDetail).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(180_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(1)
    scheduler.stop()
  })

  it('stops permanently on 401 session expiry without polling or redundant character refetch', async () => {
    const getCharacterDetail = vi.fn().mockResolvedValueOnce(createProfiledCharacter(7))
    const reportSignal = vi.fn().mockRejectedValueOnce(
      new ApiAuthenticationExpiredError('expired', {
        code: 'TOKEN_EXPIRED',
        details: null,
        traceId: null,
        status: 401
      })
    )

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail,
      getPetSettings: vi.fn(async () => ({ visible: true })),
      isStreamReady: vi.fn(async () => true),
      reportSignal
    })

    scheduler.start()
    await scheduler.setCharacter(7)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(1)
    expect(reportSignal).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(180_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(1)
    expect(reportSignal).toHaveBeenCalledTimes(1)
    scheduler.stop()
  })

  it('suppresses polling in silent mode, resumes on config change, and halts if 180s refresh turns silent', async () => {
    const getCharacterDetail = vi
      .fn()
      .mockResolvedValueOnce(createProfiledCharacter(7, 'silent'))
      .mockResolvedValueOnce(createProfiledCharacter(7, 'custom'))
      .mockResolvedValueOnce(createProfiledCharacter(7, 'silent'))
    const reportSignal = vi.fn().mockResolvedValue({ status: 'queued' })

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail,
      getPetSettings: vi.fn(async () => ({ visible: true })),
      isStreamReady: vi.fn(async () => true),
      reportSignal
    })

    scheduler.start()
    await scheduler.setCharacter(7)

    // In silent mode, advancing timers emits zero proactive signals and zero detail refetches
    await vi.advanceTimersByTimeAsync(300_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(1)
    expect(reportSignal).not.toHaveBeenCalled()

    // Config change switches to active custom mode (1 min interval)
    scheduler.handleCharacterConfigChanged(7)
    await Promise.resolve()
    await Promise.resolve()
    expect(getCharacterDetail).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportSignal).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportSignal).toHaveBeenCalledTimes(2)

    // At 180s elapsed, sendProactiveAttempt refetches character detail -> sees silent mode -> skips & stops scheduling
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(3)
    expect(reportSignal).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(300_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(3)
    expect(reportSignal).toHaveBeenCalledTimes(2)
    scheduler.stop()
  })

  it('does not poll during power pause after failed load and recovers when resumed unless terminally stopped', async () => {
    const hooks: { rejectPendingLoad: ((error: Error) => void) | null } = {
      rejectPendingLoad: null
    }
    const getCharacterDetail = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<CharacterItem>((_resolve, reject) => {
            hooks.rejectPendingLoad = reject
          })
      )
      .mockResolvedValueOnce(createProfiledCharacter(9, 'custom'))
    const reportSignal = vi.fn().mockResolvedValue({ status: 'queued' })
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail,
      getPetSettings: vi.fn(async () => ({ visible: true })),
      isStreamReady: vi.fn(async () => true),
      reportSignal
    })

    scheduler.start()
    const loadPromise = scheduler.setCharacter(9)
    scheduler.setSystemPowerPaused(true)
    hooks.rejectPendingLoad?.(new Error('offline'))
    await loadPromise

    // Must not schedule background character refresh polling while system power is paused
    await vi.advanceTimersByTimeAsync(180_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(1)

    // Resuming from power pause with activeCharacter === null schedules recovery refresh
    scheduler.setSystemPowerPaused(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportSignal).toHaveBeenCalledTimes(1)
    scheduler.stop()
    consoleErrorSpy.mockRestore()
  })
})
