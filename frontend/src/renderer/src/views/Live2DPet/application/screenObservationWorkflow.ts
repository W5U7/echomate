import { triggerLive2DProactiveMessageByCharacter } from '@renderer/services/live2dProactiveService'
import {
  ANCHOR_FRAME_BUDGET_BYTES,
  CURRENT_FRAME_BUDGET_BYTES,
  encodeCapturedRawFrame
} from '@renderer/services/screenFrameEncoder'
import { observeScreenProactiveByCharacter } from '@renderer/services/screenObservationService'
import type { Live2DProactiveAttemptResult } from '@renderer/types/live2dProactiveContract'
import type { Live2DProactiveObserveAcceptedResponse } from '@renderer/types/screenObservationContract'

interface ScreenObservationWorkflowDependencies {
  captureAndDiff: typeof window.api.screenObservation.captureAndDiff
  commitCapturedAnchor?: (captureSessionId: string) => Promise<void> | void
  encodeFrame: typeof encodeCapturedRawFrame
  observe: typeof observeScreenProactiveByCharacter
  trigger: typeof triggerLive2DProactiveMessageByCharacter
}

export interface ScreenObservationWorkflowRequest {
  characterId: number
  candidateId: string
  isCurrent?: () => boolean
}

const defaultDependencies: ScreenObservationWorkflowDependencies = {
  captureAndDiff: () => window.api.screenObservation.captureAndDiff(),
  commitCapturedAnchor: (captureSessionId: string) =>
    window.api?.screenObservation?.commitCapturedAnchor?.(captureSessionId),
  encodeFrame: encodeCapturedRawFrame,
  observe: observeScreenProactiveByCharacter,
  trigger: triggerLive2DProactiveMessageByCharacter
}

export class Live2DProactiveWorkflowCancelledError extends Error {
  constructor() {
    super('LIVE2D_PROACTIVE_WORKFLOW_CANCELLED')
    this.name = 'Live2DProactiveWorkflowCancelledError'
  }
}

export interface ScreenObservationWorkflow {
  observeAndTrigger: (
    request: ScreenObservationWorkflowRequest
  ) => Promise<Live2DProactiveAttemptResult>
}

export function createScreenObservationWorkflow(
  dependencyOverrides: Partial<ScreenObservationWorkflowDependencies> = {}
): ScreenObservationWorkflow {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides }

  async function observeAndTrigger(
    request: ScreenObservationWorkflowRequest
  ): Promise<Live2DProactiveAttemptResult> {
    const isCurrent = request.isCurrent ?? (() => true)
    assertCurrent(isCurrent)

    const capture = await dependencies.captureAndDiff()
    assertCurrent(isCurrent)

    if (capture.kind === 'skipped') {
      if (capture.fallbackToTextNudge) {
        return dependencies.trigger(request.characterId, {
          candidate_id: request.candidateId,
          trigger_type: 'schedule',
          source: 'system_nudge',
          observation_id: null
        })
      }
      return {
        status: 'skipped',
        skip_reason: capture.reason
      }
    }

    const encodedCurrent = await dependencies.encodeFrame(capture.currentFrame, {
      maxBytes: CURRENT_FRAME_BUDGET_BYTES,
      filePrefix: 'screen-current'
    })
    let anchorFile: File | null = null
    if (capture.anchorFrame) {
      try {
        const encodedAnchor = await dependencies.encodeFrame(capture.anchorFrame, {
          maxBytes: ANCHOR_FRAME_BUDGET_BYTES,
          filePrefix: 'screen-anchor'
        })
        anchorFile = encodedAnchor.file
      } catch {
        // 锚点编码超限或异常时优雅回退至单图直出，不阻塞本次观察
        anchorFile = null
      }
    }
    assertCurrent(isCurrent)

    const accepted = await dependencies.observe(request.characterId, {
      currentImage: encodedCurrent.file,
      anchorImage: anchorFile,
      candidateId: request.candidateId,
      captureSessionId: capture.captureSessionId,
      sourceName: capture.sourceName,
      appName: capture.appName,
      capturedAt: capture.currentFrame.capturedAt,
      width: encodedCurrent.width,
      height: encodedCurrent.height,
      localDiff: capture.diffMetrics
    })
    assertCurrent(isCurrent)
    if (accepted.status === 'accepted') {
      try {
        await dependencies.commitCapturedAnchor?.(capture.captureSessionId)
      } catch (error) {
        console.warn('[Screen observation] failed to commit accepted anchor', error)
      }
    }
    return mapObserveAcceptedToAttemptResult(accepted)
  }

  return { observeAndTrigger }
}

function mapObserveAcceptedToAttemptResult(
  accepted: Live2DProactiveObserveAcceptedResponse
): Live2DProactiveAttemptResult {
  if (accepted.status === 'accepted') {
    return {
      status: 'queued',
      task_id: accepted.observation_id ?? null,
      next_check_after_seconds: accepted.next_check_after_seconds ?? null
    }
  }
  return {
    status: 'skipped',
    skip_reason: accepted.skip_reason ?? accepted.status,
    retry_after_seconds: accepted.retry_after_seconds ?? null,
    next_check_after_seconds: accepted.next_check_after_seconds ?? null
  }
}

function assertCurrent(isCurrent: () => boolean): void {
  if (!isCurrent()) throw new Live2DProactiveWorkflowCancelledError()
}
