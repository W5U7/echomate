import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref
} from 'vue'

import {
  createCharacterMemory,
  deleteCharacterMemory,
  getMemorySnapshot,
  updateCharacterMemory
} from '@renderer/services/memoryService'
import type {
  CharacterMemoryCreateRequest,
  CharacterMemoryItem,
  CharacterMemoryUpdateRequest,
  MemoryCategory,
  MemorySnapshot
} from '@renderer/types/memoryServiceType'
import { getErrorMessage } from '@renderer/utils'

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  profile: '用户画像',
  event: '共同经历',
  note: '备忘记录'
}

export const MEMORY_CATEGORY_OPTIONS: ReadonlyArray<{
  value: MemoryCategory | 'all'
  label: string
}> = [
  { value: 'all', label: '全部' },
  { value: 'profile', label: '用户画像' },
  { value: 'event', label: '共同经历' },
  { value: 'note', label: '备忘记录' }
]

export interface MemoryReviewGateway {
  getSnapshot: typeof getMemorySnapshot
  createMemory: typeof createCharacterMemory
  updateMemory: typeof updateCharacterMemory
  deleteMemory: typeof deleteCharacterMemory
}

interface MemoryReviewOptions {
  notifyError: (message: string) => void
  notifySuccess: (message: string) => void
  gateway?: MemoryReviewGateway
}

type MutationAction = 'create' | 'edit' | 'pin' | 'delete'

interface MemoryReview {
  createMemory: (payload: CharacterMemoryCreateRequest) => Promise<boolean>
  creating: ComputedRef<boolean>
  deleteMemory: (memory: CharacterMemoryItem) => Promise<boolean>
  displayedMemories: ComputedRef<CharacterMemoryItem[]>
  emptyText: ComputedRef<string>
  errorMessage: Ref<string>
  getCategoryCount: (category: MemoryCategory | 'all') => number
  isRunning: (memoryId: number, action: Exclude<MutationAction, 'create'>) => boolean
  loading: Ref<boolean>
  loadSnapshot: () => Promise<void>
  mutationPending: ComputedRef<boolean>
  searchQuery: Ref<string>
  selectedCategory: Ref<MemoryCategory | 'all'>
  snapshot: Ref<MemorySnapshot | null>
  togglePin: (memory: CharacterMemoryItem) => Promise<boolean>
  updateMemory: (
    memory: CharacterMemoryItem,
    updates: CharacterMemoryUpdateRequest
  ) => Promise<boolean>
}

const defaultGateway: MemoryReviewGateway = {
  getSnapshot: getMemorySnapshot,
  createMemory: createCharacterMemory,
  updateMemory: updateCharacterMemory,
  deleteMemory: deleteCharacterMemory
}

function memoryTimestamp(item: CharacterMemoryItem): number {
  const raw = item.updated_at || item.created_at
  if (!raw) return 0
  const parsed = new Date(raw).getTime()
  return Number.isNaN(parsed) ? 0 : parsed
}

function sortMemories(items: readonly CharacterMemoryItem[]): CharacterMemoryItem[] {
  return [...items].sort((left, right) => {
    if (left.pinned !== right.pinned) {
      return left.pinned ? -1 : 1
    }
    const timeDiff = memoryTimestamp(right) - memoryTimestamp(left)
    if (timeDiff !== 0) return timeDiff
    return right.id - left.id
  })
}

export function useMemoryReview(
  characterId: MaybeRefOrGetter<number>,
  options: MemoryReviewOptions
): MemoryReview {
  const gateway = options.gateway ?? defaultGateway
  const selectedCategory = ref<MemoryCategory | 'all'>('all')
  const searchQuery = ref('')
  const snapshot = ref<MemorySnapshot | null>(null)
  const loading = ref(false)
  const errorMessage = ref('')
  const mutation = ref<{ id: number | null; action: MutationAction } | null>(null)
  const mutationPending = computed(() => mutation.value !== null)
  const creating = computed(() => mutation.value?.action === 'create')
  let loadEpoch = 0
  let disposed = false

  function isCurrent(epoch: number, expectedCharacterId: number): boolean {
    return !disposed && epoch === loadEpoch && expectedCharacterId === toValue(characterId)
  }

  const sortedMemories = computed(() => sortMemories(snapshot.value?.memories ?? []))

  const displayedMemories = computed(() => {
    const categoryFiltered =
      selectedCategory.value === 'all'
        ? sortedMemories.value
        : sortedMemories.value.filter((item) => item.category === selectedCategory.value)
    const keyword = searchQuery.value.trim().toLowerCase()
    if (!keyword) return categoryFiltered
    return categoryFiltered.filter(
      (item) =>
        item.content.toLowerCase().includes(keyword) ||
        MEMORY_CATEGORY_LABELS[item.category].toLowerCase().includes(keyword)
    )
  })

  const emptyText = computed(() => {
    if (searchQuery.value.trim()) {
      return '没有匹配该关键词的记忆'
    }
    if (selectedCategory.value !== 'all') {
      return `暂无${MEMORY_CATEGORY_LABELS[selectedCategory.value]}记忆`
    }
    return '还没有长期记忆，聊天会自动记录，也可以手动添加。'
  })

  function getCategoryCount(category: MemoryCategory | 'all'): number {
    const memories = snapshot.value?.memories ?? []
    if (category === 'all') return memories.length
    return memories.filter((item) => item.category === category).length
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
      if (!isCurrent(requestEpoch, currentCharacterId)) return
      snapshot.value = {
        ...next,
        memories: sortMemories(next.memories ?? [])
      }
    } catch (error) {
      if (!isCurrent(requestEpoch, currentCharacterId)) return
      errorMessage.value = getErrorMessage(error, '加载记忆失败')
    } finally {
      if (requestEpoch === loadEpoch) {
        loading.value = false
      }
    }
  }

  async function createMemory(payload: CharacterMemoryCreateRequest): Promise<boolean> {
    const currentCharacterId = toValue(characterId)
    if (!currentCharacterId || Number.isNaN(currentCharacterId) || mutation.value) return false
    const content = payload.content.trim()
    if (!content) return false

    const epoch = loadEpoch
    mutation.value = { id: null, action: 'create' }
    try {
      const response = await gateway.createMemory(currentCharacterId, {
        category: payload.category ?? 'note',
        content,
        pinned: Boolean(payload.pinned)
      })
      if (!isCurrent(epoch, currentCharacterId)) return false
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          memories: sortMemories([
            response.memory,
            ...snapshot.value.memories.filter((item) => item.id !== response.memory.id)
          ])
        }
      } else {
        snapshot.value = {
          user_id: response.memory.user_id,
          character_id: response.memory.character_id,
          conversation_id: response.memory.conversation_id ?? null,
          memories: [response.memory],
          conversation_summary: null
        }
      }
      options.notifySuccess('记忆已添加')
      return true
    } catch (error) {
      if (!isCurrent(epoch, currentCharacterId)) return false
      options.notifyError(getErrorMessage(error, '添加记忆失败'))
      return false
    } finally {
      if (epoch === loadEpoch) {
        mutation.value = null
      }
    }
  }

  async function updateMemory(
    memory: CharacterMemoryItem,
    updates: CharacterMemoryUpdateRequest,
    action: 'edit' | 'pin' = 'edit'
  ): Promise<boolean> {
    if (mutation.value) return false
    const activeCharacterId = toValue(characterId)
    const epoch = loadEpoch
    mutation.value = { id: memory.id, action }
    try {
      const response = await gateway.updateMemory(memory.id, updates)
      if (!isCurrent(epoch, activeCharacterId)) return false
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          memories: sortMemories(
            snapshot.value.memories.map((item) => (item.id === memory.id ? response.memory : item))
          )
        }
      }
      options.notifySuccess(
        action === 'pin' ? (response.memory.pinned ? '记忆已置顶' : '已取消置顶') : '记忆已更新'
      )
      return true
    } catch (error) {
      if (!isCurrent(epoch, activeCharacterId)) return false
      options.notifyError(getErrorMessage(error, '更新记忆失败'))
      return false
    } finally {
      if (epoch === loadEpoch) {
        mutation.value = null
      }
    }
  }

  async function togglePin(memory: CharacterMemoryItem): Promise<boolean> {
    return updateMemory(memory, { pinned: !memory.pinned }, 'pin')
  }

  async function deleteMemory(memory: CharacterMemoryItem): Promise<boolean> {
    if (mutation.value) return false
    const activeCharacterId = toValue(characterId)
    const epoch = loadEpoch
    mutation.value = { id: memory.id, action: 'delete' }
    try {
      await gateway.deleteMemory(memory.id)
      if (!isCurrent(epoch, activeCharacterId)) return false
      if (snapshot.value) {
        snapshot.value = {
          ...snapshot.value,
          memories: snapshot.value.memories.filter((item) => item.id !== memory.id)
        }
      }
      options.notifySuccess('记忆已删除')
      return true
    } catch (error) {
      if (!isCurrent(epoch, activeCharacterId)) return false
      options.notifyError(getErrorMessage(error, '删除记忆失败'))
      return false
    } finally {
      if (epoch === loadEpoch) {
        mutation.value = null
      }
    }
  }

  function isRunning(memoryId: number, action: Exclude<MutationAction, 'create'>): boolean {
    return mutation.value?.id === memoryId && mutation.value.action === action
  }

  watch(
    () => toValue(characterId),
    () => {
      loadEpoch += 1
      snapshot.value = null
      mutation.value = null
      errorMessage.value = ''
      searchQuery.value = ''
      selectedCategory.value = 'all'
      void loadSnapshot()
    }
  )

  onMounted(() => {
    void loadSnapshot()
  })

  onBeforeUnmount(() => {
    disposed = true
    loadEpoch += 1
  })

  return {
    createMemory,
    creating,
    deleteMemory,
    displayedMemories,
    emptyText,
    errorMessage,
    getCategoryCount,
    isRunning,
    loading,
    loadSnapshot,
    mutationPending,
    searchQuery,
    selectedCategory,
    snapshot,
    togglePin,
    updateMemory
  }
}
