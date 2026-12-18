<template>
  <section class="screen-debug">
    <header class="screen-debug-header">
      <div>
        <h2>屏幕观察</h2>
        <p class="subtitle">检查 VLM 识别摘要、变化指标和模型原始响应（图像纯内存零落盘）。</p>
      </div>
      <div class="header-actions">
        <button
          class="icon-btn"
          type="button"
          title="刷新"
          :disabled="loadingList"
          @click="loadReports"
        >
          <Refresh class="icon" />
        </button>
      </div>
    </header>

    <StateBlock
      v-if="errorMessage"
      class="debug-state"
      title="加载屏幕观察记录失败"
      :description="errorMessage"
      tone="danger"
      compact
    />
    <StateBlock
      v-else-if="loadingList"
      class="debug-state"
      title="正在加载屏幕观察记录"
      tone="loading"
      compact
    />

    <div class="debug-layout">
      <aside class="report-list">
        <div
          v-for="report in reports"
          :key="report.id"
          class="report-row"
          :class="{ active: report.observation_id === selectedReport?.observation_id }"
        >
          <button class="report-select" type="button" @click="selectReport(report)">
            <strong>{{ report.activity || report.action || report.status }}</strong>
            <span>{{ report.observation_id.slice(0, 8) }}</span>
            <small>{{ formatDate(report.created_at) }}</small>
          </button>
        </div>
        <button
          v-if="hasMore && reports.length"
          class="load-more"
          type="button"
          :disabled="loadingMore"
          @click="loadMoreReports"
        >
          {{ loadingMore ? '正在加载...' : '加载更多' }}
        </button>
        <StateBlock
          v-if="!loadingList && !reports.length"
          title="暂无屏幕观察记录"
          description="触发一次屏幕观察后会在这里显示识图记录。"
          compact
        />
      </aside>

      <section class="debug-detail">
        <template v-if="selectedReport">
          <div class="summary-grid">
            <div>
              <span>状态</span>
              <strong :class="{ failed: selectedReport.status === 'failed' }">{{
                selectedReport.status
              }}</strong>
            </div>
            <div>
              <span>动作</span>
              <strong>{{ selectedReport.action || '-' }}</strong>
            </div>
            <div>
              <span>活动</span>
              <strong>{{ selectedReport.activity || '-' }}</strong>
            </div>
            <div>
              <span>置信度</span>
              <strong>{{ selectedReport.confidence ?? '-' }}</strong>
            </div>
            <div>
              <span>变化等级</span>
              <strong>{{ selectedReport.change_level || '-' }}</strong>
            </div>
            <div>
              <span>是否评论</span>
              <strong>{{ formatBoolean(selectedReport.should_comment) }}</strong>
            </div>
            <div>
              <span>耗时</span>
              <strong>{{ selectedReport.latency_ms ?? '-' }} ms</strong>
            </div>
          </div>

          <DebugDetailTabs v-model:active="activeDetail" :tabs="detailTabs" />

          <section v-if="activeDetail === 'overview'" class="panel">
            <h3>识别结果</h3>
            <p>{{ selectedReport.summary || selectedReport.error_message || '暂无摘要' }}</p>
            <div class="meta-grid">
              <span>model: {{ selectedReport.model_name }}</span>
              <span>app: {{ selectedReport.app_name || selectedReport.source_name || '-' }}</span>
              <span>category: {{ selectedReport.app_category || '-' }}</span>
              <span>topic: {{ selectedReport.topic_tag || '-' }}</span>
              <span v-if="typeof selectedReport.response_json?.skip_reason === 'string'">
                skip_reason: {{ selectedReport.response_json.skip_reason }}
              </span>
              <span
                >size: {{ selectedReport.width || '-' }} x {{ selectedReport.height || '-' }}</span
              >
              <span>captured: {{ formatDate(selectedReport.captured_at) }}</span>
            </div>
          </section>

          <section
            v-if="
              activeDetail === 'overview' &&
              (selectedReport.visual_evidence || selectedReport.compact_text)
            "
            class="panel two-col"
          >
            <div>
              <h3>视觉证据</h3>
              <p class="visible-text">{{ selectedReport.visual_evidence || '-' }}</p>
            </div>
            <div>
              <h3>压缩气泡</h3>
              <p class="visible-text">{{ selectedReport.compact_text || '-' }}</p>
            </div>
          </section>

          <section v-if="activeDetail === 'overview'" class="panel">
            <h3>连续差异</h3>
            <div class="comparison-grid">
              <div>
                <span>分析模式</span>
                <strong>{{ selectedReport.analysis_mode || '-' }}</strong>
              </div>
              <div>
                <span>dHash 相似度</span>
                <strong>{{ formatRatio(selectedReport.hash_similarity) }}</strong>
              </div>
              <div>
                <span>像素变化率</span>
                <strong>{{ formatRatio(selectedReport.changed_pixel_ratio) }}</strong>
              </div>
              <div>
                <span>局部最大块变化</span>
                <strong>{{ formatRatio(selectedReport.max_block_changed_ratio) }}</strong>
              </div>
              <div>
                <span>端侧连续抑制</span>
                <strong>{{ selectedReport.local_suppressed_count ?? 0 }}</strong>
              </div>
            </div>
            <p class="visible-text comparison-summary">
              {{ selectedReport.change_summary || '暂无变化摘要' }}
            </p>
            <div class="reference-list">
              <span>
                reference:
                <code>{{ selectedReport.reference_observation_id || '-' }}</code>
              </span>
            </div>
          </section>

          <section v-if="activeDetail === 'overview'" class="panel">
            <h3>建议话题</h3>
            <p class="visible-text">{{ selectedReport.suggested_topic || '-' }}</p>
          </section>

          <section v-if="activeDetail === 'raw'" class="panel two-col">
            <div>
              <h3>请求数据</h3>
              <pre>{{ stringify(selectedReport.request_json) }}</pre>
            </div>
            <div>
              <h3>解析结果</h3>
              <pre>{{ stringify(selectedReport.parsed_json) }}</pre>
            </div>
          </section>

          <section v-if="activeDetail === 'raw'" class="panel">
            <h3>原始文本</h3>
            <pre>{{ selectedReport.raw_text || '-' }}</pre>
          </section>
        </template>

        <StateBlock
          v-else
          title="选择屏幕观察记录"
          description="从左侧列表选择一条记录查看识别摘要、变化指标和模型原始响应。"
        />
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Refresh } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import { getCharacterScreenObservationDebugReports } from '@renderer/services/debugService'
import StateBlock from '@renderer/components/StateBlock.vue'
import DebugDetailTabs from '@renderer/views/Contacts/components/DebugDetailTabs.vue'
import type { ScreenObservationDebugReport } from '@renderer/types/debugServiceType'
import { getErrorMessage } from '@renderer/utils'
import { formatDebugDateTime as formatDate } from '@renderer/utils/debugDateTime'

interface Props {
  characterId: number
}

const props = defineProps<Props>()

const activeDetail = ref('overview')
const detailTabs = [
  { id: 'overview', label: '概览' },
  { id: 'raw', label: '原始数据' }
]

const reports = ref<ScreenObservationDebugReport[]>([])
const selectedReport = ref<ScreenObservationDebugReport | null>(null)
const loadingList = ref(false)
const loadingMore = ref(false)
const hasMore = ref(false)
const errorMessage = ref('')
const PAGE_SIZE = 20
let listEpoch = 0
let disposed = false

async function loadReports(): Promise<void> {
  const requestedCharacterId = props.characterId
  if (!requestedCharacterId || Number.isNaN(requestedCharacterId)) {
    errorMessage.value = '无效的伙伴 ID'
    return
  }

  const epoch = ++listEpoch
  loadingList.value = true
  errorMessage.value = ''
  try {
    const currentObservationId = selectedReport.value?.observation_id
    const page = await getCharacterScreenObservationDebugReports(requestedCharacterId, {
      limit: PAGE_SIZE
    })
    if (disposed || epoch !== listEpoch || requestedCharacterId !== props.characterId) return
    reports.value = page
    hasMore.value = page.length === PAGE_SIZE
    selectedReport.value =
      page.find((report) => report.observation_id === currentObservationId) ?? page[0] ?? null
  } catch (error) {
    if (disposed || epoch !== listEpoch) return
    errorMessage.value = getErrorMessage(error, '加载屏幕观察调试记录失败')
    ElMessage.error(errorMessage.value)
  } finally {
    if (!disposed && epoch === listEpoch) {
      loadingList.value = false
    }
  }
}

async function loadMoreReports(): Promise<void> {
  const requestedCharacterId = props.characterId
  const beforeId = reports.value.at(-1)?.id
  if (!beforeId || loadingMore.value) return

  const epoch = listEpoch
  loadingMore.value = true
  try {
    const page = await getCharacterScreenObservationDebugReports(requestedCharacterId, {
      limit: PAGE_SIZE,
      beforeId
    })
    if (disposed || epoch !== listEpoch || requestedCharacterId !== props.characterId) return
    reports.value.push(...page)
    hasMore.value = page.length === PAGE_SIZE
  } catch (error) {
    if (disposed || epoch !== listEpoch) return
    ElMessage.error(getErrorMessage(error, '加载更多屏幕观察记录失败'))
  } finally {
    if (!disposed && epoch === listEpoch) {
      loadingMore.value = false
    }
  }
}

function selectReport(report: ScreenObservationDebugReport): void {
  selectedReport.value = report
}

function stringify(value: unknown): string {
  if (value === null || value === undefined) return '-'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function formatRatio(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : '-'
}

function formatBoolean(value: boolean | null | undefined): string {
  if (value === true) return '是'
  if (value === false) return '否'
  return '-'
}

watch(
  () => props.characterId,
  () => {
    listEpoch += 1
    reports.value = []
    selectedReport.value = null
    hasMore.value = false
    loadingMore.value = false
    void loadReports()
  }
)

onMounted(() => {
  void loadReports()
})

onBeforeUnmount(() => {
  disposed = true
  listEpoch += 1
})
</script>

<style scoped>
.screen-debug {
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 0;
}

.screen-debug-header,
.debug-layout,
.summary-grid,
.meta-grid {
  display: flex;
}

.screen-debug-header {
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--em-border);
}

.screen-debug h2,
.panel h3 {
  margin: 0;
  color: var(--em-text);
}

.screen-debug h2 {
  font-size: 18px;
}

.subtitle {
  margin: 6px 0 0;
  color: var(--em-muted);
  font-size: 13px;
}

.failed {
  color: var(--em-danger);
}

.debug-state {
  margin-bottom: 12px;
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
}

.header-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.icon-btn:disabled,
.load-more:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.icon {
  width: 16px;
  height: 16px;
}

.debug-layout {
  align-items: stretch;
  gap: 12px;
  min-height: 420px;
}

.report-list {
  width: 230px;
  flex: 0 0 230px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 560px;
  overflow: auto;
  scrollbar-gutter: stable;
  padding-right: 2px;
}

.report-row {
  flex: 0 0 auto;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-text);
  overflow: hidden;
}

.report-row.active {
  border-color: rgba(82, 119, 255, 0.34);
  box-shadow: inset 3px 0 0 var(--em-accent);
  background: var(--em-accent-soft);
}

.report-row strong,
.report-row span,
.report-row small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.report-select {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: inherit;
  padding: 10px;
  text-align: left;
  cursor: pointer;
}

.load-more {
  flex: 0 0 auto;
  border: 1px dashed var(--em-border);
  border-radius: 8px;
  background: transparent;
  color: var(--em-accent-strong);
  padding: 8px 10px;
  cursor: pointer;
}

.report-row span,
.report-row small {
  margin-top: 4px;
  color: var(--em-muted);
  font-size: 12px;
}

.debug-detail {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 12px;
  align-content: start;
}

.summary-grid,
.meta-grid,
.comparison-grid,
.reference-list {
  flex-wrap: wrap;
  gap: 8px;
}

.meta-grid {
  margin-top: 10px;
}

.comparison-grid,
.reference-list {
  display: flex;
}

.summary-grid > div,
.meta-grid span {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  padding: 8px 10px;
}

.summary-grid > div {
  min-width: 130px;
}

.summary-grid span {
  display: block;
  color: var(--em-muted);
  font-size: 11px;
}

.summary-grid strong {
  display: block;
  margin-top: 4px;
  color: var(--em-text);
}

.comparison-grid {
  margin-top: 10px;
}

.comparison-grid > div {
  min-width: 150px;
  flex: 1 1 150px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  padding: 8px 10px;
}

.comparison-grid span,
.reference-list span {
  color: var(--em-muted);
  font-size: 11px;
}

.comparison-grid strong {
  display: block;
  margin-top: 4px;
  color: var(--em-text);
}

.comparison-summary {
  padding-top: 10px;
  border-top: 1px solid var(--em-border);
}

.reference-list {
  margin-top: 10px;
  flex-direction: column;
}

.reference-list code {
  color: var(--em-text-soft);
  overflow-wrap: anywhere;
}

.panel {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  padding: 12px;
  min-width: 0;
}

.visible-text,
.panel p {
  margin: 8px 0 0;
  color: var(--em-text-soft);
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.two-col {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
}

pre {
  margin: 8px 0 0;
  max-height: 260px;
  overflow: auto;
  border-radius: 8px;
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  padding: 10px;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

@media (max-width: 980px) {
  .debug-layout,
  .two-col {
    grid-template-columns: 1fr;
  }

  .debug-layout {
    display: grid;
  }

  .report-list {
    width: auto;
    flex: none;
  }
}
</style>
