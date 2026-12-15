import type {
  ExplicitNoteMemoryRecord,
  MemoryRecord,
  MemoryRecordStatus,
  MemorySnapshot,
  MemoryType,
  RelationshipEventMemoryRecord,
  UserProfileFactMemoryRecord
} from '@renderer/types/memoryServiceType'

export interface MemoryReviewRecord {
  key: string
  memory_type: MemoryType
  id: number
  status: MemoryRecordStatus
  content: string
  detail: string
  title?: string | null
  eventDate?: string | null
  conversationId?: number | null
  impactScope?: string | null
  topicTags?: string[] | null
  confidence?: number
  salience?: number
  created_at?: string | null
  updated_at?: string | null
}

export const MEMORY_STATUS_TABS: Array<{ value: MemoryRecordStatus; label: string }> = [
  { value: 'candidate', label: '候选' },
  { value: 'active', label: '生效' },
  { value: 'archived', label: '归档' },
  { value: 'contradicted', label: '冲突' }
]

export const MEMORY_TYPE_LABELS: Record<MemoryType, string> = {
  user_profile_fact: '用户事实',
  relationship_event: '关系事件',
  explicit_note: '显式备注'
}

const RELATIONSHIP_EVENT_TYPE_LABELS: Record<string, string> = {
  screen_observation: '每日纪要',
  important_share: '重要分享',
  emotional_state: '情绪状态',
  boundary_set: '边界',
  preference_revealed: '偏好'
}

export function selectMemoryReviewRecords(
  snapshot: MemorySnapshot | null,
  status: MemoryRecordStatus
): MemoryReviewRecord[] {
  return flattenMemorySnapshot(snapshot)
    .filter((record) => record.status === status)
    .sort((a, b) => memoryRecordTime(b) - memoryRecordTime(a))
}

export function countMemoryRecords(
  snapshot: MemorySnapshot | null,
  status: MemoryRecordStatus
): number {
  if (!snapshot) return 0
  return (
    snapshot.user_profile_facts[status].length +
    snapshot.relationship_events[status].length +
    snapshot.explicit_notes[status].length
  )
}

export function memoryStatusEmptyText(status: MemoryRecordStatus): string {
  const label = MEMORY_STATUS_TABS.find((item) => item.value === status)?.label || '当前'
  return `${label}列表为空`
}

export function flattenMemorySnapshot(value: MemorySnapshot | null): MemoryReviewRecord[] {
  if (!value) return []
  return [
    ...flattenUserFacts(value.user_profile_facts.candidate),
    ...flattenUserFacts(value.user_profile_facts.active),
    ...flattenUserFacts(value.user_profile_facts.archived),
    ...flattenUserFacts(value.user_profile_facts.contradicted),
    ...flattenRelationshipEvents(value.relationship_events.candidate),
    ...flattenRelationshipEvents(value.relationship_events.active),
    ...flattenRelationshipEvents(value.relationship_events.archived),
    ...flattenRelationshipEvents(value.relationship_events.contradicted),
    ...flattenExplicitNotes(value.explicit_notes.candidate),
    ...flattenExplicitNotes(value.explicit_notes.active),
    ...flattenExplicitNotes(value.explicit_notes.archived),
    ...flattenExplicitNotes(value.explicit_notes.contradicted)
  ]
}

function relationshipEventTypeLabel(eventType: string | null | undefined): string {
  if (!eventType) return 'event'
  return RELATIONSHIP_EVENT_TYPE_LABELS[eventType] || eventType
}

function flattenUserFacts(records: UserProfileFactMemoryRecord[]): MemoryReviewRecord[] {
  return records.map((record) => ({
    ...toBaseReviewRecord('user_profile_fact', record),
    detail: record.fact_type || 'fact',
    confidence: record.confidence,
    salience: record.salience
  }))
}

function flattenRelationshipEvents(records: RelationshipEventMemoryRecord[]): MemoryReviewRecord[] {
  return records.map((record) => ({
    ...toBaseReviewRecord('relationship_event', record),
    detail: relationshipEventTypeLabel(record.event_type),
    title: record.title,
    eventDate: record.event_date,
    conversationId: record.conversation_id,
    impactScope: record.impact_scope,
    topicTags: record.topic_tags,
    confidence: record.confidence,
    salience: record.salience
  }))
}

function flattenExplicitNotes(records: ExplicitNoteMemoryRecord[]): MemoryReviewRecord[] {
  return records.map((record) => ({
    ...toBaseReviewRecord('explicit_note', record),
    detail: record.note_type || 'note'
  }))
}

function toBaseReviewRecord(memoryType: MemoryType, record: MemoryRecord): MemoryReviewRecord {
  return {
    key: `${memoryType}:${record.id}`,
    memory_type: memoryType,
    id: record.id,
    status: record.status,
    content: record.content,
    detail: '',
    created_at: record.created_at,
    updated_at: record.updated_at
  }
}

function memoryRecordTime(record: MemoryReviewRecord): number {
  const value = record.updated_at || record.created_at
  if (!value) return 0
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? 0 : time
}
