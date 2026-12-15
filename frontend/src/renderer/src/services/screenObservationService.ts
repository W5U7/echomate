import { apiRequest } from '@renderer/services/util/api'
import type {
  ScreenObservationAnalysisResponse,
  ScreenObservationCancelResponse,
  ScreenObservationPrivacyCleanupResponse,
  ScreenObservationResponse,
  ScreenObservationUploadMetadata
} from '@renderer/types/screenObservationContract'

export async function uploadScreenObservationByCharacter(
  characterId: number,
  file: File,
  metadata: ScreenObservationUploadMetadata
): Promise<ScreenObservationResponse> {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('source_name', metadata.source_name)
  formData.append('captured_at', metadata.captured_at)
  formData.append('width', String(metadata.width))
  formData.append('height', String(metadata.height))
  if (metadata.capture_session_id) {
    formData.append('capture_session_id', metadata.capture_session_id)
  }

  return apiRequest<ScreenObservationResponse>(
    `/aichat/conversations/by-character/${characterId}/screen-observations`,
    {
      method: 'POST',
      body: formData
    }
  )
}

export async function analyzeScreenObservationByCharacter(
  characterId: number,
  observationId: string
): Promise<ScreenObservationAnalysisResponse> {
  return apiRequest<ScreenObservationAnalysisResponse>(
    `/aichat/conversations/by-character/${characterId}/screen-observations/${observationId}/analyze`,
    {
      method: 'POST',
      timeout: 45000
    }
  )
}

export async function cancelScreenObservationByCharacter(
  characterId: number,
  observationId: string
): Promise<ScreenObservationCancelResponse> {
  return apiRequest<ScreenObservationCancelResponse>(
    `/aichat/conversations/by-character/${characterId}/screen-observations/${observationId}/cancel`,
    { method: 'POST' }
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
