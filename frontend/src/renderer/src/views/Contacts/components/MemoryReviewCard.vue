<template>
  <section class="card">
    <header class="card-header">
      <div>
        <h2>记忆审核</h2>
        <p class="subtitle">仅生效记忆会进入聊天上下文。</p>
      </div>
      <button
        class="icon-btn"
        type="button"
        title="刷新记忆"
        :disabled="loading"
        @click="loadSnapshot"
      >
        <Refresh class="icon" />
      </button>
    </header>

    <div class="filter-bar">
      <div class="status-tabs">
        <button
          v-for="item in statusTabs"
          :key="item.value"
          class="status-tab"
          :class="{ active: selectedStatus === item.value }"
          type="button"
          @click="selectedStatus = item.value"
        >
          <span>{{ item.label }}</span>
          <strong>{{ getStatusCount(item.value) }}</strong>
        </button>
      </div>
      <div class="filter-controls">
        <div class="type-pills" role="group" aria-label="按类型筛选">
          <button
            v-for="option in memoryTypeOptions"
            :key="option.value"
            type="button"
            class="type-pill"
            :class="{ active: selectedType === option.value }"
            @click="selectedType = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <input
          v-model="searchQuery"
          type="search"
          class="memory-search-input"
          placeholder="搜索记忆内容、标题或标签..."
          aria-label="搜索记忆"
        />
      </div>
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

    <section v-if="snapshot?.conversation_summary" class="summary-panel">
      <div class="section-title">
        <span>会话摘要</span>
        <small>{{ formatDate(snapshot.conversation_summary.updated_at) }}</small>
      </div>
      <p>{{ snapshot.conversation_summary.summary_text }}</p>
    </section>

    <div v-if="(!loading || snapshot) && !errorMessage" class="memory-list">
      <article v-for="record in displayedRecords" :key="record.key" class="memory-row">
        <div class="memory-main">
          <div class="memory-meta">
            <span class="type">{{ memoryTypeLabels[record.memory_type] }}</span>
            <span>{{ record.detail }}</span>
            <span v-if="record.confirmed" class="confirmed-pill">已确认</span>
            <span>{{
              formatDate(record.eventDate || record.updated_at || record.created_at)
            }}</span>
            <span v-if="record.conversationId">来源会话 #{{ record.conversationId }}</span>
          </div>
          <template v-if="editing?.key === record.key">
            <div v-if="record.memory_type === 'relationship_event'" class="edit-form">
              <label>
                <span>标题</span>
                <input v-model="editing.title" maxlength="255" placeholder="共同经历标题（可选）" />
              </label>
              <label class="wide">
                <span>摘要</span>
                <textarea v-model="editing.content" rows="3" required></textarea>
              </label>
              <label>
                <span>影响范围</span>
                <input v-model="editing.impactScope" maxlength="64" placeholder="例如：学习陪伴" />
              </label>
              <label>
                <span>标签</span>
                <input v-model="editing.tags" placeholder="使用逗号分隔" />
              </label>
            </div>
            <div v-else-if="record.memory_type === 'user_profile_fact'" class="edit-form">
              <label>
                <span>事实类别</span>
                <input
                  v-model="editing.factType"
                  maxlength="64"
                  placeholder="例如：preference / occupation"
                />
              </label>
              <label>
                <span>标准值（可选）</span>
                <input
                  v-model="editing.normalizedValue"
                  maxlength="255"
                  placeholder="例如：冰美式"
                />
              </label>
              <label class="wide">
                <span>事实内容</span>
                <textarea v-model="editing.content" rows="3" required></textarea>
              </label>
            </div>
            <div v-else class="edit-form">
              <label>
                <span>备注类别</span>
                <input
                  v-model="editing.noteType"
                  maxlength="64"
                  placeholder="例如：memo / reminder / boundary"
                />
              </label>
              <label class="wide">
                <span>备注内容</span>
                <textarea v-model="editing.content" rows="3" required></textarea>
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
                @click="saveEdit(record)"
              >
                {{ isRunning(record, 'edit') ? '保存中...' : '保存' }}
              </button>
            </div>
          </template>
          <template v-else>
            <h3 v-if="record.title" class="memory-title">{{ record.title }}</h3>
            <p class="memory-content">{{ record.content }}</p>
            <div v-if="record.impactScope || record.topicTags?.length" class="memory-details">
              <span v-if="record.impactScope">影响范围：{{ record.impactScope }}</span>
              <span v-if="record.topicTags?.length">标签：{{ record.topicTags.join('、') }}</span>
            </div>
          </template>
          <div class="memory-score">
            <span v-if="record.confidence !== undefined">置信 {{ record.confidence }}</span>
            <span v-if="record.salience !== undefined">显著 {{ record.salience }}</span>
            <span>ID {{ record.id }}</span>
          </div>
        </div>

        <div class="memory-actions">
          <button
            class="action-btn"
            type="button"
            title="编辑记忆"
            :disabled="mutationPending"
            @click="startEdit(record)"
          >
            <EditPen class="icon" />
            <span>编辑</span>
          </button>
          <button
            class="action-btn delete"
            type="button"
            title="永久删除记忆"
            :disabled="mutationPending"
            @click="confirmDelete(record)"
          >
            <Delete class="icon" />
            <span>{{ isRunning(record, 'delete') ? '删除中...' : '删除' }}</span>
          </button>
          <button
            v-for="action in statusActions"
            v-show="record.status !== action.value"
            :key="action.value"
            class="action-btn"
            :class="action.value"
            type="button"
            :title="action.title"
            :disabled="mutationPending"
            @click="changeStatus(record, action.value)"
          >
            <component :is="action.icon" class="icon" />
            <span>{{ action.label }}</span>
          </button>
        </div>
      </article>

      <StateBlock v-if="!displayedRecords.length" class="card-state" :title="emptyText" compact />
    </div>
  </section>
</template>

<script setup lang="ts">
import { Box, Check, CircleClose, Clock, Delete, EditPen, Refresh } from '@element-plus/icons-vue'
import { confirmDialog, notify } from '@renderer/utils/uiFeedback'
import { ref } from 'vue'

import StateBlock from '@renderer/components/StateBlock.vue'

import type { MemoryType } from '@renderer/types/memoryServiceType'
import { formatDebugDateTime as formatDate } from '@renderer/utils/debugDateTime'
import {
  MEMORY_STATUS_TABS as statusTabs,
  MEMORY_TYPE_LABELS as memoryTypeLabels,
  type MemoryReviewRecord
} from '@renderer/views/Contacts/features/memory-review/presentation'
import { useMemoryReview } from '@renderer/views/Contacts/features/memory-review/useMemoryReview'

interface Props {
  characterId: number
}

const props = defineProps<Props>()

const memoryTypeOptions: ReadonlyArray<{ value: MemoryType | 'all'; label: string }> = [
  { value: 'all', label: '全部类型' },
  { value: 'user_profile_fact', label: '用户事实' },
  { value: 'relationship_event', label: '关系事件' },
  { value: 'explicit_note', label: '显式备注' }
]

const statusActions = [
  { value: 'active' as const, label: '激活', title: '设为生效记忆', icon: Check },
  { value: 'candidate' as const, label: '候选', title: '退回候选池', icon: Clock },
  { value: 'archived' as const, label: '归档', title: '不再注入上下文', icon: Box },
  { value: 'contradicted' as const, label: '冲突', title: '标记为冲突记忆', icon: CircleClose }
]

const {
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
  searchQuery,
  saveExplicitNote,
  saveRelationshipEvent,
  saveUserProfileFact,
  selectedStatus,
  selectedType,
  snapshot
} = useMemoryReview(() => props.characterId, {
  notifyError: (message) => notify.error(message),
  notifySuccess: (message) => notify.success(message)
})

interface EditDraft {
  key: string
  title: string
  content: string
  impactScope: string
  tags: string
  factType: string
  normalizedValue: string
  noteType: string
}

const editing = ref<EditDraft | null>(null)

function startEdit(record: MemoryReviewRecord): void {
  editing.value = {
    key: record.key,
    title: record.title || '',
    content: record.content,
    impactScope: record.impactScope || '',
    tags: record.topicTags?.join('，') || '',
    factType: record.factType || 'general',
    normalizedValue: record.normalizedValue || '',
    noteType: record.noteType || 'memo'
  }
}

function cancelEdit(): void {
  editing.value = null
}

async function saveEdit(record: MemoryReviewRecord): Promise<void> {
  const draft = editing.value
  if (!draft || draft.key !== record.key || !draft.content.trim()) return
  let saved = false
  if (record.memory_type === 'relationship_event') {
    saved = await saveRelationshipEvent(record, {
      title: draft.title.trim() || null,
      content: draft.content.trim(),
      impact_scope: draft.impactScope.trim() || null,
      topic_tags: draft.tags
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean)
    })
  } else if (record.memory_type === 'user_profile_fact') {
    saved = await saveUserProfileFact(record, {
      fact_type: draft.factType.trim() || undefined,
      content: draft.content.trim(),
      normalized_value: draft.normalizedValue.trim() || null
    })
  } else {
    saved = await saveExplicitNote(record, {
      note_type: draft.noteType.trim() || undefined,
      content: draft.content.trim()
    })
  }
  if (saved) cancelEdit()
}

async function confirmDelete(record: MemoryReviewRecord): Promise<void> {
  const label = memoryTypeLabels[record.memory_type]
  try {
    await confirmDialog('删除后无法恢复，是否继续？', `删除${label}`, {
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
  let deleted = false
  if (record.memory_type === 'relationship_event') {
    deleted = await deleteRelationshipEvent(record)
  } else if (record.memory_type === 'user_profile_fact') {
    deleted = await deleteUserProfileFact(record)
  } else {
    deleted = await deleteExplicitNote(record)
  }
  if (deleted && editing.value?.key === record.key) cancelEdit()
}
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

.filter-bar {
  display: grid;
  gap: 10px;
  margin-bottom: 12px;
}

.status-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 0;
  border-bottom: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.filter-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.type-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.type-pill {
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--em-border);
  border-radius: 999px;
  background: var(--em-panel);
  color: var(--em-muted);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.type-pill.active {
  border-color: rgba(82, 119, 255, 0.36);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.memory-search-input {
  width: min(260px, 100%);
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

.memory-search-input:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:global(html[data-theme='dark']) .memory-search-input:focus {
  box-shadow: 0 0 0 3px rgba(108, 142, 255, 0.22);
}

.confirmed-pill {
  padding: 1px 6px;
  border-radius: var(--em-radius-pill);
  background: color-mix(in srgb, var(--em-success) 14%, transparent);
  color: var(--em-success);
  font-size: 11px;
  font-weight: 700;
}

.status-tab {
  flex: 0 0 auto;
  min-width: 82px;
  height: var(--em-control-h-md);
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px;
  cursor: pointer;
  position: relative;
  font-weight: 700;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.status-tab:hover {
  color: var(--em-text);
  background: var(--em-panel);
  border-color: var(--em-border-strong);
}

.status-tab.active {
  border-color: color-mix(in srgb, var(--em-accent) 32%, var(--em-border));
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.status-tab strong {
  font-size: var(--em-font-sm);
  font-variant-numeric: tabular-nums;
}

.summary-panel {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  padding: 14px;
  margin-bottom: 12px;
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

.summary-panel p,
.memory-content {
  margin: 0;
  color: var(--em-text-soft);
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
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

.memory-row:hover {
  border-color: color-mix(in srgb, var(--em-accent) 28%, var(--em-border));
}

.memory-main {
  min-width: 0;
}

.memory-meta,
.memory-score {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--em-muted);
  font-size: 12px;
}

.memory-meta {
  margin-bottom: 5px;
}

.type {
  color: var(--em-accent-strong);
  font-weight: 700;
}

.memory-content {
  font-size: 14px;
}

.memory-title {
  margin: 0 0 5px;
  color: var(--em-text);
  font-size: 15px;
}

.memory-details {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-top: 7px;
  color: var(--em-muted);
  font-size: 12px;
}

.edit-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.edit-form label {
  display: grid;
  gap: 4px;
  color: var(--em-text-soft);
  font-size: 12px;
}

.edit-form .wide {
  grid-column: 1 / -1;
}

.edit-form input,
.edit-form textarea {
  width: 100%;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text);
  padding: 8px 10px;
  box-sizing: border-box;
  font: inherit;
  outline: none;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.edit-form input:focus,
.edit-form textarea:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:global(html[data-theme='dark']) .edit-form input:focus,
:global(html[data-theme='dark']) .edit-form textarea:focus {
  box-shadow: 0 0 0 3px rgba(108, 142, 255, 0.22);
}

.edit-form textarea {
  resize: vertical;
}

.edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 8px;
}

.memory-score {
  margin-top: 7px;
}

.memory-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  width: 188px;
}

.action-btn {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  height: 30px;
  padding: 0 8px;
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

.action-btn:not(:disabled):hover {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.action-btn.active {
  color: var(--em-accent-strong);
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
}

.action-btn.archived {
  color: var(--em-muted);
  border-color: var(--em-border-strong);
  background: var(--em-panel-soft);
}

.action-btn.contradicted {
  color: var(--em-danger);
  border-color: var(--em-danger-border);
  background: var(--em-danger-soft);
}

.action-btn.confirm {
  color: var(--em-accent-strong);
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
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
  .status-tabs {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .memory-row {
    grid-template-columns: 1fr;
  }

  .memory-actions {
    width: auto;
    justify-content: flex-start;
  }

  .edit-form {
    grid-template-columns: 1fr;
  }

  .edit-form .wide {
    grid-column: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .icon-btn,
  .memory-search-input,
  .status-tab,
  .memory-row,
  .edit-form input,
  .edit-form textarea,
  .action-btn {
    transition: none;
  }
}
</style>
