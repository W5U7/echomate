import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiAuthenticationExpiredError, ApiServerError } from '@renderer/types/common'
import type { CharacterItem } from '@renderer/types/characterServiceType'

import { createLive2DProactiveScheduler } from './proactiveScheduler'
import { createScreenObservationWorkflow } from './screenObservationWorkflow'

function makeCharacter(overrides: Partial<CharacterItem> = {}): CharacterItem {
  return {
    id: 7,
    user_id: 1,
    name: 'Mina',
    short_description: null,
    avatar_url: null,
    created_at: '2026-12-16T00:00:00Z',
    updated_at: '2026-12-16T00:00:00Z',
    profile: {
      id: 1,
      character_id: 7,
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
            mode: 'custom',
            interval_minutes: 1,
            probability: 100
          },
          proactive_screen_observation: {
            enabled: false
          }
        }
      }
    },
    ...overrides
  }
}

describe('screenObservationWorkflow cleanup closure', () => {
  it('cancels the uploaded observation when trigger rejects', async () => {
    const cancel = vi.fn(async () => ({
      observation_id: 'obs-1',
      character_id: 7,
      status: 'superseded' as const
    }))

    const workflow = createScreenObservationWorkflow({
      preflight: vi.fn(async () => ({
        status: 'ready' as const,
        candidate_id: 'cand-1',
        decision_ticket: 'ticket-1',
        skip_reason: null,
        retry_after_seconds: null,
        next_check_after_seconds: null
      })),
      captureAllowedWindow: vi.fn(async () => ({
        kind: 'captured' as const,
        captureSessionId: 'sess-1',
        dataUrl: 'data:image/png;base64,AAAA',
        width: 100,
        height: 100,
        sourceName: 'Editor',
        capturedAt: '2026-12-16T00:00:00Z'
      })),
      buildUpload: vi.fn(() => ({
        file: new File(['x'], 'shot.png', { type: 'image/png' }),
        metadata: {
          source_name: 'Editor',
          captured_at: '2026-12-16T00:00:00Z',
          width: 100,
          height: 100,
          capture_session_id: 'sess-1'
        }
      })),
      upload: vi.fn(async () => ({
        observation_id: 'obs-1',
        conversation_id: 1,
        character_id: 7,
        source_name: 'Editor',
        captured_at: '2026-12-16T00:00:00Z',
        width: 100,
        height: 100,
        size: 1,
        content_type: 'image/png',
        file_url: null,
        status: 'uploaded' as const
      })),
      analyze: vi.fn(async () => ({
        observation_id: 'obs-1',
        character_id: 7,
        conversation_id: 1,
        model: 'qwen3-vl-flash',
        status: 'analyzed' as const,
        should_comment: true,
        change_level: 'major' as const,
        summary: 'coding',
        activity: 'coding',
        confidence: 0.9,
        suggested_topic: 'code',
        hash_similarity: 0.2,
        changed_pixel_ratio: 0.5,
        similar_streak: 0,
        change_summary: 'changed'
      })),
      trigger: vi.fn(async () => {
        throw new Error('500 trigger failed')
      }),
      cancel,
      notifyCapture: vi.fn()
    })

    await expect(
      workflow.preflightAndTrigger({ characterId: 7, candidateId: 'cand-1' })
    ).rejects.toThrow('500 trigger failed')

    expect(cancel).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledWith(7, 'obs-1')
  })
})

describe('proactiveScheduler terminal error stop and silent-mode recheck', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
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

  it('stops permanently on 401 session expiry without polling', async () => {
    const getCharacterDetail = vi
      .fn()
      .mockResolvedValueOnce(makeCharacter())
      .mockRejectedValueOnce(
        new ApiAuthenticationExpiredError('expired', {
          code: 'TOKEN_EXPIRED',
          details: null,
          traceId: null,
          status: 401
        })
      )
    const reportSignal = vi.fn()

    const scheduler = createLive2DProactiveScheduler({
      getCharacterDetail,
      getPetSettings: vi.fn(async () => ({ visible: true })),
      isStreamReady: vi.fn(async () => true),
      reportSignal
    })

    scheduler.start()
    await scheduler.setCharacter(7)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(2)
    expect(reportSignal).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(180_000)
    expect(getCharacterDetail).toHaveBeenCalledTimes(2)
    scheduler.stop()
  })
})
