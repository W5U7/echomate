// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { MemorySnapshot } from '@renderer/types/memoryServiceType'

const getMemorySnapshotMock = vi.fn()
const createCharacterMemoryMock = vi.fn()
const updateCharacterMemoryMock = vi.fn()
const deleteCharacterMemoryMock = vi.fn()

vi.mock('@renderer/services/memoryService', () => ({
  getMemorySnapshot: (...args: unknown[]) => getMemorySnapshotMock(...args),
  createCharacterMemory: (...args: unknown[]) => createCharacterMemoryMock(...args),
  updateCharacterMemory: (...args: unknown[]) => updateCharacterMemoryMock(...args),
  deleteCharacterMemory: (...args: unknown[]) => deleteCharacterMemoryMock(...args)
}))

import MemoryReviewCard from './MemoryReviewCard.vue'

function makeSnapshot(characterId: number, content: string): MemorySnapshot {
  return {
    user_id: 1,
    character_id: characterId,
    conversation_id: characterId * 10,
    memories: [
      {
        id: characterId * 100 + 1,
        user_id: 1,
        character_id: characterId,
        conversation_id: characterId * 10,
        category: 'profile',
        content,
        pinned: false,
        salience: 80,
        created_at: '2026-01-01T10:00:00Z',
        updated_at: '2026-01-01T10:00:00Z'
      }
    ],
    conversation_summary: null
  }
}

describe('MemoryReviewCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getMemorySnapshotMock.mockImplementation(async (characterId: number) =>
      makeSnapshot(characterId, characterId === 1 ? '角色一的记忆' : '角色二的记忆')
    )
  })

  it('resets create and inline edit drafts when characterId changes', async () => {
    const wrapper = mount(MemoryReviewCard, {
      props: { characterId: 1 }
    })
    await flushPromises()
    expect(wrapper.text()).toContain('角色一的记忆')

    // Open create form and type draft content
    await wrapper.find('.header-actions button.confirm').trigger('click')
    const createTextarea = wrapper.find('.create-panel textarea')
    expect(createTextarea.exists()).toBe(true)
    await createTextarea.setValue('未提交的新增草稿')

    // Start inline editing existing memory
    const editButton = wrapper.find('button[title="编辑记忆"]')
    await editButton.trigger('click')
    expect(wrapper.find('.edit-form').exists()).toBe(true)

    // Switch characterId -> both forms must close and clear drafts
    await wrapper.setProps({ characterId: 2 })
    await flushPromises()

    expect(wrapper.find('.create-panel').exists()).toBe(false)
    expect(wrapper.find('.edit-form').exists()).toBe(false)
    expect(wrapper.text()).toContain('角色二的记忆')

    // Reopening create form should have empty draft
    await wrapper.find('.header-actions button.confirm').trigger('click')
    expect((wrapper.find('.create-panel textarea').element as HTMLTextAreaElement).value).toBe('')
  })
})
