import {
  computed,
  onMounted,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref
} from 'vue'

import {
  deleteExplicitNote as deleteExplicitNoteRequest,
  deleteRelationshipEvent as deleteRelationshipEventRequest,
  deleteUserProfileFact as deleteUserProfileFactRequest,
  getMemorySnapshot,
  updateExplicitNote as updateExplicitNoteRequest,
  updateMemoryStatus,
  updateRelationshipEvent as updateRelationshipEventRequest,
  updateUserProfileFact as updateUserProfileFactRequest
} from '@renderer/services/memoryService'
import type {
  ExplicitNoteEditRequest,
  ExplicitNoteMemoryRecord,
  MemoryRecordGroups,
  MemoryRecordStatus,
  MemorySnapshot,
  MemoryType,
  RelationshipEventEditRequest,
  RelationshipEventMemoryRecord,
  UserProfileFactEditRequest,
  UserProfileFactMemoryRecord
} from '@renderer/types/memoryServiceType'
import { getErrorMessage } from '@renderer/utils'
import {
  countMemoryRecords,
  extractOpenThreadTexts,
  memoryStatusEmptyText,
  selectMemoryReviewRecords,
  type MemoryReviewRecord
} from './presentation'

export interface MemoryReviewGateway {
  getSnapshot: typeof getMemorySnapshot
  updateStatus: typeof updateMemoryStatus
  updateRelationshipEvent: typeof updateRelationshipEventRequest
  deleteRelationshipEvent: typeof deleteRelationshipEventRequest
  updateUserProfileFact?: typeof updateUserProfileFactRequest
  deleteUserProfileFact?: typeof deleteUserProfileFactRequest
  updateExplicitNote?: typeof updateExplicitNoteRequest
  deleteExplicitNote?: typeof deleteExplicitNoteRequest
}

interface MemoryReviewOptions {
  notifyError: (message: string) => void
  notifySuccess: (message: string) => void
  gateway?: MemoryReviewGateway
}

interface MemoryReview {
  changeStatus: (record: MemoryReviewRecord, status: MemoryRecordStatus) => Promise<void>
  deleteExplicitNote: (record: MemoryReviewRecord) => Promise<boolean>
  deleteRelationshipEvent: (record: MemoryReviewRecord) => Promise<boolean>
  deleteUserProfileFact: (record: MemoryReviewRecord) => Promise<boolean>
  displayedRecords: ComputedRef<MemoryReviewRecord[]>
  emptyText: ComputedRef<string>
  errorMessage: Ref<string>
  getStatusCount: (status: MemoryRecordStatus) => number
  isRunning: (record: MemoryReviewRecord, action: MutationAction) => boolean
  loading: Ref<boolean>
  loadSnapshot: () => Promise<void>
  mutationPending: ComputedRef<boolean>
  openThreads: ComputedRef<string[]>
  searchQuery: Ref<string>
  selectedStatus: Ref<MemoryRecordStatus>
  selectedType: Ref<MemoryType | 'all'>
  saveExplicitNote: (
    record: MemoryReviewRecord,
    updates: ExplicitNoteEditRequest
  ) => Promise<boolean>
  saveRelationshipEvent: (
    record: MemoryReviewRecord,
    updates: RelationshipEventEditRequest
  ) => Promise<boolean>
  saveUserProfileFact: (
    record: MemoryReviewRecord,
    updates: UserProfileFactEditRequest
  ) => Promise<boolean>
  snapshot: Ref<MemorySnapshot | null>
}

type MutationAction = 'status' | 'edit' | 'delete'

const SINGLE_VALUE_PROFILE_FACT_TYPES = new Set([
  'name',
  'nickname',
  'birthday',
  'occupation',
  'location',
  'address'
])

const ALL_STATUSES: readonly MemoryRecordStatus[] = [
  'candidate',
  'active',
  'archived',
  'contradicted'
]

const defaultGateway: MemoryReviewGateway = {
  getSnapshot: getMemorySnapshot,
  updateStatus: updateMemoryStatus,
  updateRelationshipEvent: updateRelationshipEventRequest,
  deleteRelationshipEvent: deleteRelationshipEventRequest,
  updateUserProfileFact: updateUserProfileFactRequest,
  deleteUserProfileFact: deleteUserProfileFactRequest,
  updateExplicitNote: updateExplicitNoteRequest,
  deleteExplicitNote: deleteExplicitNoteRequest
}

function upsertGroupRecord<T extends { id: number; status: MemoryRecordStatus }>(
  groups: MemoryRecordGroups<T>,
  updated: T
): MemoryRecordGroups<T> {
  const next = {
    candidate: groups.candidate.filter((item) => item.id !== updated.id),
    active: groups.active.filter((item) => item.id !== updated.id),
    archived: groups.archived.filter((item) => item.id !== updated.id),
    contradicted: groups.contradicted.filter((item) => item.id !== updated.id)
  }
  next[updated.status] = [updated, ...next[updated.status]]
  return next
}

function removeGroupRecord<T extends { id: number }>(
  groups: MemoryRecordGroups<T>,
  recordId: number
): MemoryRecordGroups<T> {
  const next = { ...groups }
  for (const status of ALL_STATUSES) {
    next[status] = groups[status].filter((item) => item.id !== recordId)
  }
  return next
}

export function useMemoryReview(
  characterId: MaybeRefOrGetter<number>,
  options: MemoryReviewOptions
): MemoryReview {
  const gateway = options.gateway ?? defaultGateway
  const selectedStatus = ref<MemoryRecordStatus>('candidate')
  const selectedType = ref<MemoryType | 'all'>('all')
  const searchQuery = ref('')
  const snapshot = ref<MemorySnapshot | null>(null)
  const loading = ref(false)
  const errorMessage = ref('')
  const mutation = ref<{ key: string; action: MutationAction } | null>(null)
  const mutationPending = computed(() => mutation.value !== null)
  let loadEpoch = 0

  const displayedRecords = computed(() => {
    const base = selectMemoryReviewRecords(snapshot.value, selectedStatus.value)
    const typeFiltered =
      selectedType.value === 'all'
        ? base
        : base.filter((record) => record.memory_type === selectedType.value)
    const keyword = searchQuery.value.trim().toLowerCase()
    if (!keyword) return typeFiltered
    return typeFiltered.filter((record) => {
      return (
        record.content.toLowerCase().includes(keyword) ||
        (record.title || '').toLowerCase().includes(keyword) ||
        record.detail.toLowerCase().includes(keyword) ||
        (record.topicTags || []).some((tag) => tag.toLowerCase().includes(keyword))
      )
    })
  })

  const openThreads = computed(() =>
    extractOpenThreadTexts(snapshot.value?.conversation_summary?.open_threads)
  )

  const emptyText = computed(() => {
    if (searchQuery.value.trim() || selectedType.value !== 'all') {
      return '当前筛选条件下没有匹配的记忆'
    }
    return memoryStatusEmptyText(selectedStatus.value)
  })

  function getStatusCount(status: MemoryRecordStatus): number {
    return countMemoryRecords(snapshot.value, status)
  }

  async function loadSnapshot(): Promise<void> {
    const currentCharacterId = toValue(characterId)
    if (!currentCharacterId || Number.isNaN(currentCharacterId)) {
      errorMessage.value = '无效的伙伴 ID'
      return
    }

    const requestEpoch = ++loadEpoch
    loading.value = true
    errorMessage.value = ''
    try {
      const next = await gateway.getSnapshot(currentCharacterId)
      if (requestEpoch !== loadEpoch) return
      snapshot.value = next
    } catch (error) {
      if (requestEpoch !== loadEpoch) return
      errorMessage.value = getErrorMessage(error, '加载记忆失败')
    } finally {
      if (requestEpoch === loadEpoch) {
        loading.value = false
      }
    }
  }

  function hasConflictingActiveSingleValueFact(fact: UserProfileFactMemoryRecord): boolean {
    if (fact.status !== 'active' || !snapshot.value) return false
    const normalizedType = fact.fact_type.trim().toLowerCase()
    if (!SINGLE_VALUE_PROFILE_FACT_TYPES.has(normalizedType)) return false
    return snapshot.value.user_profile_facts.active.some(
      (item) => item.id !== fact.id && item.fact_type.trim().toLowerCase() === normalizedType
    )
  }

  async function changeStatus(
    record: MemoryReviewRecord,
    status: MemoryRecordStatus
  ): Promise<void> {
    if (record.status === status || mutation.value) return
    mutation.value = { key: record.key, action: 'status' }
    try {
      const response = await gateway.updateStatus(record.memory_type, record.id, status)
      let shouldReloadForContradictions = false
      if (snapshot.value) {
        if (response.memory_type === 'user_profile_fact') {
          const updatedFact = response.record as UserProfileFactMemoryRecord
          shouldReloadForContradictions = hasConflictingActiveSingleValueFact(updatedFact)
          snapshot.value = {
            ...snapshot.value,
            user_profile_facts: upsertGroupRecord(snapshot.value.user_profile_facts, updatedFact)
          }
        } else if (response.memory_type === 'relationship_event') {
          snapshot.value = {
            ...snapshot.value,
            relationship_events: upsertGroupRecord(
              snapshot.value.relationship_events,
              response.record as RelationshipEventMemoryRecord
            )
          }
        } else {
          snapshot.value = {
            ...snapshot.value,
            explicit_notes: upsertGroupRecord(
              snapshot.value.explicit_notes,
              response.record as ExplicitNoteMemoryRecord
            )
          }
        }
      }
      if (shouldReloadForContradictions) {
        await loadSnapshot()
      }
      options.notifySuccess('记忆状态已更新')
    } catch (error) {
      options.notifyError(getErrorMessage(error, '更新记忆状态失败'))
    } finally {
      mutation.value = null
    }
  }

  async function saveUserProfileFact(
    record: MemoryReviewRecord,
    updates: UserProfileFactEditRequest
  ): Promise<boolean> {
    if (mutation.value) return false
    mutation.value = { key: record.key, action: 'edit' }
    try {
      const updater = gateway.updateUserProfileFact ?? updateUserProfileFactRequest
      const response = await updater(record.id, updates)
      let shouldReloadForContradictions = false
      if (snapshot.value) {
        shouldReloadForContradictions = hasConflictingActiveSingleValueFact(response.fact)
        snapshot.value = {
          ...snapshot.value,
          user_profile_facts: upsertGroupRecord(snapshot.value.user_profile_facts, response.fact)
        }
      }
      if (shouldReloadForContradictions) {
        await loadSnapshot()
      }
      options.notifySuccess('用户事实已更新')
      return true
    } catch (error) {
      options.notifyError(getErrorMessage(error, '更新用户事实失败'))
      return false
    } finally {
      mutation.value = null
    }
  }

  async function deleteUserProfileFact(record: MemoryReviewRecord): Promise<boolean> {
    if (mutation.value) return false
    mutation.value = { key: record.key, action: 'delete' }
    try {
      const deleter = gateway.deleteUserProfileFact ?? deleteUserProfileFactRequest
      await deleter(record.id)
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          user_profile_facts: removeGroupRecord(snapshot.value.user_profile_facts, record.id)
        }
      }
      options.notifySuccess('用户事实已删除')
      return true
    } catch (error) {
      options.notifyError(getErrorMessage(error, '删除用户事实失败'))
      return false
    } finally {
      mutation.value = null
    }
  }

  async function saveExplicitNote(
    record: MemoryReviewRecord,
    updates: ExplicitNoteEditRequest
  ): Promise<boolean> {
    if (mutation.value) return false
    mutation.value = { key: record.key, action: 'edit' }
    try {
      const updater = gateway.updateExplicitNote ?? updateExplicitNoteRequest
      const response = await updater(record.id, updates)
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          explicit_notes: upsertGroupRecord(snapshot.value.explicit_notes, response.note)
        }
      }
      options.notifySuccess('显式备注已更新')
      return true
    } catch (error) {
      options.notifyError(getErrorMessage(error, '更新显式备注失败'))
      return false
    } finally {
      mutation.value = null
    }
  }

  async function deleteExplicitNote(record: MemoryReviewRecord): Promise<boolean> {
    if (mutation.value) return false
    mutation.value = { key: record.key, action: 'delete' }
    try {
      const deleter = gateway.deleteExplicitNote ?? deleteExplicitNoteRequest
      await deleter(record.id)
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          explicit_notes: removeGroupRecord(snapshot.value.explicit_notes, record.id)
        }
      }
      options.notifySuccess('显式备注已删除')
      return true
    } catch (error) {
      options.notifyError(getErrorMessage(error, '删除显式备注失败'))
      return false
    } finally {
      mutation.value = null
    }
  }

  async function saveRelationshipEvent(
    record: MemoryReviewRecord,
    updates: RelationshipEventEditRequest
  ): Promise<boolean> {
    if (mutation.value) return false
    mutation.value = { key: record.key, action: 'edit' }
    try {
      const response = await gateway.updateRelationshipEvent(record.id, updates)
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          relationship_events: upsertGroupRecord(snapshot.value.relationship_events, response.event)
        }
      }
      options.notifySuccess('经历已更新')
      return true
    } catch (error) {
      options.notifyError(getErrorMessage(error, '更新经历失败'))
      return false
    } finally {
      mutation.value = null
    }
  }

  async function deleteRelationshipEvent(record: MemoryReviewRecord): Promise<boolean> {
    if (mutation.value) return false
    mutation.value = { key: record.key, action: 'delete' }
    try {
      await gateway.deleteRelationshipEvent(record.id)
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          relationship_events: removeGroupRecord(snapshot.value.relationship_events, record.id)
        }
      }
      options.notifySuccess('经历已删除')
      return true
    } catch (error) {
      options.notifyError(getErrorMessage(error, '删除经历失败'))
      return false
    } finally {
      mutation.value = null
    }
  }

  function isRunning(record: MemoryReviewRecord, action: MutationAction): boolean {
    return mutation.value?.key === record.key && mutation.value.action === action
  }

  watch(
    () => toValue(characterId),
    () => {
      searchQuery.value = ''
      selectedType.value = 'all'
      void loadSnapshot()
    }
  )

  onMounted(() => {
    void loadSnapshot()
  })

  return {
    changeStatus,
    deleteExplicitNote,
    deleteRelationshipEvent,
    deleteUserProfileFact,
    displayedRecords,
    emptyText,
    errorMessage,
    getStatusCount,
    isRunning,
    loading,
    loadSnapshot,
    mutationPending,
    openThreads,
    searchQuery,
    selectedStatus,
    selectedType,
    saveExplicitNote,
    saveRelationshipEvent,
    saveUserProfileFact,
    snapshot
  }
}
