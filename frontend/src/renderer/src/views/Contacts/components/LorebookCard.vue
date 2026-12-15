<template>
  <section class="card">
    <header class="card-header">
      <div>
        <h2>世界观</h2>
        <p class="subtitle">伙伴设定触发条目。</p>
      </div>
      <div class="header-actions">
        <button
          class="icon-btn"
          type="button"
          title="刷新"
          :disabled="loading"
          @click="loadEntries"
        >
          <Refresh class="icon" />
        </button>
        <button class="primary-btn" type="button" @click="startCreate">
          <Plus class="icon" />
          <span>新增</span>
        </button>
      </div>
    </header>

    <p v-if="errorMessage" class="state error">{{ errorMessage }}</p>
    <p v-else-if="loading" class="state">加载中...</p>

    <section class="preview-panel">
      <div class="preview-header">
        <label class="field">
          <span>测试触发文本</span>
          <input
            v-model="previewText"
            type="text"
            maxlength="5000"
            @keydown.enter.prevent="runPreview"
          />
        </label>
        <button
          class="ghost-btn"
          type="button"
          :disabled="previewing || !previewText.trim()"
          @click="runPreview"
        >
          {{ previewing ? '测试中...' : '测试触发' }}
        </button>
      </div>
      <div v-if="previewEntries.length" class="preview-results">
        <article v-for="entry in previewEntries" :key="entry.entry_id" class="preview-row">
          <div class="preview-title">
            <strong>#{{ entry.entry_id }} {{ entry.title }}</strong>
            <span>{{ triggerTypeLabels[entry.trigger_type] }}</span>
          </div>
          <p>{{ entry.content_preview }}</p>
          <div class="entry-meta">
            <span>优先 {{ entry.priority }}</span>
            <span>预算 {{ entry.token_budget }}</span>
          </div>
          <div v-if="entry.matched_keys.length" class="key-list">
            <span v-for="key in entry.matched_keys" :key="`${entry.entry_id}:${key}`">{{
              key
            }}</span>
          </div>
        </article>
      </div>
      <p v-else-if="previewMessage" class="state">{{ previewMessage }}</p>
    </section>

    <div class="lorebook-layout">
      <div class="entry-list">
        <article
          v-for="entry in sortedEntries"
          :key="entry.id"
          class="entry-row"
          :class="{ active: selectedEntry?.id === entry.id, disabled: !entry.enabled }"
          @click="selectEntry(entry)"
        >
          <div class="entry-main">
            <div class="entry-title">
              <strong>{{ entry.title }}</strong>
              <span class="status" :class="{ off: !entry.enabled }">{{
                entry.enabled ? '启用' : '停用'
              }}</span>
            </div>
            <p>{{ entry.content }}</p>
            <div class="entry-meta">
              <span>{{ triggerTypeLabels[entry.trigger_type] }}</span>
              <span>优先 {{ entry.priority }}</span>
              <span>预算 {{ entry.token_budget }}</span>
              <span>ID {{ entry.id }}</span>
            </div>
            <div v-if="entry.keys.length" class="key-list">
              <span v-for="key in entry.keys" :key="`${entry.id}:${key}`">{{ key }}</span>
            </div>
          </div>

          <div class="entry-actions">
            <button
              class="icon-action"
              type="button"
              :title="entry.enabled ? '停用' : '启用'"
              :disabled="saving"
              @click.stop="toggleEntry(entry)"
            >
              <component :is="entry.enabled ? Hide : View" class="icon" />
            </button>
            <button
              class="icon-action danger"
              type="button"
              title="删除"
              :disabled="saving"
              @click.stop="confirmRemoveEntry(entry)"
            >
              <Delete class="icon" />
            </button>
          </div>
        </article>

        <p v-if="!loading && !sortedEntries.length" class="state">暂无世界观条目</p>
      </div>

      <form class="editor" @submit.prevent="saveEntry">
        <div class="editor-header">
          <h3>{{ editingId ? '编辑条目' : '新增条目' }}</h3>
          <button v-if="editingId" class="text-btn" type="button" @click="startCreate">清空</button>
        </div>

        <label class="field">
          <span>标题</span>
          <input v-model="form.title" type="text" maxlength="128" />
        </label>

        <label class="field">
          <span>内容</span>
          <textarea v-model="form.content" rows="8" maxlength="20000" />
        </label>

        <label class="field">
          <span>触发</span>
          <select v-model="form.trigger_type">
            <option value="keyword">关键词</option>
            <option value="regex">正则</option>
            <option value="always">常驻</option>
          </select>
        </label>

        <label v-if="form.trigger_type === 'keyword'" class="field">
          <span>关键词</span>
          <input v-model="keysText" type="text" />
        </label>

        <label v-if="form.trigger_type === 'regex'" class="field">
          <span>正则</span>
          <input v-model="form.regex_pattern" type="text" maxlength="1000" />
        </label>

        <div class="field-grid">
          <label class="field">
            <span>优先级</span>
            <input v-model.number="form.priority" type="number" min="0" max="100" />
          </label>

          <label class="field">
            <span>预算</span>
            <input v-model.number="form.token_budget" type="number" min="1" max="2000" />
          </label>
        </div>

        <label class="switch-row">
          <input v-model="form.enabled" type="checkbox" />
          <span>启用条目</span>
        </label>

        <div class="form-actions">
          <button class="ghost-btn" type="button" :disabled="saving" @click="startCreate">
            重置
          </button>
          <button class="primary-btn" type="submit" :disabled="saving">
            <Select class="icon" />
            <span>{{ saving ? '保存中...' : '保存' }}</span>
          </button>
        </div>
      </form>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Delete, Hide, Plus, Refresh, Select, View } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'

import type { LorebookEntry } from '@renderer/types/lorebookServiceType'
import { LOREBOOK_TRIGGER_TYPE_LABELS as triggerTypeLabels } from '@renderer/views/Contacts/features/lorebook/rules'
import { useLorebookEditor } from '@renderer/views/Contacts/features/lorebook/useLorebookEditor'

interface Props {
  characterId: number
}

const props = defineProps<Props>()

async function confirmRemoveEntry(entry: LorebookEntry): Promise<void> {
  try {
    await ElMessageBox.confirm(`删除「${entry.title}」？`, '删除世界观', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning'
    })
  } catch {
    return
  }
  await removeEntry(entry)
}

const {
  editingId,
  errorMessage,
  form,
  keysText,
  loadEntries,
  loading,
  previewEntries,
  previewing,
  previewMessage,
  previewText,
  removeEntry,
  runPreview,
  saveEntry,
  saving,
  selectedEntry,
  selectEntry,
  sortedEntries,
  startCreate,
  toggleEntry
} = useLorebookEditor(() => props.characterId, {
  notifyError: (message) => ElMessage.error(message),
  notifySuccess: (message) => ElMessage.success(message)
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

.card-header,
.header-actions,
.entry-title,
.entry-meta,
.entry-actions,
.editor-header,
.form-actions,
.preview-header,
.preview-title,
.switch-row {
  display: flex;
  align-items: center;
}

.card-header {
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--em-border);
}

.card h2,
.editor h3 {
  margin: 0;
  color: var(--em-text);
}

.card h2 {
  font-size: 18px;
}

.editor h3 {
  font-size: 15px;
}

.subtitle {
  margin: 4px 0 0;
  color: var(--em-muted);
  font-size: 13px;
}

.header-actions {
  gap: 8px;
}

.icon {
  width: 15px;
  height: 15px;
}

.icon-btn,
.icon-action {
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

.icon-btn:not(:disabled):hover,
.icon-action:not(:disabled):hover {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
}

.icon-btn {
  width: 34px;
  height: 34px;
}

.icon-action {
  width: 30px;
  height: 30px;
}

.icon-action.danger {
  color: var(--em-danger);
  border-color: var(--em-danger-border);
}

.icon-action.danger:not(:disabled):hover {
  background: var(--em-danger-soft);
  border-color: var(--em-danger-border);
}

.primary-btn,
.ghost-btn,
.text-btn {
  border: 1px solid transparent;
  border-radius: 8px;
  height: 34px;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.primary-btn {
  padding: 0 12px;
  background: var(--em-accent);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 700;
}

.ghost-btn {
  padding: 0 12px;
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
  font-weight: 700;
}

.ghost-btn:not(:disabled):hover {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.text-btn {
  padding: 0 8px;
  background: transparent;
  color: var(--em-accent-strong);
}

.lorebook-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 12px;
  align-items: start;
}

.preview-panel {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.92);
  padding: 12px;
  margin-bottom: 12px;
  display: grid;
  gap: 8px;
}

.preview-header {
  align-items: flex-end;
  gap: 8px;
}

.preview-header .field {
  flex: 1;
}

.preview-results {
  display: grid;
  gap: 8px;
}

.preview-row {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  padding: 10px;
}

.preview-title {
  justify-content: space-between;
  gap: 8px;
}

.preview-title strong {
  min-width: 0;
  color: var(--em-text);
  font-size: 13px;
}

.preview-title span {
  color: var(--em-muted);
  font-size: 12px;
}

.entry-list {
  display: grid;
  gap: 10px;
}

.entry-row {
  min-width: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  padding: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  cursor: pointer;
  background: var(--em-panel);
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease;
}

.entry-row:hover {
  border-color: rgba(82, 119, 255, 0.24);
}

.entry-row.active {
  border-color: rgba(82, 119, 255, 0.42);
  background: var(--em-accent-soft);
}

.entry-row.disabled {
  background: var(--em-panel-soft);
}

.entry-main {
  min-width: 0;
}

.entry-title {
  gap: 8px;
}

.entry-title strong {
  min-width: 0;
  color: var(--em-text);
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status {
  flex: 0 0 auto;
  border-radius: 999px;
  background: var(--em-pink-soft);
  color: var(--em-pink-strong);
  font-size: 12px;
  padding: 2px 7px;
}

.status.off {
  background: var(--em-panel-soft);
  color: var(--em-muted);
}

.entry-row p,
.preview-row p {
  margin: 6px 0 0;
  color: var(--em-text-soft);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.entry-meta {
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
  color: var(--em-muted);
  font-size: 12px;
}

.key-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.key-list span {
  border-radius: 999px;
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  font-size: 12px;
  padding: 3px 8px;
}

.entry-actions {
  align-self: start;
  gap: 6px;
}

.editor {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  padding: 12px;
  display: grid;
  gap: 10px;
  background: rgba(255, 255, 255, 0.92);
}

.editor-header {
  justify-content: space-between;
  gap: 8px;
}

.field,
.switch-row {
  display: grid;
  gap: 5px;
  min-width: 0;
}

.field span,
.switch-row span {
  color: var(--em-text-soft);
  font-size: 12px;
  font-weight: 700;
}

.field input,
.field textarea,
.field select {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-text);
  font-size: 13px;
  outline: none;
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.field input:focus,
.field textarea:focus,
.field select:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.field input,
.field select {
  height: 34px;
  padding: 0 9px;
}

.field textarea {
  min-height: 140px;
  resize: vertical;
  padding: 8px 9px;
  line-height: 1.5;
}

.field-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.switch-row {
  grid-template-columns: auto 1fr;
  align-items: center;
}

.switch-row input {
  width: 16px;
  height: 16px;
}

.form-actions {
  justify-content: flex-end;
  gap: 8px;
}

.state {
  margin: 10px 0 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  color: var(--em-muted);
  padding: 9px 10px;
  font-size: 12px;
  line-height: 1.45;
}

.state.error {
  color: var(--em-danger);
  background: var(--em-danger-soft);
  border-color: var(--em-danger-border);
}

.card > .state {
  margin-bottom: 12px;
}

button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 920px) {
  .lorebook-layout {
    grid-template-columns: 1fr;
  }
}
</style>
