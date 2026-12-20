import { createApp, defineComponent, nextTick, ref, type App } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import type { CharacterMemoryItem, MemorySnapshot } from '@renderer/types/memoryServiceType'
import { useMemoryReview, type MemoryReviewGateway } from './useMemoryReview'

function createMemoryItem(overrides: Partial<CharacterMemoryItem> = {}): CharacterMemoryItem {
  return {
    id: 11,
    user_id: 1,
    character_id: 7,
    conversation_id: 3,
    category: 'profile',
    content: '喜欢喝冰美式',
    pinned: false,
    salience: 80,
    created_at: '2026-01-01T10:00:00Z',
    updated_at: '2026-01-01T10:00:00Z',
    ...overrides
  }
}

function createSnapshot(): MemorySnapshot {
  return {
    user_id: 1,
    character_id: 7,
    conversation_id: 3,
    memories: [
      createMemoryItem(),
      createMemoryItem({
        id: 22,
        category: 'event',
        content: '一起完成了项目发布',
        pinned: true,
        updated_at: '2026-01-02T10:00:00Z'
      })
    ],
    conversation_summary: {
      id: 1,
      conversation_id: 3,
      user_id: 1,
      character_id: 7,
      summary_text: '最近聊了咖啡与项目上线。'
    }
  }
}

interface MountedMemoryReview {
  review: ReturnType<typeof useMemoryReview>
  unmount: () => void
}

function mountMemoryReview(gateway: MemoryReviewGateway): MountedMemoryReview {
  const characterId = ref(7)
  let review!: ReturnType<typeof useMemoryReview>
  const container = document.createElement('div')
  const app: App = createApp(
    defineComponent({
      setup() {
        review = useMemoryReview(characterId, {
          gateway,
          notifyError: vi.fn(),
          notifySuccess: vi.fn()
        })
        return () => null
      }
    })
  )
  app.mount(container)
  return {
    review,
    unmount: (): void => app.unmount()
  }
}

describe('useMemoryReview unified character memories', () => {
  it('supports create, pin toggle sorting, edit, filtering, and delete without full reload', async () => {
    const initialSnapshot = createSnapshot()
    const getSnapshot = vi.fn(async () => initialSnapshot)
    const createMemory = vi.fn(async () => ({
      memory: createMemoryItem({
        id: 33,
        category: 'note',
        content: '记住周五开会',
        pinned: false,
        updated_at: '2026-01-03T10:00:00Z'
      })
    }))
    const updateMemory = vi.fn(async (memoryId: number, updates) => {
      const existing =
        memoryId === 11
          ? createMemoryItem()
          : memoryId === 22
            ? createMemoryItem({
                id: 22,
                category: 'event',
                content: '一起完成了项目发布',
                pinned: true
              })
            : createMemoryItem({ id: 33, category: 'note', content: '记住周五开会', pinned: false })
      return {
        memory: {
          ...existing,
          ...updates,
          updated_at: '2026-01-04T10:00:00Z'
        }
      }
    })
    const deleteMemory = vi.fn(async (memoryId: number) => ({
      result: 'deleted' as const,
      memory_id: memoryId
    }))

    const { review, unmount } = mountMemoryReview({
      getSnapshot,
      createMemory,
      updateMemory,
      deleteMemory
    })

    await nextTick()
    await Promise.resolve()

    expect(getSnapshot).toHaveBeenCalledTimes(1)
    expect(review.getCategoryCount('all')).toBe(2)
    expect(review.getCategoryCount('profile')).toBe(1)
    expect(review.getCategoryCount('event')).toBe(1)
    // 置顶记忆排在最前
    expect(review.displayedMemories.value.map((item) => item.id)).toEqual([22, 11])

    // 新增记忆
    expect(
      await review.createMemory({ category: 'note', content: ' 记住周五开会 ', pinned: false })
    ).toBe(true)
    expect(createMemory).toHaveBeenCalledWith(7, {
      category: 'note',
      content: '记住周五开会',
      pinned: false
    })
    expect(review.getCategoryCount('all')).toBe(3)
    expect(review.getCategoryCount('note')).toBe(1)
    expect(review.displayedMemories.value.map((item) => item.id)).toEqual([22, 33, 11])

    // 置顶切换（将 id=11 置顶，更新时间最新因此跃至首位）
    const profileMemory = review.displayedMemories.value.find((item) => item.id === 11)!
    expect(await review.togglePin(profileMemory)).toBe(true)
    expect(review.displayedMemories.value[0].id).toBe(11)
    expect(review.displayedMemories.value[0].pinned).toBe(true)

    // 分类与关键词筛选
    review.selectedCategory.value = 'note'
    expect(review.displayedMemories.value).toHaveLength(1)
    expect(review.displayedMemories.value[0].id).toBe(33)

    const noteMemory = review.displayedMemories.value[0]
    expect(await review.updateMemory(noteMemory, { content: '记住周六下午开会' })).toBe(true)
    expect(review.displayedMemories.value[0].content).toBe('记住周六下午开会')

    review.searchQuery.value = '周六'
    expect(review.displayedMemories.value).toHaveLength(1)
    review.searchQuery.value = '不存在'
    expect(review.displayedMemories.value).toHaveLength(0)

    // 删除记忆
    review.searchQuery.value = ''
    expect(await review.deleteMemory(review.displayedMemories.value[0])).toBe(true)
    expect(review.getCategoryCount('note')).toBe(0)
    expect(getSnapshot).toHaveBeenCalledTimes(1)

    unmount()
  })
})
