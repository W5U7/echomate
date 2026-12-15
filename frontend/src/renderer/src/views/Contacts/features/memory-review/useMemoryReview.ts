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
  deleteRelationshipEvent as deleteRelationshipEventRequest,
  getMemorySnapshot,
  updateMemoryStatus,
  updateRelationshipEvent as updateRelationshipEventRequest
} from '@renderer/services/memoryService'
import type {
  MemoryRecordStatus,
  MemorySnapshot,
  RelationshipEventEditRequest
} from '@renderer/types/memoryServiceType'
import { getErrorMessage } from '@renderer/utils'
import {
  countMemoryRecords,
  memoryStatusEmptyText,
  selectMemoryReviewRecords,
  type MemoryReviewRecord
} from './presentation'

interface MemoryReviewOptions {
  notifyError: (message: string) => void
  notifySuccess: (message: string) => void
}

interface MemoryReview {
  changeStatus: (record: MemoryReviewRecord, status: MemoryRecordStatus) => Promise<void>
  deleteRelationshipEvent: (record: MemoryReviewRecord) => Promise<boolean>
  displayedRecords: ComputedRef<MemoryReviewRecord[]>
  emptyText: ComputedRef<string>
  errorMessage: Ref<string>
  getStatusCount: (status: MemoryRecordStatus) => number
  isRunning: (record: MemoryReviewRecord, action: MutationAction) => boolean
  loading: Ref<boolean>
  loadSnapshot: () => Promise<void>
  mutationPending: ComputedRef<boolean>
  selectedStatus: Ref<MemoryRecordStatus>
  saveRelationshipEvent: (
    record: MemoryReviewRecord,
    updates: RelationshipEventEditRequest
  ) => Promise<boolean>
  snapshot: Ref<MemorySnapshot | null>
}

type MutationAction = 'status' | 'edit' | 'delete'

export function useMemoryReview(
  characterId: MaybeRefOrGetter<number>,
  options: MemoryReviewOptions
): MemoryReview {
  const selectedStatus = ref<MemoryRecordStatus>('candidate')
  const snapshot = ref<MemorySnapshot | null>(null)
  const loading = ref(false)
  const errorMessage = ref('')
  const mutation = ref<{ key: string; action: MutationAction } | null>(null)
  const mutationPending = computed(() => mutation.value !== null)

  const displayedRecords = computed(() =>
    selectMemoryReviewRecords(snapshot.value, selectedStatus.value)
  )
  const emptyText = computed(() => memoryStatusEmptyText(selectedStatus.value))

  function getStatusCount(status: MemoryRecordStatus): number {
    return countMemoryRecords(snapshot.value, status)
  }

  async function loadSnapshot(): Promise<void> {
    const currentCharacterId = toValue(characterId)
    if (!currentCharacterId || Number.isNaN(currentCharacterId)) {
      errorMessage.value = '无效的伙伴 ID'
      return
    }

    loading.value = true
    errorMessage.value = ''
    try {
      snapshot.value = await getMemorySnapshot(currentCharacterId)
    } catch (error) {
      errorMessage.value = getErrorMessage(error, '加载记忆失败')
    } finally {
      loading.value = false
    }
  }

  async function changeStatus(
    record: MemoryReviewRecord,
    status: MemoryRecordStatus
  ): Promise<void> {
    if (record.status === status) return
    await runMutation(
      record,
      'status',
      () => updateMemoryStatus(record.memory_type, record.id, status),
      {
        success: '记忆状态已更新',
        failure: '更新记忆状态失败'
      }
    )
  }

  async function saveRelationshipEvent(
    record: MemoryReviewRecord,
    updates: RelationshipEventEditRequest
  ): Promise<boolean> {
    return runMutation(record, 'edit', () => updateRelationshipEventRequest(record.id, updates), {
      success: '经历已更新',
      failure: '更新经历失败'
    })
  }

  async function deleteRelationshipEvent(record: MemoryReviewRecord): Promise<boolean> {
    return runMutation(record, 'delete', () => deleteRelationshipEventRequest(record.id), {
      success: '经历已删除',
      failure: '删除经历失败'
    })
  }

  async function runMutation(
    record: MemoryReviewRecord,
    action: MutationAction,
    request: () => Promise<unknown>,
    message: { success: string; failure: string }
  ): Promise<boolean> {
    if (mutation.value) return false
    mutation.value = { key: record.key, action }
    try {
      await request()
      await loadSnapshot()
      options.notifySuccess(message.success)
      return true
    } catch (error) {
      options.notifyError(getErrorMessage(error, message.failure))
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
      void loadSnapshot()
    }
  )

  onMounted(() => {
    void loadSnapshot()
  })

  return {
    changeStatus,
    deleteRelationshipEvent,
    displayedRecords,
    emptyText,
    errorMessage,
    getStatusCount,
    isRunning,
    loading,
    loadSnapshot,
    mutationPending,
    selectedStatus,
    saveRelationshipEvent,
    snapshot
  }
}
