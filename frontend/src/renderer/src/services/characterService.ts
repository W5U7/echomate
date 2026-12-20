import { apiRequest } from '@renderer/services/util/api'
import type {
  CharacterChatListItem,
  CharacterCreatePayload,
  CharacterDeleteResponse,
  CharacterItem,
  CharacterResponse,
  CharacterUpdatePayload
} from '@renderer/types/characterServiceType'
import { assertLive2DModelId, type Live2DModelId } from '@shared/live2dModelContract'

export function resolveCharacterLive2DModelId(character: CharacterItem): Live2DModelId {
  if (!character.profile) {
    throw new Error(`CHARACTER_PROFILE_REQUIRED:${character.id}`)
  }
  return assertLive2DModelId(character.profile.reply_strategy.live2d.model_id)
}

export async function getCharacterList(): Promise<CharacterResponse[]> {
  return apiRequest<CharacterResponse[]>('/characters')
}

export async function getCharacterChatList(): Promise<CharacterChatListItem[]> {
  return apiRequest<CharacterChatListItem[]>('/characters/chat-list')
}

export async function createCharacter(payload: CharacterCreatePayload): Promise<CharacterResponse> {
  return apiRequest<CharacterResponse, CharacterCreatePayload>('/characters', {
    method: 'POST',
    body: payload
  })
}

export async function getCharacterDetail(characterId: number): Promise<CharacterResponse> {
  return apiRequest<CharacterResponse>(`/characters/${characterId}`)
}

export async function updateCharacter(
  characterId: number,
  payload: CharacterUpdatePayload
): Promise<CharacterResponse> {
  return apiRequest<CharacterResponse, CharacterUpdatePayload>(`/characters/${characterId}`, {
    method: 'PATCH',
    body: payload
  })
}

export async function uploadCharacterAvatar(
  characterId: number,
  file: File
): Promise<CharacterResponse> {
  const formData = new FormData()
  formData.append('file', file)
  return apiRequest<CharacterResponse>(`/characters/${characterId}/avatar`, {
    method: 'POST',
    body: formData
  })
}

export async function deleteCharacterAvatar(characterId: number): Promise<CharacterResponse> {
  return apiRequest<CharacterResponse>(`/characters/${characterId}/avatar`, {
    method: 'DELETE'
  })
}

export async function deleteCharacter(characterId: number): Promise<CharacterDeleteResponse> {
  return apiRequest<CharacterDeleteResponse>(`/characters/${characterId}`, {
    method: 'DELETE'
  })
}
