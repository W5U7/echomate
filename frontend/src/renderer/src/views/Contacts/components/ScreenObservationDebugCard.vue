<template>
  <section class="screen-debug">
    <header class="screen-debug-header">
      <div>
        <h2>屏幕观察</h2>
        <p class="subtitle">检查截图、识别结果和模型原始响应。</p>
      </div>
      <div class="header-actions">
        <button
          class="action-btn danger"
          type="button"
          :disabled="!selectedIds.size || deleting"
          @click="deleteSelectedReports"
        >
          <Delete class="icon" />
          删除选中原图
        </button>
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
          <label class="report-checkbox" :title="deleteDisabledReason(report)">
            <input
              type="checkbox"
              :checked="selectedIds.has(report.observation_id)"
              :disabled="!canDeleteReport(report) || deleting"
              @change="toggleSelection(report)"
            />
          </label>
          <button class="report-select" type="button" @click="selectReport(report)">
            <strong>{{ report.activity || report.status }}</strong>
            <span>{{ report.observation_id.slice(0, 8) }}</span>
            <small>{{ formatDate(report.created_at) }}</small>
            <small v-if="!report.image_available" class="image-missing">原图已删除</small>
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
              <span>连续相似</span>
              <strong>{{ selectedReport.similar_streak ?? '-' }}</strong>
            </div>
            <div>
              <span>耗时</span>
              <strong>{{ selectedReport.latency_ms ?? '-' }} ms</strong>
            </div>
          </div>

          <DebugDetailTabs v-model:active="activeDetail" :tabs="detailTabs" />

          <section v-if="activeDetail === 'overview'" class="panel media-panel">
            <div v-if="previewUrl" class="image-preview" title="点击查看大图">
              <ElImage
                class="screen-image"
                :src="previewUrl"
                :preview-src-list="[previewUrl]"
                :initial-index="0"
                fit="contain"
                alt="屏幕观察原图"
                hide-on-click-modal
                preview-teleported
              />
              <span class="image-preview-hint" aria-hidden="true">
                <ZoomIn class="hint-icon" />
                查看大图
              </span>
            </div>
            <div v-else class="image-placeholder">
              {{ selectedReport.image_available ? '原图暂不可预览' : '原图已删除' }}
            </div>
            <div>
              <h3>识别结果</h3>
              <p>{{ selectedReport.summary || selectedReport.error_message || '暂无摘要' }}</p>
              <div class="meta-grid">
                <span>model: {{ selectedReport.model_name }}</span>
                <span
                  >size: {{ selectedReport.width || '-' }} x
                  {{ selectedReport.height || '-' }}</span
                >
                <span>captured: {{ formatDate(selectedReport.captured_at) }}</span>
              </div>
              <button
                class="action-btn danger detail-delete"
                type="button"
                :disabled="!canDeleteReport(selectedReport) || deleting"
                :title="deleteDisabledReason(selectedReport)"
                @click="deleteReports([selectedReport.observation_id])"
              >
                <Delete class="icon" />
                删除这张原图
              </button>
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
                <span>直接前驱 dHash 相似度</span>
                <strong>{{ formatRatio(selectedReport.hash_similarity) }}</strong>
              </div>
              <div>
                <span>直接前驱像素变化率</span>
                <strong>{{ formatRatio(selectedReport.changed_pixel_ratio) }}</strong>
              </div>
              <div>
                <span>指标锚点 dHash 相似度</span>
                <strong>{{ formatRatio(selectedReport.anchor_hash_similarity) }}</strong>
              </div>
              <div>
                <span>指标锚点像素变化率</span>
                <strong>{{ formatRatio(selectedReport.anchor_changed_pixel_ratio) }}</strong>
              </div>
              <div>
                <span>语义复用次数</span>
                <strong>{{ selectedReport.semantic_reuse_count ?? '-' }}</strong>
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
              <span>
                metric anchor:
                <code>{{ selectedReport.comparison_anchor_observation_id || '-' }}</code>
              </span>
              <span>
                provider reference:
                <code>{{ selectedReport.provider_reference_observation_id || '-' }}</code>
              </span>
              <span>
                next anchor:
                <code>{{ selectedReport.semantic_anchor_observation_id || '-' }}</code>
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
          description="从左侧列表选择一条记录查看截图、识别结果和模型原始响应。"
        />
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Delete, Refresh, ZoomIn } from '@element-plus/icons-vue'
import { ElImage, ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/image/style/css'
import 'element-plus/es/components/image-viewer/style/css'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'

import {
  deleteScreenObservationImages,
  getCharacterScreenObservationDebugReports
} from '@renderer/services/debugService'
import StateBlock from '@renderer/components/StateBlock.vue'
import DebugDetailTabs from '@renderer/views/Contacts/components/DebugDetailTabs.vue'
import type { ScreenObservationDebugReport } from '@renderer/types/debugServiceType'
import { getErrorMessage, resolveMediaUrl } from '@renderer/utils'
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
const selectedIds = ref<Set<string>>(new Set())
const deleting = ref(false)
const errorMessage = ref('')
const PAGE_SIZE = 20
let listEpoch = 0
let disposed = false

const previewUrl = computed(() =>
  selectedReport.value?.image_available ? resolveMediaUrl(selectedReport.value.file_url) : ''
)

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
    selectedIds.value = new Set()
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

function canDeleteReport(report: ScreenObservationDebugReport): boolean {
  return (
    report.image_available &&
    (report.status === 'success' || report.status === 'failed' || report.status === 'superseded')
  )
}

function deleteDisabledReason(report: ScreenObservationDebugReport): string {
  if (!report.image_available) return '原图已经删除'
  if (report.status === 'uploaded' || report.status === 'analyzing') return '分析完成后可以删除原图'
  return ''
}

function toggleSelection(report: ScreenObservationDebugReport): void {
  const next = new Set(selectedIds.value)
  if (next.has(report.observation_id)) next.delete(report.observation_id)
  else next.add(report.observation_id)
  selectedIds.value = next
}

async function deleteSelectedReports(): Promise<void> {
  await deleteReports([...selectedIds.value])
}

async function deleteReports(observationIds: string[]): Promise<void> {
  if (!observationIds.length || deleting.value) return
  try {
    await ElMessageBox.confirm(
      `确定删除选中的 ${observationIds.length} 张截图原图？分析结果和主动消息记录会继续保留。`,
      '删除截图原图',
      {
        confirmButtonText: '删除原图',
        cancelButtonText: '取消',
        type: 'warning'
      }
    )
  } catch {
    return
  }

  deleting.value = true
  try {
    const results = await deleteScreenObservationImages(observationIds)
    const removedIds = new Set(
      results.filter((result) => !result.error_code).map((result) => result.observation_id)
    )
    reports.value = reports.value.map((report) =>
      removedIds.has(report.observation_id)
        ? { ...report, image_available: false, file_url: null }
        : report
    )
    if (selectedReport.value && removedIds.has(selectedReport.value.observation_id)) {
      selectedReport.value =
        reports.value.find(
          (report) => report.observation_id === selectedReport.value?.observation_id
        ) ?? null
    }
    selectedIds.value = new Set(
      [...selectedIds.value].filter((observationId) => !removedIds.has(observationId))
    )
    const failedCount = results.length - removedIds.size
    if (failedCount) ElMessage.warning(`${removedIds.size} 张已处理，${failedCount} 张未能删除`)
    else ElMessage.success(`${removedIds.size} 张截图原图已删除`)
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '删除截图原图失败'))
  } finally {
    deleting.value = false
  }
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
    selectedIds.value = new Set()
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

.state {
  margin: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-muted);
  padding: 9px 10px;
  font-size: 12px;
  line-height: 1.45;
}

.state.error,
.failed {
  color: var(--em-danger);
}

.state.error {
  background: var(--em-danger-soft);
  border-color: var(--em-danger-border);
}

.report-list > .state {
  text-align: center;
}

.screen-debug > .state {
  margin-bottom: 12px;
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

.header-actions,
.action-btn {
  display: inline-flex;
  align-items: center;
}

.header-actions {
  gap: 8px;
}

.action-btn {
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 7px 10px;
  cursor: pointer;
}

.action-btn.danger {
  border-color: rgba(224, 93, 75, 0.32);
  color: var(--em-danger);
}

.action-btn:disabled,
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
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  align-items: center;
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

.report-checkbox {
  display: flex;
  align-self: stretch;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.report-checkbox input {
  margin: 0;
}

.report-select {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: inherit;
  padding: 10px 10px 10px 4px;
  text-align: left;
  cursor: pointer;
}

.image-missing {
  color: var(--em-danger) !important;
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

.media-panel {
  display: grid;
  grid-template-columns: minmax(180px, 280px) 1fr;
  gap: 12px;
}

.image-preview {
  position: relative;
  min-width: 0;
  max-height: 180px;
  overflow: hidden;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  cursor: zoom-in;
}

.screen-image {
  width: 100%;
  height: 100%;
  min-height: 160px;
  max-height: 180px;
  display: block;
}

.screen-image :deep(.el-image__inner) {
  cursor: zoom-in;
}

.image-preview-hint {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 999px;
  background: rgba(16, 21, 34, 0.74);
  color: #ffffff;
  padding: 5px 8px;
  font-size: 11px;
  line-height: 1;
  pointer-events: none;
  backdrop-filter: blur(5px);
}

.hint-icon {
  width: 13px;
  height: 13px;
}

.image-placeholder {
  min-height: 160px;
  border: 1px dashed var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  color: var(--em-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  text-align: center;
}

.detail-delete {
  margin-top: 12px;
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
  .media-panel,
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
