<template>
  <section class="card">
    <header class="card-header">
      <div>
        <h2>长期记忆</h2>
        <p class="subtitle">所有记忆会自动参与对话上下文，可随时新增、编辑、置顶或删除。</p>
      </div>
      <div class="header-actions">
        <button
          class="action-btn confirm"
          type="button"
          :disabled="mutationPending"
          @click="toggleCreateForm"
        >
          <Plus class="icon" />
          <span>{{ showCreateForm ? '收起表单' : '新增记忆' }}</span>
        </button>
        <button
          class="icon-btn"
          type="button"
          title="刷新记忆"
          :disabled="loading"
          @click="loadSnapshot"
        >
          <Refresh class="icon" />
        </button>
      </div>
    </header>

    <form v-if="showCreateForm" class="create-panel" @submit.prevent="submitCreate">
      <div class="create-row">
        <label class="field-inline">
          <span>分类</span>
          <select v-model="createDraft.category" class="select-input">
            <option value="profile">用户画像</option>
            <option value="event">共同经历</option>
            <option value="note">备忘记录</option>
          </select>
        </label>
        <label class="pin-checkbox">
          <input v-model="createDraft.pinned" type="checkbox" />
          <span>置顶（高优先级注入上下文）</span>
        </label>
      </div>
      <label class="field-block">
        <span>记忆内容</span>
        <textarea
          v-model="createDraft.content"
          rows="3"
          maxlength="2000"
          placeholder="例如：喜欢喝不加糖的冰美式；工作日晚上 11 点后通常在写代码..."
          required
        ></textarea>
      </label>
      <div class="edit-actions">
        <button class="action-btn" type="button" :disabled="creating" @click="toggleCreateForm">
          取消
        </button>
        <button
          class="action-btn confirm"
          type="submit"
          :disabled="creating || !createDraft.content.trim()"
        >
          {{ creating ? '保存中...' : '添加记忆' }}
        </button>
      </div>
    </form>

    <div class="filter-bar">
      <div class="category-tabs" role="tablist" aria-label="记忆分类">
        <button
          v-for="option in MEMORY_CATEGORY_OPTIONS"
          :key="option.value"
          class="category-tab"
          :class="{ active: selectedCategory === option.value }"
          type="button"
          role="tab"
          :aria-selected="selectedCategory === option.value"
          @click="selectedCategory = option.value"
        >
          <span>{{ option.label }}</span>
          <strong>{{ getCategoryCount(option.value) }}</strong>
        </button>
      </div>
      <input
        v-model="searchQuery"
        type="search"
        class="memory-search-input"
        placeholder="搜索记忆内容..."
        aria-label="搜索记忆"
      />
    </div>

    <StateBlock
      v-if="errorMessage"
      class="card-state"
      title="加载记忆失败"
      :description="errorMessage"
      tone="danger"
      compact
    >
      <button class="state-retry-btn" type="button" @click="loadSnapshot">重试</button>
    </StateBlock>
    <StateBlock
      v-else-if="loading && !snapshot"
      class="card-state"
      title="正在加载记忆"
      tone="loading"
      compact
    />

    <div v-if="(!loading || snapshot) && !errorMessage" class="memory-list">
      <article
        v-for="memory in displayedMemories"
        :key="memory.id"
        class="memory-row"
        :class="{ pinned: memory.pinned }"
      >
        <div class="memory-main">
          <div class="memory-meta">
            <span class="type">{{ MEMORY_CATEGORY_LABELS[memory.category] }}</span>
            <span v-if="memory.pinned" class="pinned-pill">置顶</span>
            <span>{{ formatDate(memory.updated_at || memory.created_at) }}</span>
            <span v-if="memory.conversation_id">来源会话 #{{ memory.conversation_id }}</span>
          </div>

          <template v-if="editing?.id === memory.id">
            <div class="edit-form">
              <label class="field-inline">
                <span>分类</span>
                <select v-model="editing.category" class="select-input">
                  <option value="profile">用户画像</option>
                  <option value="event">共同经历</option>
                  <option value="note">备忘记录</option>
                </select>
              </label>
              <label class="field-block">
                <span>记忆内容</span>
                <textarea v-model="editing.content" rows="3" maxlength="2000" required></textarea>
              </label>
            </div>
            <div class="edit-actions">
              <button
                class="action-btn"
                type="button"
                :disabled="mutationPending"
                @click="cancelEdit"
              >
                取消
              </button>
              <button
                class="action-btn confirm"
                type="button"
                :disabled="mutationPending || !editing.content.trim()"
                @click="saveEdit(memory)"
              >
                {{ isRunning(memory.id, 'edit') ? '保存中...' : '保存' }}
              </button>
            </div>
          </template>

          <p v-else class="memory-content">{{ memory.content }}</p>
        </div>

        <div class="memory-actions">
          <button
            class="action-btn"
            :class="{ pinned: memory.pinned }"
            type="button"
            :title="memory.pinned ? '取消置顶' : '置顶记忆'"
            :disabled="mutationPending"
            @click="togglePin(memory)"
          >
            <StarFilled v-if="memory.pinned" class="icon" />
            <Star v-else class="icon" />
            <span>{{
              isRunning(memory.id, 'pin') ? '处理中...' : memory.pinned ? '已置顶' : '置顶'
            }}</span>
          </button>
          <button
            class="action-btn"
            type="button"
            title="编辑记忆"
            :disabled="mutationPending"
            @click="startEdit(memory)"
          >
            <EditPen class="icon" />
            <span>编辑</span>
          </button>
          <button
            class="action-btn delete"
            type="button"
            title="删除记忆"
            :disabled="mutationPending"
            @click="confirmDelete(memory)"
          >
            <Delete class="icon" />
            <span>{{ isRunning(memory.id, 'delete') ? '删除中...' : '删除' }}</span>
          </button>
        </div>
      </article>

      <StateBlock v-if="!displayedMemories.length" class="card-state" :title="emptyText" compact />
    </div>

    <section v-if="snapshot?.conversation_summary" class="summary-panel">
      <div class="section-title">
        <span>当前会话摘要</span>
        <small>{{ formatDate(snapshot.conversation_summary.updated_at) }}</small>
      </div>
      <p>{{ snapshot.conversation_summary.summary_text }}</p>
    </section>
  </section>
</template>

<script setup lang="ts">
import { Delete, EditPen, Plus, Refresh, Star, StarFilled } from '@element-plus/icons-vue'
import { reactive, ref, watch } from 'vue'

import StateBlock from '@renderer/components/StateBlock.vue'
import type { CharacterMemoryItem, MemoryCategory } from '@renderer/types/memoryServiceType'
import { formatDateTime as formatDate } from '@renderer/utils/dateTime'
import { confirmDialog, notify } from '@renderer/utils/uiFeedback'
import {
  MEMORY_CATEGORY_LABELS,
  MEMORY_CATEGORY_OPTIONS,
  useMemoryReview
} from '@renderer/views/Contacts/features/memory-review/useMemoryReview'

interface Props {
  characterId: number
}

const props = defineProps<Props>()

const {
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
} = useMemoryReview(() => props.characterId, {
  notifyError: (message) => notify.error(message),
  notifySuccess: (message) => notify.success(message)
})

const showCreateForm = ref(false)
const createDraft = reactive<{ category: MemoryCategory; content: string; pinned: boolean }>({
  category: 'note',
  content: '',
  pinned: false
})

function toggleCreateForm(): void {
  showCreateForm.value = !showCreateForm.value
  if (!showCreateForm.value) {
    createDraft.content = ''
    createDraft.pinned = false
  }
}

async function submitCreate(): Promise<void> {
  if (!createDraft.content.trim()) return
  const ok = await createMemory({
    category: createDraft.category,
    content: createDraft.content.trim(),
    pinned: createDraft.pinned
  })
  if (ok) {
    createDraft.content = ''
    createDraft.pinned = false
    showCreateForm.value = false
  }
}

interface EditDraft {
  id: number
  category: MemoryCategory
  content: string
}

const editing = ref<EditDraft | null>(null)

watch(
  () => props.characterId,
  () => {
    editing.value = null
    showCreateForm.value = false
    createDraft.content = ''
    createDraft.pinned = false
  }
)

function startEdit(memory: CharacterMemoryItem): void {
  editing.value = {
    id: memory.id,
    category: memory.category,
    content: memory.content
  }
}

function cancelEdit(): void {
  editing.value = null
}

async function saveEdit(memory: CharacterMemoryItem): Promise<void> {
  const draft = editing.value
  if (!draft || draft.id !== memory.id || !draft.content.trim()) return
  const saved = await updateMemory(memory, {
    category: draft.category,
    content: draft.content.trim()
  })
  if (saved) cancelEdit()
}

async function confirmDelete(memory: CharacterMemoryItem): Promise<void> {
  try {
    await confirmDialog('删除后无法恢复，是否继续？', '删除记忆', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning'
    })
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') {
      notify.error('无法打开删除确认')
    }
    return
  }
  const deleted = await deleteMemory(memory)
  if (deleted && editing.value?.id === memory.id) cancelEdit()
}

function hasUnsavedChanges(): boolean {
  return (showCreateForm.value && createDraft.content.trim().length > 0) || editing.value !== null
}

defineExpose({
  hasUnsavedChanges
})
</script>

<style scoped>
.card {
  height: auto;
  max-height: none;
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 0;
  box-sizing: border-box;
  overflow: visible;
}

.card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--em-border);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.card h2 {
  margin: 0;
  font-size: 18px;
  color: var(--em-text);
}

.subtitle {
  margin: 4px 0 0;
  color: var(--em-muted);
  font-size: 13px;
}

.icon {
  width: 15px;
  height: 15px;
}

.icon-btn {
  width: 34px;
  height: 34px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-accent-strong);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.icon-btn:not(:disabled):hover {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
}

.create-panel {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  padding: 14px;
  margin-bottom: 12px;
  display: grid;
  gap: 10px;
}

.create-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.field-inline {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--em-text-soft);
}

.field-block {
  display: grid;
  gap: 4px;
  font-size: 12px;
  color: var(--em-text-soft);
}

.pin-checkbox {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--em-text-soft);
  cursor: pointer;
}

.select-input,
.field-block textarea {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text);
  font: inherit;
  outline: none;
  box-sizing: border-box;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.select-input {
  height: 32px;
  padding: 0 10px;
}

.field-block textarea {
  width: 100%;
  padding: 8px 10px;
  resize: vertical;
}

.select-input:focus,
.field-block textarea:focus,
.memory-search-input:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:global(html[data-theme='dark']) .select-input:focus,
:global(html[data-theme='dark']) .field-block textarea:focus,
:global(html[data-theme='dark']) .memory-search-input:focus {
  box-shadow: 0 0 0 3px rgba(108, 142, 255, 0.22);
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.category-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.category-tab {
  min-width: 78px;
  height: var(--em-control-h-md);
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px;
  cursor: pointer;
  font-weight: 700;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.category-tab:hover {
  color: var(--em-text);
  background: var(--em-panel);
  border-color: var(--em-border-strong);
}

.category-tab.active {
  border-color: color-mix(in srgb, var(--em-accent) 32%, var(--em-border));
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.category-tab strong {
  font-size: var(--em-font-sm);
  font-variant-numeric: tabular-nums;
}

.memory-search-input {
  width: min(240px, 100%);
  height: var(--em-control-h-sm);
  padding: 0 10px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text);
  font: inherit;
  font-size: var(--em-font-xs);
  box-sizing: border-box;
  outline: none;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.memory-search-input::placeholder {
  color: var(--em-muted-2);
}

.memory-list {
  display: grid;
  gap: 10px;
}

.memory-row {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  padding: 14px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  align-items: start;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease;
}

.memory-row.pinned {
  border-color: color-mix(in srgb, var(--em-accent) 32%, var(--em-border));
}

.memory-row:hover {
  border-color: color-mix(in srgb, var(--em-accent) 38%, var(--em-border));
}

.memory-main {
  min-width: 0;
}

.memory-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  color: var(--em-muted);
  font-size: 12px;
}

.type {
  color: var(--em-accent-strong);
  font-weight: 700;
}

.pinned-pill {
  padding: 1px 7px;
  border-radius: var(--em-radius-pill);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 11px;
  font-weight: 700;
}

.memory-content,
.summary-panel p {
  margin: 0;
  color: var(--em-text-soft);
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 14px;
}

.edit-form {
  display: grid;
  gap: 8px;
}

.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 8px;
}

.memory-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.action-btn {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  height: 30px;
  padding: 0 9px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 700;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.action-btn:not(:disabled):hover,
.action-btn.pinned,
.action-btn.confirm {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.action-btn.delete {
  color: var(--em-danger);
  border-color: var(--em-danger-border);
  background: var(--em-danger-soft);
}

.action-btn:disabled,
.icon-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.summary-panel {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel-soft);
  padding: 14px;
  margin-top: 14px;
}

.section-title {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
  color: var(--em-text);
  font-weight: 700;
  font-size: 13px;
}

.section-title small {
  color: var(--em-muted);
  font-weight: 500;
}

.card-state {
  margin-bottom: 12px;
}

.state-retry-btn {
  justify-self: start;
  margin-top: 4px;
  height: var(--em-control-h-sm);
  padding: 0 11px;
  border: 1px solid var(--em-danger-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-danger);
  font: inherit;
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
}

.state-retry-btn:hover {
  border-color: var(--em-danger);
  background: var(--em-danger-soft);
}

@media (max-width: 720px) {
  .memory-row {
    grid-template-columns: 1fr;
  }

  .memory-actions {
    justify-content: flex-start;
  }
}

@media (prefers-reduced-motion: reduce) {
  .icon-btn,
  .memory-search-input,
  .category-tab,
  .memory-row,
  .select-input,
  .field-block textarea,
  .action-btn {
    transition: none;
  }
}
</style>
