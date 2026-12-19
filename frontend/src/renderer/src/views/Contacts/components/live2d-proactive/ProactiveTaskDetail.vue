<template>
  <section class="task-detail">
    <template v-if="summary">
      <DebugDetailTabs v-model:active="activeDetail" :tabs="detailTabs" />

      <StateBlock
        v-if="loading"
        title="正在加载主动任务"
        description="正在读取模型输入输出和原始调试数据。"
        tone="loading"
        compact
      />
      <StateBlock
        v-else-if="error"
        title="加载主动任务失败"
        :description="error"
        tone="danger"
        compact
      />

      <template v-else-if="task">
        <section v-if="task.skip_reason || task.last_error_message" class="panel audit-panel">
          <div class="section-title">
            <strong>{{ task.skip_reason ? '抑制 / 跳过审计' : '失败信息' }}</strong>
            <span>{{ task.status }}</span>
          </div>
          <p v-if="task.skip_reason" class="visible-text">
            skip_reason: <code>{{ task.skip_reason }}</code>
            <template v-if="typeof task.skip_similarity === 'number'">
              · 相似度: <strong>{{ (task.skip_similarity * 100).toFixed(1) }}%</strong>
            </template>
            <template v-if="task.skip_matched_merge_history_id != null">
              · 匹配历史 ID: <code>#{{ task.skip_matched_merge_history_id }}</code>
            </template>
          </p>
          <p v-if="task.last_error_message" class="visible-text">
            {{ task.last_error_type || 'ERROR' }}: {{ task.last_error_message }}
          </p>
        </section>

        <section v-if="activeDetail === 'model'" class="panel model-panel em-panel-enter">
          <div class="model-column">
            <div class="section-title">
              <strong>最终 Prompt</strong>
              <span>{{ task.prompt_report?.prompt_messages.length || 0 }} messages</span>
            </div>
            <div v-if="task.prompt_report?.prompt_messages.length" class="message-list">
              <article
                v-for="(message, index) in task.prompt_report.prompt_messages"
                :key="`${message.index ?? index}:${message.role}`"
                class="message-item"
              >
                <div class="message-header">
                  <strong>{{ roleLabel(message.role) }}</strong>
                  <span>{{ message.tokens ?? '-' }} tokens</span>
                </div>
                <pre>{{ messageContent(message.content) }}</pre>
              </article>
            </div>
            <StateBlock v-else title="没有 Prompt 快照" compact />
          </div>

          <div class="model-column">
            <div class="section-title">
              <strong>模型输出</strong>
              <span>{{
                task.llm_output?.response_type || task.prompt_report?.model_name || '-'
              }}</span>
            </div>
            <template v-if="task.llm_output">
              <h4>可见文本</h4>
              <p class="visible-text">{{ task.llm_output.visible_text || '-' }}</p>
              <h4>原始输出</h4>
              <pre>{{ task.llm_output.raw_text || '-' }}</pre>
              <template v-if="task.llm_output.parsed_json">
                <h4>解析 JSON</h4>
                <pre>{{ stringify(task.llm_output.parsed_json) }}</pre>
              </template>
            </template>
            <StateBlock v-else title="没有模型输出" compact />
          </div>
        </section>

        <section v-if="activeDetail === 'raw'" class="panel raw-panel em-panel-enter">
          <div class="section-title">
            <strong>任务原始数据</strong>
            <span>{{ task.task_id }}</span>
          </div>
          <pre>{{ stringify(task) }}</pre>
        </section>
      </template>

      <StateBlock
        v-else
        title="没有任务详情"
        description="当前记录没有可展示的模型或原始调试数据。"
        compact
      />
    </template>

    <StateBlock
      v-else
      title="选择主动任务"
      description="从左侧选择一条记录查看模型输入输出和原始数据。"
    />
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import StateBlock from '@renderer/components/StateBlock.vue'
import DebugDetailTabs from '@renderer/views/Contacts/components/DebugDetailTabs.vue'
import type {
  Live2DProactiveTaskDebug,
  Live2DProactiveTaskSummaryDebug
} from '@renderer/types/debugServiceType'

import { messageContent, roleLabel, stringify } from './presentation'

interface Props {
  summary: Live2DProactiveTaskSummaryDebug | null
  task: Live2DProactiveTaskDebug | null
  loading: boolean
  error: string
}

defineProps<Props>()

const activeDetail = ref('model')
const detailTabs = [
  { id: 'model', label: '模型' },
  { id: 'raw', label: '原始数据' }
]
</script>

<style scoped>
.task-detail {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 12px;
  align-content: start;
}

.panel {
  min-width: 0;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  padding: 14px;
}

.model-panel {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.model-column {
  min-width: 0;
}

.section-title,
.message-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.section-title {
  margin-bottom: 12px;
}

.section-title span,
.message-header span {
  color: var(--em-muted);
  font-size: 11px;
}

.message-list {
  display: grid;
  gap: 10px;
}

.message-item {
  min-width: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  overflow: hidden;
}

.message-header {
  padding: 8px 10px;
  background: var(--em-panel-soft);
}

h4 {
  margin: 14px 0 7px;
  color: var(--em-text-soft);
  font-size: 12px;
}

.visible-text {
  margin: 0;
  color: var(--em-text);
  line-height: 1.65;
  white-space: pre-wrap;
}

pre {
  max-height: 420px;
  margin: 0;
  overflow: auto;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  padding: 10px;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.message-item pre {
  border: 0;
  border-radius: 0;
}

.raw-panel > pre {
  max-height: 620px;
}

@media (max-width: 980px) {
  .model-panel {
    grid-template-columns: 1fr;
  }
}
</style>
