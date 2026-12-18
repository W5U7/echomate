import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PROACTIVE_OBSERVE_TIMEOUT_MS } from '@renderer/services/screenObservationService'
import type { CharacterItem } from '@renderer/types/characterServiceType'
import { ApiAuthenticationExpiredError, ApiServerError } from '@renderer/types/common'
import { createLive2DProactiveScheduler } from '@renderer/views/Live2DPet/application/proactiveScheduler'
import {
  createScreenObservationWorkflow,
  Live2DProactiveWorkflowCancelledError
} from '@renderer/views/Live2DPet/application/screenObservationWorkflow'

const sampleFrame = {
  pixelFormat: 'png' as const,
  bytes: new Uint8Array([137, 80, 78, 71]),
  width: 640,
  height: 360,
  capturedAt: '2026-12-16T12:00:00.000Z'
}

const sampleDiff = {
  dhashFingerprint: '0'.repeat(64),
  hashSimilarity: 0.5,
  changedPixelRatio: 0.42,
  maxBlockChangedRatio: 0.65,
  localChangeLevel: 'candidate_major' as const,
  localSuppressedCount: 3,
  contextSwitched: false,
  dwellMs: 9000
}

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

describe('screenObservationWorkflow (VLM-First single-step)', () => {
  it('enforces observe request timeout >= 60_000ms', () => {
    expect(PROACTIVE_OBSERVE_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000)
  })

  it('skips cleanly without calling backend when captureAndDiff skips without fallback', async () => {
    const observe = vi.fn()
    const trigger = vi.fn()
    const workflow = createScreenObservationWorkflow({
      captureAndDiff: vi.fn().mockResolvedValue({
        kind: 'skipped',
        reason: 'unchanged_frame',
        fallbackToTextNudge: false
      }),
      observe,
      trigger
    })

    const result = await workflow.observeAndTrigger({
      characterId: 7,
      candidateId: 'cand-skip'
    })

    expect(result).toEqual({ status: 'skipped', skip_reason: 'unchanged_frame' })
    expect(observe).not.toHaveBeenCalled()
    expect(trigger).not.toHaveBeenCalled()
  })

  it('falls back to text system_nudge when captureAndDiff requests fallbackToTextNudge', async () => {
    const trigger = vi.fn().mockResolvedValue({ status: 'queued', task_id: 'task-1' })
    const observe = vi.fn()
    const workflow = createScreenObservationWorkflow({
      captureAndDiff: vi.fn().mockResolvedValue({
        kind: 'skipped',
        reason: 'pinned_window_not_selected',
        fallbackToTextNudge: true
      }),
      observe,
      trigger
    })

    const result = await workflow.observeAndTrigger({
      characterId: 7,
      candidateId: 'cand-fallback'
    })

    expect(result).toEqual({ status: 'queued', task_id: 'task-1' })
    expect(trigger).toHaveBeenCalledWith(7, {
      candidate_id: 'cand-fallback',
      trigger_type: 'schedule',
      source: 'system_nudge',
      observation_id: null
    })
    expect(observe).not.toHaveBeenCalled()
  })

  it('encodes current and anchor frames and sends a single proactive-observe request', async () => {
    const currentFile = new File([new Uint8Array([1, 2, 3])], 'current.webp', {
      type: 'image/webp'
    })
    const anchorFile = new File([new Uint8Array([4, 5])], 'anchor.webp', {
      type: 'image/webp'
    })
    const encodeFrame = vi
      .fn()
      .mockResolvedValueOnce({
        blob: currentFile,
        file: currentFile,
        mimeType: 'image/webp',
        byteLength: 3,
        width: 640,
        height: 360
      })
      .mockResolvedValueOnce({
        blob: anchorFile,
        file: anchorFile,
        mimeType: 'image/webp',
        byteLength: 2,
        width: 640,
        height: 360
      })
    const observe = vi.fn().mockResolvedValue({
      status: 'accepted',
      candidate_id: 'cand-dual',
      observation_id: 'obs-123',
      trace_id: 'trace-123',
      next_check_after_seconds: 600
    })

    const commitCapturedAnchor = vi.fn()
    const workflow = createScreenObservationWorkflow({
      captureAndDiff: vi.fn().mockResolvedValue({
        kind: 'ready',
        captureSessionId: 'session-1',
        sourceName: 'VS Code - main.ts',
        appName: 'Code.exe',
        currentFrame: sampleFrame,
        anchorFrame: sampleFrame,
        diffMetrics: sampleDiff
      }),
      commitCapturedAnchor,
      encodeFrame,
      observe
    })

    const result = await workflow.observeAndTrigger({
      characterId: 7,
      candidateId: 'cand-dual'
    })

    expect(result).toEqual({
      status: 'queued',
      task_id: 'obs-123',
      next_check_after_seconds: 600
    })
    expect(commitCapturedAnchor).toHaveBeenCalledWith('session-1')
    expect(observe).toHaveBeenCalledTimes(1)
    expect(observe.mock.calls[0][1]).toMatchObject({
      currentImage: currentFile,
      anchorImage: anchorFile,
      candidateId: 'cand-dual',
      captureSessionId: 'session-1',
      appName: 'Code.exe'
    })
  })

  it('does not commit staged anchor when backend skips observation on cooldown', async () => {
    const currentFile = new File([new Uint8Array([1, 2, 3])], 'current.webp', {
      type: 'image/webp'
    })
    const commitCapturedAnchor = vi.fn()
    const workflow = createScreenObservationWorkflow({
      captureAndDiff: vi.fn().mockResolvedValue({
        kind: 'ready',
        captureSessionId: 'session-2',
        sourceName: 'VS Code',
        appName: 'Code.exe',
        currentFrame: sampleFrame,
        anchorFrame: null,
        diffMetrics: sampleDiff
      }),
      commitCapturedAnchor,
      encodeFrame: vi.fn().mockResolvedValue({
        blob: currentFile,
        file: currentFile,
        mimeType: 'image/webp',
        byteLength: 3,
        width: 640,
        height: 360
      }),
      observe: vi.fn().mockResolvedValue({
        status: 'skipped_cooldown',
        candidate_id: 'cand-quiet',
        skip_reason: 'quiet_hours',
        retry_after_seconds: 3600,
        next_check_after_seconds: 3600
      })
    })

    const result = await workflow.observeAndTrigger({
      characterId: 7,
      candidateId: 'cand-quiet'
    })

    expect(result).toEqual({
      status: 'skipped',
      skip_reason: 'quiet_hours',
      retry_after_seconds: 3600,
      next_check_after_seconds: 3600
    })
    expect(commitCapturedAnchor).not.toHaveBeenCalled()
  })

  it('aborts cleanly if workflow generation becomes stale before observe', async () => {
    let active = true
    const observe = vi.fn()
    const workflow = createScreenObservationWorkflow({
      captureAndDiff: vi.fn().mockImplementation(async () => {
        active = false
        return {
          kind: 'ready',
          captureSessionId: 'session-1',
          sourceName: 'VS Code',
          appName: 'Code.exe',
          currentFrame: sampleFrame,
          anchorFrame: null,
          diffMetrics: sampleDiff
        }
      }),
      observe
    })

    await expect(
      workflow.observeAndTrigger({
        characterId: 7,
        candidateId: 'cand-stale',
        isCurrent: () => active
      })
    ).rejects.toBeInstanceOf(Live2DProactiveWorkflowCancelledError)
    expect(observe).not.toHaveBeenCalled()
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

  it('stops permanently on 401 session expiry without polling or redundant character refetch', async () => {
    const getCharacterDetail = vi.fn().mockResolvedValueOnce(makeCharacter())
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
})
