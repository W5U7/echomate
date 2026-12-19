import { apiRequest } from '@renderer/services/util/api'
import type {
  CharacterMemoryCreateRequest,
  CharacterMemoryDeleteResponse,
  CharacterMemoryResponse,
  CharacterMemoryUpdateRequest,
  MemoryCategory,
  MemorySnapshot
} from '@renderer/types/memoryServiceType'

export async function getMemorySnapshot(
  characterId: number,
  limit: number = 100,
  category?: MemoryCategory
): Promise<MemorySnapshot> {
  const params = new URLSearchParams({ limit: String(limit) })
  if (category) {
    params.set('category', category)
  }
  return apiRequest<MemorySnapshot>(`/memory/characters/${characterId}?${params.toString()}`)
}

export async function createCharacterMemory(
  characterId: number,
  payload: CharacterMemoryCreateRequest
): Promise<CharacterMemoryResponse> {
  return apiRequest<CharacterMemoryResponse>(`/memory/characters/${characterId}`, {
    method: 'POST',
    body: payload
  })
}

export async function updateCharacterMemory(
  memoryId: number,
  updates: CharacterMemoryUpdateRequest
): Promise<CharacterMemoryResponse> {
  return apiRequest<CharacterMemoryResponse>(`/memory/${memoryId}`, {
    method: 'PATCH',
    body: updates
  })
}

export async function deleteCharacterMemory(
  memoryId: number
): Promise<CharacterMemoryDeleteResponse> {
  return apiRequest<CharacterMemoryDeleteResponse>(`/memory/${memoryId}`, {
    method: 'DELETE'
  })
}
