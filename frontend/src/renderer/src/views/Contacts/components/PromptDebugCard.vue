<template>
  <section class="card">
    <header class="card-header">
      <div>
        <h2>Prompt 与模型</h2>
        <p class="subtitle">检查上下文组装、Token 用量和模型原始输出。</p>
      </div>
      <button
        class="icon-btn"
        type="button"
        title="刷新"
        :disabled="loadingList"
        @click="loadReports"
      >
        <Refresh class="icon" />
      </button>
    </header>

    <div class="trace-search">
      <input
        v-model="traceInput"
        type="text"
        placeholder="输入 trace_id 精确查询"
        @keydown.enter.prevent="loadByTraceInput"
      />
      <button class="primary-btn" type="button" :disabled="loadingDetail" @click="loadByTraceInput">
        查询
      </button>
    </div>

    <StateBlock
      v-if="errorMessage"
      class="debug-state"
      title="加载调试记录失败"
      :description="errorMessage"
      tone="danger"
      compact
    />
    <StateBlock
      v-else-if="loadingList"
      class="debug-state"
      title="正在加载调试记录"
      tone="loading"
      compact
    />

    <div class="debug-layout">
      <aside class="report-list">
        <button
          v-for="report in reports"
          :key="report.id"
          class="report-row"
          :class="{ active: report.trace_id === selectedTraceId }"
          type="button"
          @click="selectReport(report)"
        >
          <strong>{{ report.trace_id || `report:${report.id}` }}</strong>
          <span>{{ formatDate(report.created_at) }}</span>
          <small>{{ report.total_input_tokens }} input tokens</small>
        </button>
        <StateBlock
          v-if="!loadingList && !reports.length"
          title="暂无调试记录"
          description="发送一次消息后会生成 Prompt Debug 记录。"
          compact
        />
      </aside>

      <section class="debug-detail">
        <template v-if="selectedReport">
          <div class="summary-grid">
            <div>
              <span>追踪 ID</span>
              <strong>{{ selectedReport.trace_id || '-' }}</strong>
            </div>
            <div>
              <span>模型</span>
              <strong>{{ displayModelName }}</strong>
            </div>
            <div>
              <span>输入 Token</span>
              <strong>{{ selectedReport.total_input_tokens }}</strong>
            </div>
            <div>
              <span>输出 Token</span>
              <strong>{{ selectedReport.total_output_tokens ?? '-' }}</strong>
            </div>
          </div>

          <DebugDetailTabs v-model:active="activeDetail" :tabs="detailTabs" />

          <section v-if="activeDetail === 'overview'" class="panel overview-panel">
            <div class="panel-title">
              <h3>调用概览</h3>
            </div>
            <p class="visible-text">
              {{ llmOutput?.visible_text || '模型输出尚不可用，请稍后刷新。' }}
            </p>
            <div class="overview-facts">
              <span>{{ selectedReport.prompt_messages?.length || 0 }} 条消息</span>
              <span>{{ selectedReport.included_memory_refs.length }} 条记忆</span>
              <span>{{ lorebookRefs.length }} 条世界观</span>
              <span>{{ selectedReport.recent_history_count }} 条近期历史</span>
            </div>
          </section>

          <section v-if="activeDetail === 'context'" class="panel">
            <div class="panel-title">
              <h3>最终 Prompt</h3>
              <span class="prompt-count"
                >{{ selectedReport.prompt_messages?.length || 0 }} messages</span
              >
            </div>
            <div v-if="selectedReport.prompt_messages?.length" class="prompt-message-list">
              <article
                v-for="(message, index) in selectedReport.prompt_messages"
                :key="`${message.index ?? index}:${message.role}`"
                class="prompt-message"
              >
                <div class="prompt-message-header">
                  <strong>{{ roleLabel(message.role) }}</strong>
                  <span>{{ message.tokens ?? '-' }} tokens</span>
                </div>
                <pre>{{ messageContent(message.content) }}</pre>
              </article>
            </div>
            <p v-else class="state">No prompt snapshot was saved for this report.</p>
          </section>

          <section v-if="activeDetail === 'context'" class="panel">
            <h3>Prompt 模块</h3>
            <div class="block-list">
              <div
                v-for="block in selectedReport.included_blocks"
                :key="`${block.name}:${block.role}`"
                class="block-row"
              >
                <strong>{{ block.name }}</strong>
                <span>{{ block.role || 'system' }}</span>
                <span>{{ block.tokens }} tokens</span>
              </div>
            </div>
          </section>

          <section v-if="activeDetail === 'context'" class="panel two-col">
            <div>
              <h3>注入记忆</h3>
              <div v-if="selectedReport.included_memory_refs.length" class="debug-ref-list">
                <article
                  v-for="item in selectedReport.included_memory_refs"
                  :key="`${item.memory_type}:${item.memory_id}`"
                  class="debug-ref"
                >
                  <div class="debug-ref-title">
                    <strong>{{ item.memory_type }}:{{ item.memory_id }}</strong>
                    <span>score {{ formatScore(item.score) }}</span>
                  </div>
                  <p v-if="item.content">{{ item.content }}</p>
                  <div class="debug-ref-meta">
                    <span>salience {{ formatScore(item.salience) }}</span>
                    <span>keyword {{ formatScore(item.keyword_score) }}</span>
                    <span>recency {{ formatScore(item.recency_score) }}</span>
                  </div>
                  <div v-if="item.matched_terms?.length" class="pill-list compact">
                    <span
                      v-for="term in item.matched_terms"
                      :key="`${item.memory_type}:${item.memory_id}:${term}`"
                    >
                      {{ term }}
                    </span>
                  </div>
                  <small v-if="item.reason">{{ item.reason }}</small>
                </article>
              </div>
              <p v-else class="state">无注入记忆</p>
            </div>
            <div>
              <h3>世界观条目</h3>
              <div v-if="lorebookRefs.length" class="debug-ref-list">
                <article v-for="item in lorebookRefs" :key="item.entry_id" class="debug-ref">
                  <div class="debug-ref-title">
                    <strong>#{{ item.entry_id }} {{ item.title || 'Untitled' }}</strong>
                    <span>{{ item.trigger_type }}</span>
                  </div>
                  <p v-if="item.content_preview">{{ item.content_preview }}</p>
                  <div class="debug-ref-meta">
                    <span>priority {{ item.priority ?? '-' }}</span>
                    <span>budget {{ item.token_budget ?? '-' }}</span>
                  </div>
                  <div v-if="item.matched_keys.length" class="pill-list compact">
                    <span v-for="key in item.matched_keys" :key="`${item.entry_id}:${key}`">{{
                      key
                    }}</span>
                  </div>
                </article>
              </div>
              <p v-else class="state">无触发条目</p>
            </div>
          </section>

          <section v-if="activeDetail === 'model'" class="panel">
            <div class="panel-title">
              <h3>模型输出</h3>
              <button
                class="ghost-btn"
                type="button"
                :disabled="loadingOutput || !selectedReport.trace_id"
                @click="loadOutput(selectedReport.trace_id || '')"
              >
                {{ loadingOutput ? '加载中...' : '刷新输出' }}
              </button>
            </div>

            <template v-if="llmOutput">
              <template v-if="llmOutput.token_usage">
                <h4>实际 Token</h4>
                <div class="summary-grid token-grid">
                  <div>
                    <span>输入</span>
                    <strong>{{ formatToken(llmOutput.token_usage.input_tokens) }}</strong>
                  </div>
                  <div>
                    <span>输出</span>
                    <strong>{{ formatToken(llmOutput.token_usage.output_tokens) }}</strong>
                  </div>
                  <div>
                    <span>推理</span>
                    <strong>{{ formatToken(llmOutput.token_usage.reasoning_tokens) }}</strong>
                  </div>
                  <div>
                    <span>总计</span>
                    <strong>{{ formatToken(llmOutput.token_usage.total_tokens) }}</strong>
                  </div>
                  <div>
                    <span>缓存命中</span>
                    <strong>{{ tokenCacheHit(llmOutput) }}</strong>
                  </div>
                  <div>
                    <span>缓存未命中</span>
                    <strong>{{ tokenCacheMiss(llmOutput) }}</strong>
                  </div>
                </div>
              </template>
              <h4>可见文本</h4>
              <p class="visible-text">{{ llmOutput.visible_text }}</p>
              <template v-if="llmOutput.reasoning_content">
                <h4>推理内容</h4>
                <pre class="reasoning-content">{{ llmOutput.reasoning_content }}</pre>
              </template>
              <h4>原始文本</h4>
              <pre>{{ llmOutput.raw_text }}</pre>
              <template v-if="shouldShowParsedJson(llmOutput)">
                <h4>解析结果</h4>
                <pre>{{ stringify(llmOutput.parsed_json) }}</pre>
              </template>
              <div
                v-if="hasObjectContent(providerMetadataPayload(llmOutput))"
                class="metadata-grid"
              >
                <div>
                  <h4>服务商元数据</h4>
                  <pre>{{ stringify(providerMetadataPayload(llmOutput)) }}</pre>
                </div>
              </div>
            </template>
            <p v-else class="state">{{ outputMessage }}</p>
          </section>
        </template>

        <StateBlock
          v-else
          title="选择调试记录"
          description="从左侧列表选择一条记录，或输入 trace_id 查询。"
        />
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { Refresh } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { ref } from 'vue'
import 'element-plus/es/components/message/style/css'

import StateBlock from '@renderer/components/StateBlock.vue'
import DebugDetailTabs from '@renderer/views/Contacts/components/DebugDetailTabs.vue'
import { formatDebugDateTime as formatDate } from '@renderer/utils/debugDateTime'
import {
  formatPromptScore as formatScore,
  formatPromptToken as formatToken,
  hasDebugObjectContent as hasObjectContent,
  promptMessageContent as messageContent,
  promptProviderMetadata as providerMetadataPayload,
  promptRoleLabel as roleLabel,
  promptTokenCacheHit as tokenCacheHit,
  promptTokenCacheMiss as tokenCacheMiss,
  shouldShowParsedJson,
  stringifyDebugValue as stringify
} from '@renderer/views/Contacts/features/prompt-debug/presentation'
import { usePromptDebugExplorer } from '@renderer/views/Contacts/features/prompt-debug/usePromptDebugExplorer'

interface Props {
  characterId: number
}

const props = defineProps<Props>()

const activeDetail = ref('overview')
const detailTabs = [
  { id: 'overview', label: '概览' },
  { id: 'context', label: '上下文' },
  { id: 'model', label: '模型输出' }
]

const {
  displayModelName,
  errorMessage,
  llmOutput,
  loadingDetail,
  loadingList,
  loadingOutput,
  loadByTraceInput,
  loadOutput,
  loadReports,
  lorebookRefs,
  outputMessage,
  reports,
  selectedReport,
  selectedTraceId,
  selectReport,
  traceInput
} = usePromptDebugExplorer(() => props.characterId, {
  notifyError: (message) => ElMessage.error(message)
})
</script>

<style scoped>
.card {
  height: auto;
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 0;
  box-sizing: border-box;
}

.card-header,
.trace-search,
.debug-layout,
.summary-grid,
.block-row,
.panel-title,
.output-meta {
  display: flex;
}

.card-header {
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--em-border);
}

.card h2,
.panel h3,
.panel h4 {
  margin: 0;
  color: var(--em-text);
}

.card h2 {
  font-size: 18px;
}

.panel h3 {
  font-size: 14px;
}

.panel h4 {
  margin-top: 10px;
  font-size: 12px;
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

.icon-btn,
.primary-btn,
.ghost-btn {
  border: 0;
  border-radius: 8px;
  height: 34px;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
}

.icon-btn {
  width: 34px;
  border: 1px solid var(--em-border);
  background: rgba(255, 255, 255, 0.92);
  color: var(--em-accent-strong);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.primary-btn {
  padding: 0 12px;
  background: var(--em-accent);
  color: #fff;
  font-weight: 700;
}

.ghost-btn {
  padding: 0 10px;
  border: 1px solid var(--em-border);
  background: #ffffff;
  color: var(--em-text-soft);
}

.trace-search {
  gap: 8px;
  margin-bottom: 12px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.78);
  padding: 8px;
}

.trace-search input {
  flex: 1;
  min-width: 0;
  height: 34px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  padding: 0 10px;
  color: var(--em-text);
  background: #ffffff;
}

.debug-layout {
  align-items: stretch;
  gap: 12px;
  min-height: 360px;
}

.report-list {
  width: 230px;
  flex: 0 0 230px;
  display: grid;
  align-content: start;
  gap: 8px;
  max-height: 560px;
  overflow: auto;
  padding-right: 2px;
}

.report-row {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.9);
  padding: 10px;
  text-align: left;
  cursor: pointer;
  display: grid;
  gap: 4px;
}

.report-row.active {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  box-shadow: inset 3px 0 0 var(--em-accent);
}

.report-row strong {
  color: var(--em-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.report-row span,
.report-row small,
.output-meta {
  color: var(--em-muted);
  font-size: 12px;
}

.debug-detail {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 12px;
}

.overview-panel {
  min-height: 150px;
  align-content: start;
}

.output-status {
  max-width: 52%;
  overflow: hidden;
  color: var(--em-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.overview-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.overview-facts span {
  border-radius: 999px;
  background: var(--em-panel-soft);
  color: var(--em-muted);
  padding: 4px 8px;
  font-size: 11px;
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.token-grid {
  grid-template-columns: repeat(6, minmax(0, 1fr));
  margin-bottom: 2px;
}

.summary-grid div,
.panel {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.92);
}

.summary-grid div {
  min-width: 0;
  padding: 9px;
  display: grid;
  gap: 3px;
}

.summary-grid span {
  color: var(--em-muted);
  font-size: 12px;
}

.summary-grid strong {
  min-width: 0;
  color: var(--em-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel {
  padding: 12px;
  display: grid;
  gap: 8px;
}

.two-col {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.panel-title {
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.block-list {
  display: grid;
  gap: 6px;
}

.prompt-count {
  color: var(--em-muted);
  font-size: 12px;
}

.prompt-message-list {
  display: grid;
  gap: 8px;
}

.prompt-message {
  min-width: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  overflow: hidden;
}

.prompt-message-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid var(--em-border);
  padding: 7px 8px;
  color: var(--em-muted);
  font-size: 12px;
}

.prompt-message-header strong {
  color: var(--em-text);
}

.prompt-message pre {
  border: 0;
  border-radius: 0;
  max-height: 420px;
}

.block-row {
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  padding: 7px 8px;
  color: var(--em-text-soft);
  font-size: 12px;
}

.block-row strong {
  color: var(--em-text);
}

.pill-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pill-list span {
  border-radius: 999px;
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  font-size: 12px;
  padding: 3px 8px;
}

.pill-list.compact {
  gap: 4px;
}

.pill-list.compact span {
  padding: 2px 6px;
}

.debug-ref-list {
  display: grid;
  gap: 8px;
}

.debug-ref {
  min-width: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  padding: 8px;
  display: grid;
  gap: 6px;
}

.debug-ref-title,
.debug-ref-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.debug-ref-title {
  justify-content: space-between;
}

.debug-ref-title strong {
  min-width: 0;
  color: var(--em-text);
  font-size: 12px;
}

.debug-ref-title span,
.debug-ref-meta span,
.debug-ref small {
  color: var(--em-muted);
  font-size: 12px;
}

.debug-ref p {
  margin: 0;
  color: var(--em-text-soft);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

pre,
.visible-text {
  margin: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  padding: 8px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 260px;
}

.reasoning-content {
  max-height: 420px;
}

.metadata-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.metadata-grid > div {
  min-width: 0;
  display: grid;
  gap: 8px;
}

.output-meta {
  gap: 8px;
}

.state {
  margin: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.82);
  color: var(--em-muted);
  padding: 9px 10px;
  font-size: 12px;
  line-height: 1.45;
}

.report-list > .state {
  text-align: center;
}

.card > .state {
  margin-bottom: 12px;
}

.debug-state {
  margin-bottom: 12px;
}

.state.error {
  color: var(--em-danger);
  background: #fff4f2;
  border-color: #f1c9c4;
}

button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 920px) {
  .debug-layout {
    display: grid;
  }

  .report-list {
    width: auto;
  }

  .summary-grid,
  .two-col,
  .token-grid,
  .metadata-grid {
    grid-template-columns: 1fr;
  }
}
</style>
