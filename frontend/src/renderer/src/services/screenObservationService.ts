import { apiRequest } from '@renderer/services/util/api'
import type {
  Live2DProactiveFeedbackRequest,
  Live2DProactiveFeedbackResponse,
  Live2DProactiveObserveAcceptedResponse,
  ScreenObservationObservePayload,
  ScreenObservationPrivacyCleanupResponse
} from '@renderer/types/screenObservationContract'

export const PROACTIVE_OBSERVE_TIMEOUT_MS = 60_000

export async function observeScreenProactiveByCharacter(
  characterId: number,
  payload: ScreenObservationObservePayload
): Promise<Live2DProactiveObserveAcceptedResponse> {
  const formData = new FormData()
  formData.append('current_image', payload.currentImage)
  if (payload.anchorImage) {
    formData.append('anchor_image', payload.anchorImage)
  }
  formData.append('candidate_id', payload.candidateId)
  if (payload.captureSessionId) {
    formData.append('capture_session_id', payload.captureSessionId)
  }
  formData.append('source_name', payload.sourceName)
  if (payload.appName) {
    formData.append('app_name', payload.appName)
  }
  formData.append('captured_at', payload.capturedAt)
  formData.append('width', String(payload.width))
  formData.append('height', String(payload.height))
  if (payload.anchorObservationId) {
    formData.append('anchor_observation_id', payload.anchorObservationId)
  }
  if (payload.localDiff) {
    formData.append('local_diff_json', JSON.stringify(payload.localDiff))
  }
  if (payload.lastChatActivityAt) {
    formData.append('last_chat_activity_at', payload.lastChatActivityAt)
  }

  return apiRequest<Live2DProactiveObserveAcceptedResponse>(
    `/aichat/conversations/by-character/${characterId}/live2d/proactive-observe`,
    {
      method: 'POST',
      body: formData,
      timeout: PROACTIVE_OBSERVE_TIMEOUT_MS
    }
  )
}

export async function reportLive2DProactiveFeedbackByCharacter(
  characterId: number,
  payload: Live2DProactiveFeedbackRequest
): Promise<Live2DProactiveFeedbackResponse> {
  return apiRequest<Live2DProactiveFeedbackResponse>(
    `/aichat/conversations/by-character/${characterId}/live2d/proactive-feedback`,
    {
      method: 'POST',
      body: payload
    }
  )
}

export async function deleteScreenObservationImagesByCharacter(
  characterId: number
): Promise<ScreenObservationPrivacyCleanupResponse> {
  return apiRequest<ScreenObservationPrivacyCleanupResponse>(
    `/aichat/conversations/by-character/${characterId}/screen-observations/images`,
    { method: 'DELETE' }
  )
}
