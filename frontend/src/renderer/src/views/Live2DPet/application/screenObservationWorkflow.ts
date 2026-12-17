import { preflightLive2DProactiveByCharacter } from '@renderer/services/live2dProactivePreflightService'
import { triggerLive2DProactiveMessageByCharacter } from '@renderer/services/live2dProactiveService'
import {
  analyzeScreenObservationByCharacter,
  cancelScreenObservationByCharacter,
  uploadScreenObservationByCharacter
} from '@renderer/services/screenObservationService'
import { buildScreenObservationUploadFile } from '@renderer/services/screenCaptureFile'
import type { Live2DProactiveAttemptResult } from '@renderer/types/live2dProactiveContract'
import type { Live2DProactivePreflightResponse } from '@renderer/types/live2dProactivePreflightContract'

interface ScreenObservationWorkflowDependencies {
  preflight: typeof preflightLive2DProactiveByCharacter
  captureAllowedWindow: typeof window.api.screenObservation.captureAllowedWindow
  buildUpload: typeof buildScreenObservationUploadFile
  upload: typeof uploadScreenObservationByCharacter
  analyze: typeof analyzeScreenObservationByCharacter
  cancel: typeof cancelScreenObservationByCharacter
  trigger: typeof triggerLive2DProactiveMessageByCharacter
  notifyCapture: () => void
}

export interface ScreenObservationWorkflowRequest {
  characterId: number
  candidateId: string
  isCurrent?: () => boolean
}

const defaultDependencies: ScreenObservationWorkflowDependencies = {
  preflight: preflightLive2DProactiveByCharacter,
  captureAllowedWindow: () => window.api.screenObservation.captureAllowedWindow(),
  buildUpload: buildScreenObservationUploadFile,
  upload: uploadScreenObservationByCharacter,
  analyze: analyzeScreenObservationByCharacter,
  cancel: cancelScreenObservationByCharacter,
  trigger: triggerLive2DProactiveMessageByCharacter,
  notifyCapture: () => undefined
}

export class Live2DProactiveWorkflowCancelledError extends Error {
  constructor() {
    super('LIVE2D_PROACTIVE_WORKFLOW_CANCELLED')
    this.name = 'Live2DProactiveWorkflowCancelledError'
  }
}

export interface ScreenObservationWorkflow {
  preflightAndTrigger: (
    request: ScreenObservationWorkflowRequest
  ) => Promise<Live2DProactiveAttemptResult>
}

export function createScreenObservationWorkflow(
  dependencyOverrides: Partial<ScreenObservationWorkflowDependencies> = {}
): ScreenObservationWorkflow {
  const dependencies = { ...defaultDependencies, ...dependencyOverrides }

  async function preflightAndTrigger(
    request: ScreenObservationWorkflowRequest
  ): Promise<Live2DProactiveAttemptResult> {
    const isCurrent = request.isCurrent ?? (() => true)
    assertCurrent(isCurrent)
    const preflight = await dependencies.preflight(request.characterId, {
      candidate_id: request.candidateId
    })
    assertCurrent(isCurrent)
    if (preflight.status === 'skipped') return skippedResult(preflight)
    return captureAndTrigger(request.characterId, preflight, isCurrent)
  }

  async function captureAndTrigger(
    characterId: number,
    preflight: Live2DProactivePreflightResponse,
    isCurrent: () => boolean
  ): Promise<Live2DProactiveAttemptResult> {
    let observationId: string | null = null
    try {
      const capture = await dependencies.captureAllowedWindow()
      assertCurrent(isCurrent)
      if (capture.kind === 'skipped') {
        return await dependencies.trigger(characterId, {
          candidate_id: preflight.candidate_id,
          trigger_type: 'schedule',
          source: 'system_nudge',
          observation_id: null,
          decision_ticket: preflight.decision_ticket
        })
      }

      const upload = dependencies.buildUpload(capture)
      dependencies.notifyCapture()
      const uploaded = await dependencies.upload(characterId, upload.file, {
        ...upload.metadata,
        capture_session_id: capture.captureSessionId
      })
      observationId = uploaded.observation_id
      assertCurrent(isCurrent)
      const analysis = await dependencies.analyze(characterId, observationId)
      assertCurrent(isCurrent)
      if (analysis.should_comment !== true) {
        return {
          status: 'skipped',
          skip_reason:
            analysis.change_level === 'unchanged'
              ? 'screen_unchanged'
              : 'screen_change_not_actionable'
        }
      }

      return await dependencies.trigger(characterId, {
        candidate_id: preflight.candidate_id,
        trigger_type: 'screen',
        source: 'proactive_screen_observation',
        observation_id: observationId,
        decision_ticket: preflight.decision_ticket
      })
    } catch (error) {
      await cancelUnfinishedObservation(characterId, observationId)
      throw error
    }
  }

  async function cancelUnfinishedObservation(
    characterId: number,
    observationId: string | null
  ): Promise<void> {
    if (!observationId) return
    try {
      await dependencies.cancel(characterId, observationId)
    } catch (error) {
      console.error('failed to cancel unfinished screen observation', error)
    }
  }

  return { preflightAndTrigger }
}

function skippedResult(preflight: Live2DProactivePreflightResponse): Live2DProactiveAttemptResult {
  return {
    status: 'skipped',
    skip_reason: preflight.skip_reason,
    retry_after_seconds: preflight.retry_after_seconds,
    next_check_after_seconds: preflight.next_check_after_seconds
  }
}

function assertCurrent(isCurrent: () => boolean): void {
  if (!isCurrent()) throw new Live2DProactiveWorkflowCancelledError()
}
