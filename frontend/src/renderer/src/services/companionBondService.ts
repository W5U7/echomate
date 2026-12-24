import { apiRequest } from '@renderer/services/util/api'
import type {
  Live2DCompanionActivityResponse,
  Live2DCompanionBondResponse,
  Live2DCompanionBondSyncRequest
} from '@renderer/types/screenObservationContract'

export async function getLive2DCompanionBondByCharacter(
  characterId: number
): Promise<Live2DCompanionBondResponse> {
  return apiRequest<Live2DCompanionBondResponse>(
    `/aichat/conversations/by-character/${characterId}/live2d/companion-bond`,
    {
      method: 'GET'
    }
  )
}

export async function syncLive2DCompanionBondByCharacter(
  characterId: number,
  payload: Live2DCompanionBondSyncRequest
): Promise<Live2DCompanionBondResponse> {
  return apiRequest<Live2DCompanionBondResponse>(
    `/aichat/conversations/by-character/${characterId}/live2d/companion-bond`,
    {
      method: 'POST',
      body: payload
    }
  )
}

export async function getLive2DCompanionActivityByCharacter(
  characterId: number
): Promise<Live2DCompanionActivityResponse> {
  return apiRequest<Live2DCompanionActivityResponse>(
    `/aichat/conversations/by-character/${characterId}/live2d/companion-activity`,
    {
      method: 'GET'
    }
  )
}
