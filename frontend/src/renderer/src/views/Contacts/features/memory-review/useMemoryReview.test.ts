import { createApp, defineComponent, nextTick, ref, type App } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import type {
  MemorySnapshot,
  RelationshipEventMemoryRecord,
  UserProfileFactMemoryRecord
} from '@renderer/types/memoryServiceType'
import { useMemoryReview, type MemoryReviewGateway } from './useMemoryReview'

function createFact(
  overrides: Partial<UserProfileFactMemoryRecord> = {}
): UserProfileFactMemoryRecord {
  return {
    id: 11,
    user_id: 1,
    character_id: 7,
    status: 'candidate',
    content: '喜欢拿铁咖啡',
    fact_type: 'preference',
    confidence: 0.9,
    salience: 0.8,
    created_at: '2026-01-01T10:00:00Z',
    updated_at: '2026-01-01T10:00:00Z',
    ...overrides
  }
}

function createEvent(
  overrides: Partial<RelationshipEventMemoryRecord> = {}
): RelationshipEventMemoryRecord {
  return {
    id: 22,
    user_id: 1,
    character_id: 7,
    status: 'active',
    content: '一起完成了项目发布',
    event_type: 'milestone',
    title: '项目里程碑',
    confirmed: true,
    topic_tags: ['工作', '发布'],
    confidence: 0.95,
    salience: 0.9,
    created_at: '2026-01-02T10:00:00Z',
    updated_at: '2026-01-02T10:00:00Z',
    ...overrides
  }
}

function createSnapshot(): MemorySnapshot {
  return {
    user_id: 1,
    character_id: 7,
    conversation_id: 3,
    user_profile_facts: {
      candidate: [createFact()],
      active: [],
      archived: [],
      contradicted: []
    },
    relationship_events: {
      candidate: [],
      active: [createEvent()],
      archived: [],
      contradicted: []
    },
    explicit_notes: {
      candidate: [],
      active: [],
      archived: [],
      contradicted: []
    },
    conversation_summary: {
      id: 1,
      conversation_id: 3,
      user_id: 1,
      character_id: 7,
      summary_text: '最近聊了咖啡与项目上线。',
      open_threads: ['周末去试试新开的咖啡店', { title: '整理发布复盘' }]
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

describe('useMemoryReview optimistic local updates and filtering', () => {
  it('patches snapshot locally on status change, edit, and delete without full reload', async () => {
    const initialSnapshot = createSnapshot()
    const getSnapshot = vi.fn(async () => initialSnapshot)
    const updateStatus = vi.fn(async () => ({
      memory_type: 'user_profile_fact' as const,
      record: createFact({ status: 'active' })
    }))
    const updateRelationshipEvent = vi.fn(async () => ({
      event: createEvent({ title: '版本上线成功', content: '共同庆祝上线' })
    }))
    const deleteRelationshipEvent = vi.fn(async () => ({
      result: 'deleted' as const,
      event_id: 22
    }))

    const { review, unmount } = mountMemoryReview({
      getSnapshot,
      updateStatus,
      updateRelationshipEvent,
      deleteRelationshipEvent
    })

    await nextTick()
    await Promise.resolve()
    expect(getSnapshot).toHaveBeenCalledTimes(1)
    expect(review.openThreads.value).toEqual(['周末去试试新开的咖啡店', '整理发布复盘'])
    expect(review.getStatusCount('candidate')).toBe(1)
    expect(review.getStatusCount('active')).toBe(1)

    const candidateFact = review.displayedRecords.value[0]
    await review.changeStatus(candidateFact, 'active')
    expect(getSnapshot).toHaveBeenCalledTimes(1)
    expect(review.getStatusCount('candidate')).toBe(0)
    expect(review.getStatusCount('active')).toBe(2)

    review.selectedStatus.value = 'active'
    review.selectedType.value = 'relationship_event'
    expect(review.displayedRecords.value).toHaveLength(1)

    const activeEvent = review.displayedRecords.value[0]
    await review.saveRelationshipEvent(activeEvent, {
      title: '版本上线成功',
      content: '共同庆祝上线'
    })
    expect(getSnapshot).toHaveBeenCalledTimes(1)
    expect(review.displayedRecords.value[0].title).toBe('版本上线成功')

    review.searchQuery.value = '庆祝'
    expect(review.displayedRecords.value).toHaveLength(1)
    review.searchQuery.value = '不存在'
    expect(review.displayedRecords.value).toHaveLength(0)

    review.searchQuery.value = ''
    await review.deleteRelationshipEvent(activeEvent)
    expect(getSnapshot).toHaveBeenCalledTimes(1)
    expect(review.getStatusCount('active')).toBe(1)

    unmount()
  })
})
