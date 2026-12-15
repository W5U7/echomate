import { apiRequest } from '@renderer/services/util/api'
import type {
  LorebookEntry,
  LorebookEntryDeleteResponse,
  LorebookEntryPayload,
  LorebookEntryUpdatePayload,
  LorebookPreviewResponse
} from '@renderer/types/lorebookServiceType'

export async function getLorebookEntries(
  characterId: number,
  limit: number = 100
): Promise<LorebookEntry[]> {
  return apiRequest<LorebookEntry[]>(`/characters/${characterId}/lorebook?limit=${limit}`)
}

export async function createLorebookEntry(
  characterId: number,
  payload: LorebookEntryPayload
): Promise<LorebookEntry> {
  return apiRequest<LorebookEntry>(`/characters/${characterId}/lorebook`, {
    method: 'POST',
    body: payload
  })
}

export async function updateLorebookEntry(
  entryId: number,
  payload: LorebookEntryUpdatePayload
): Promise<LorebookEntry> {
  return apiRequest<LorebookEntry>(`/lorebook/${entryId}`, {
    method: 'PATCH',
    body: payload
  })
}

export async function deleteLorebookEntry(entryId: number): Promise<LorebookEntryDeleteResponse> {
  return apiRequest<LorebookEntryDeleteResponse>(`/lorebook/${entryId}`, {
    method: 'DELETE'
  })
}

export async function previewLorebookEntries(
  characterId: number,
  text: string
): Promise<LorebookPreviewResponse> {
  return apiRequest<LorebookPreviewResponse>(`/characters/${characterId}/lorebook/preview`, {
    method: 'POST',
    body: { text }
  })
}
