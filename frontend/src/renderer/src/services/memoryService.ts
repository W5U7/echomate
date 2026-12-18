import { apiRequest } from '@renderer/services/util/api'
import type {
  ExplicitNoteDeleteResponse,
  ExplicitNoteEditRequest,
  ExplicitNoteResponse,
  MemoryRecordStatus,
  MemorySnapshot,
  MemoryStatusUpdateResponse,
  MemoryType,
  RelationshipEventDeleteResponse,
  RelationshipEventEditRequest,
  RelationshipEventResponse,
  UserProfileFactDeleteResponse,
  UserProfileFactEditRequest,
  UserProfileFactResponse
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

export async function updateUserProfileFact(
  factId: number,
  updates: UserProfileFactEditRequest
): Promise<UserProfileFactResponse> {
  return apiRequest<UserProfileFactResponse>(`/memory/user_profile_facts/${factId}`, {
    method: 'PATCH',
    body: updates
  })
}

export async function deleteUserProfileFact(
  factId: number
): Promise<UserProfileFactDeleteResponse> {
  return apiRequest<UserProfileFactDeleteResponse>(`/memory/user_profile_facts/${factId}`, {
    method: 'DELETE'
  })
}

export async function updateExplicitNote(
  noteId: number,
  updates: ExplicitNoteEditRequest
): Promise<ExplicitNoteResponse> {
  return apiRequest<ExplicitNoteResponse>(`/memory/explicit_notes/${noteId}`, {
    method: 'PATCH',
    body: updates
  })
}

export async function deleteExplicitNote(noteId: number): Promise<ExplicitNoteDeleteResponse> {
  return apiRequest<ExplicitNoteDeleteResponse>(`/memory/explicit_notes/${noteId}`, {
    method: 'DELETE'
  })
}
