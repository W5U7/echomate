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
  factType?: string
  normalizedValue?: string | null
  noteType?: string
  title?: string | null
  eventDate?: string | null
  conversationId?: number | null
  impactScope?: string | null
  topicTags?: string[] | null
  confirmed?: boolean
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

const USER_FACT_TYPE_LABELS: Record<string, string> = {
  fact: '基础事实',
  general: '一般信息',
  like: '喜好',
  dislike: '厌恶',
  preference: '个人偏好',
  identity: '身份信息',
  name: '姓名',
  nickname: '昵称',
  birthday: '生日',
  occupation: '职业',
  location: '常驻地',
  address: '住址',
  routine: '日常习惯',
  goal: '长期目标',
  interest: '兴趣爱好',
  relationship: '人际关系',
  boundary: '相处边界'
}

const EXPLICIT_NOTE_TYPE_LABELS: Record<string, string> = {
  memo: '备忘',
  note: '备注',
  rule: '约定规则',
  preference: '表达偏好',
  reminder: '特别提醒',
  boundary: '相处边界'
}

const RELATIONSHIP_EVENT_TYPE_LABELS: Record<string, string> = {
  screen_observation: '每日纪要',
  important_share: '重要分享',
  emotional_state: '情绪状态',
  boundary_set: '边界',
  preference_revealed: '偏好'
}

export function extractOpenThreadTexts(openThreads: unknown): string[] {
  if (!openThreads) return []
  if (typeof openThreads === 'string') {
    const trimmed = openThreads.trim()
    return trimmed ? [trimmed] : []
  }
  if (!Array.isArray(openThreads)) return []
  const items: string[] = []
  for (const entry of openThreads) {
    if (typeof entry === 'string') {
      const trimmed = entry.trim()
      if (trimmed) items.push(trimmed)
      continue
    }
    if (entry && typeof entry === 'object') {
      const candidate =
        (entry as Record<string, unknown>).summary ??
        (entry as Record<string, unknown>).topic ??
        (entry as Record<string, unknown>).title ??
        (entry as Record<string, unknown>).content ??
        (entry as Record<string, unknown>).text
      if (typeof candidate === 'string' && candidate.trim()) {
        items.push(candidate.trim())
      }
    }
  }
  return items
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
  if (!eventType) return '共同经历'
  return RELATIONSHIP_EVENT_TYPE_LABELS[eventType] || eventType
}

function userFactTypeLabel(factType: string | null | undefined): string {
  if (!factType) return '基础事实'
  return USER_FACT_TYPE_LABELS[factType] || factType
}

function explicitNoteTypeLabel(noteType: string | null | undefined): string {
  if (!noteType) return '备注'
  return EXPLICIT_NOTE_TYPE_LABELS[noteType] || noteType
}

function flattenUserFacts(records: UserProfileFactMemoryRecord[]): MemoryReviewRecord[] {
  return records.map((record) => ({
    ...toBaseReviewRecord('user_profile_fact', record),
    detail: userFactTypeLabel(record.fact_type),
    factType: record.fact_type,
    normalizedValue: record.normalized_value ?? null,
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
    confirmed: record.confirmed,
    confidence: record.confidence,
    salience: record.salience
  }))
}

function flattenExplicitNotes(records: ExplicitNoteMemoryRecord[]): MemoryReviewRecord[] {
  return records.map((record) => ({
    ...toBaseReviewRecord('explicit_note', record),
    detail: explicitNoteTypeLabel(record.note_type),
    noteType: record.note_type,
    conversationId: record.conversation_id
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
