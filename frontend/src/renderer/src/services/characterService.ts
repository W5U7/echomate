import { apiRequest } from '@renderer/services/util/api'
import type {
  CharacterChatListItem,
  CharacterCreatePayload,
  CharacterDeleteResponse,
  CharacterResponse,
  CharacterUpdatePayload
} from '@renderer/types/characterServiceType'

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
