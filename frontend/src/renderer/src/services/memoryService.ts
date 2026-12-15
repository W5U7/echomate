import { apiRequest } from '@renderer/services/util/api'
import type {
  MemoryRecordStatus,
  MemorySnapshot,
  MemoryStatusUpdateResponse,
  MemoryType,
  RelationshipEventDeleteResponse,
  RelationshipEventEditRequest,
  RelationshipEventResponse
} from '@renderer/types/memoryServiceType'

export async function getMemorySnapshot(
  characterId: number,
  limit: number = 100
): Promise<MemorySnapshot> {
  return apiRequest<MemorySnapshot>(`/memory/characters/${characterId}?limit=${limit}`)
}

export async function updateMemoryStatus(
  memoryType: MemoryType,
  memoryId: number,
  status: MemoryRecordStatus
): Promise<MemoryStatusUpdateResponse> {
  return apiRequest<MemoryStatusUpdateResponse>(`/memory/${memoryType}/${memoryId}/status`, {
    method: 'POST',
    body: { status }
  })
}

export async function updateRelationshipEvent(
  eventId: number,
  updates: RelationshipEventEditRequest
): Promise<RelationshipEventResponse> {
  return apiRequest<RelationshipEventResponse>(`/memory/relationship_events/${eventId}`, {
    method: 'PATCH',
    body: updates
  })
}

export async function deleteRelationshipEvent(
  eventId: number
): Promise<RelationshipEventDeleteResponse> {
  return apiRequest<RelationshipEventDeleteResponse>(`/memory/relationship_events/${eventId}`, {
    method: 'DELETE'
  })
}
