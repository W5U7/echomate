<template>
  <div class="usage-stack">
    <!-- Quota Warning (>=80%) / Exceeded (>=100%) Banner -->
    <div v-if="quotaBanner" class="quota-banner" :class="quotaBanner.tone" role="alert">
      <div class="quota-banner-copy">
        <Warning class="banner-icon" />
        <div>
          <strong>{{ quotaBanner.title }}</strong>
          <p>{{ quotaBanner.description }}</p>
        </div>
      </div>
      <button
        type="button"
        :class="quotaBanner.tone === 'danger' ? 'primary-button' : 'secondary-button'"
        @click="emit('navigate-ai-config')"
      >
        <Key class="button-icon" />
        {{ quotaBanner.cta }}
      </button>
    </div>

    <section class="settings-section">
      <div class="usage-header">
        <div class="section-head compact-head">
          <h2>用量统计</h2>
          <p>按本地时区实时聚合对话、屏幕观察、记忆提取与历史摘要的 Token 及调用消耗。</p>
        </div>
        <span class="tz-badge">统计时区：{{ timezoneDisplay }}</span>
      </div>

      <!-- First-Load Skeleton State -->
      <template v-if="loading && !analytics">
        <div class="kpi-grid" aria-busy="true">
          <div v-for="n in 4" :key="n" class="kpi-card skeleton-card">
            <span class="skeleton-line short"></span>
            <span class="skeleton-line tall"></span>
            <span class="skeleton-line medium"></span>
          </div>
        </div>
        <div class="skeleton-chart" aria-busy="true"></div>
      </template>

      <!-- Initial Load Error State -->
      <StateBlock
        v-else-if="errorMessage && !analytics"
        title="加载用量数据失败"
        :description="errorMessage"
        tone="danger"
      >
        <div class="state-actions">
          <button type="button" class="secondary-button" @click="fetchAnalytics">重试</button>
        </div>
      </StateBlock>

      <template v-else-if="analytics">
        <!-- 4-Column KPI Summary Strip -->
        <div class="kpi-grid">
          <article class="kpi-card">
            <span class="kpi-label">总消耗 Token</span>
            <strong
              class="kpi-value tabular"
              :title="`${formatExactNumber(analytics.kpis.total_tokens)} Tokens`"
            >
              {{ formatCompactNumber(analytics.kpis.total_tokens) }}
            </strong>
            <small class="kpi-sub tabular">
              输入 {{ formatCompactNumber(analytics.kpis.input_tokens) }} · 输出
              {{ formatCompactNumber(analytics.kpis.output_tokens) }}
              <template v-if="analytics.kpis.reasoning_tokens > 0">
                · 思考 {{ formatCompactNumber(analytics.kpis.reasoning_tokens) }}
              </template>
            </small>
          </article>

          <article class="kpi-card">
            <span class="kpi-label">总调用次数</span>
            <strong class="kpi-value tabular">
              {{ formatExactNumber(analytics.kpis.total_requests) }} 次
            </strong>
            <small class="kpi-sub tabular">
              对话 {{ purposeRequestCount('character_runtime') }} · 观察
              {{ purposeRequestCount('screen_proactive_runtime') }} · 后台
              {{
                purposeRequestCount('memory_extraction') +
                purposeRequestCount('history_conversation_summary')
              }}
            </small>
          </article>

          <article class="kpi-card">
            <template v-if="analytics.quota.has_platform_quota && analytics.quota.limit_tokens">
              <span class="kpi-label"
                >{{ analytics.quota.period_label || '本月' }}平台配额进度</span
              >
              <strong class="kpi-value tabular">
                {{ formatPercent(analytics.quota.usage_ratio || 0) }}
              </strong>
              <div class="mini-progress">
                <span
                  class="mini-progress-bar"
                  :class="{
                    warning:
                      (analytics.quota.usage_ratio || 0) >= 0.8 &&
                      (analytics.quota.usage_ratio || 0) < 1,
                    danger: (analytics.quota.usage_ratio || 0) >= 1
                  }"
                  :style="{ width: `${Math.min(100, (analytics.quota.usage_ratio || 0) * 100)}%` }"
                ></span>
              </div>
              <small class="kpi-sub tabular">
                {{ formatCompactNumber(analytics.quota.used_tokens) }} /
                {{ formatCompactNumber(analytics.quota.limit_tokens) }}
              </small>
            </template>
            <template v-else>
              <span class="kpi-label">估算参考费用</span>
              <strong class="kpi-value tabular">
                {{
                  formatUsdCurrency(
                    analytics.kpis.estimated_cost_usd,
                    analytics.kpis.estimated_cost_usd
                  )
                }}
              </strong>
              <small class="kpi-sub">
                BYOK 占比 {{ formatPercent(analytics.kpis.byok_token_ratio) }} · 费用仅供参考
              </small>
            </template>
          </article>

          <article class="kpi-card">
            <span class="kpi-label">缓存命中与来源</span>
            <strong class="kpi-value tabular">
              {{ formatPercent(analytics.kpis.cache_hit_ratio) }}
            </strong>
            <small class="kpi-sub tabular">
              缓存 {{ formatCompactNumber(analytics.kpis.cache_hit_tokens) }} · 自定义 Key
              {{ formatPercent(analytics.kpis.byok_token_ratio) }}
            </small>
          </article>
        </div>

        <!-- Toolbar -->
        <div class="usage-toolbar">
          <div class="toolbar-row">
            <div class="segmented" role="group" aria-label="时间范围">
              <button
                v-for="item in presetOptions"
                :key="item.value"
                type="button"
                class="seg-btn"
                :class="{
                  active:
                    item.value === 'custom'
                      ? customPickerOpen || preset === 'custom'
                      : !customPickerOpen && preset === item.value
                }"
                @click="selectPreset(item.value)"
              >
                {{ item.label }}
              </button>
            </div>

            <div class="segmented" role="group" aria-label="时间粒度">
              <button
                v-for="item in granularityOptions"
                :key="item.value"
                type="button"
                class="seg-btn"
                :class="{ active: granularity === item.value }"
                :disabled="item.disabled"
                :title="item.disabledReason || undefined"
                @click="selectGranularity(item.value)"
              >
                {{ item.label }}
              </button>
            </div>

            <div class="segmented" role="group" aria-label="主指标">
              <button
                v-for="item in metricOptions"
                :key="item.value"
                type="button"
                class="seg-btn"
                :class="{ active: metric === item.value }"
                @click="metric = item.value"
              >
                {{ item.label }}
              </button>
            </div>
          </div>

          <div v-if="customPickerOpen || preset === 'custom'" class="custom-range-row">
            <label class="date-field">
              <span>起始日期</span>
              <input v-model="customStart" type="date" :max="customEnd || todayIso" />
            </label>
            <label class="date-field">
              <span>结束日期</span>
              <input v-model="customEnd" type="date" :min="customStart" :max="todayIso" />
            </label>
            <button type="button" class="secondary-button compact-btn" @click="applyCustomRange">
              应用区间
            </button>
          </div>

          <div class="toolbar-row filters-row">
            <div class="filter-selects">
              <div class="filter-select-shell">
                <select v-model="sourceFilter" aria-label="按凭证来源筛选" @change="fetchAnalytics">
                  <option value="all">来源：全部</option>
                  <option value="platform">来源：平台默认额度</option>
                  <option value="byok">来源：自定义 Key</option>
                </select>
              </div>

              <div class="filter-select-shell">
                <select
                  v-model="purposeFilter"
                  aria-label="按业务场景筛选"
                  @change="fetchAnalytics"
                >
                  <option value="all">场景：全部</option>
                  <option value="character_runtime">场景：角色对话</option>
                  <option value="screen_proactive_runtime">场景：屏幕观察</option>
                  <option value="memory_extraction">场景：记忆提取</option>
                  <option value="history_conversation_summary">场景：历史摘要</option>
                </select>
              </div>

              <div class="filter-select-shell">
                <select v-model="modelFilter" aria-label="按模型筛选" @change="fetchAnalytics">
                  <option value="all">模型：全部</option>
                  <option
                    v-for="modelName in analytics.available_models"
                    :key="modelName"
                    :value="modelName"
                  >
                    {{ modelName }}
                  </option>
                </select>
              </div>
            </div>

            <div class="toolbar-right">
              <button
                v-if="drillDownReturnState"
                type="button"
                class="breadcrumb-btn"
                @click="exitDrillDown"
              >
                <ArrowLeft class="mini-icon" />
                返回上一时间范围
              </button>

              <span
                v-if="analytics.kpis.unreported_usage_requests > 0"
                class="unreported-badge"
                title="部分第三方兼容网关响应未返回 usage 字段，图表与空时间桶已做视觉区分"
              >
                含 {{ analytics.kpis.unreported_usage_requests }} 次未返回精确 Token 的请求
              </span>

              <button
                type="button"
                class="secondary-button compact-btn"
                :disabled="exporting || analytics.series.length === 0"
                @click="handleExportCsv"
              >
                <Download class="mini-icon" />
                {{ exporting ? '导出中...' : '导出 CSV' }}
              </button>
            </div>
          </div>
        </div>

        <!-- Chart Stage with Filter Refresh Translucent Overlay & Empty / Error States -->
        <div class="chart-wrapper">
          <div v-if="refreshing" class="refresh-overlay" aria-live="polite">
            <span class="refresh-pill">正在更新数据...</span>
          </div>

          <StateBlock
            v-if="errorMessage"
            title="加载用量数据失败"
            :description="errorMessage"
            tone="danger"
          >
            <div class="state-actions">
              <button type="button" class="secondary-button" @click="fetchAnalytics">重试</button>
            </div>
          </StateBlock>

          <!-- Pure Empty State (Brand New User) -->
          <StateBlock
            v-else-if="!analytics.kpis.has_any_history"
            title="暂无模型消耗记录"
            description="与伙伴发送第一条对话或开启屏幕观察后，将在此自动生成消耗趋势折线图。"
          >
            <div class="state-actions">
              <button type="button" class="primary-button" @click="goDashboard">前往对话</button>
              <button type="button" class="secondary-button" @click="emit('navigate-ai-config')">
                配置自定义 API Key
              </button>
            </div>
          </StateBlock>

          <!-- Filtered Empty State -->
          <StateBlock
            v-else-if="analytics.kpis.total_requests === 0 && hasActiveFilters"
            title="当前筛选条件下无记录"
            description="所选时间范围、来源、场景或模型下暂无调用数据。"
          >
            <div class="state-actions">
              <button type="button" class="secondary-button" @click="resetFilters">
                重置筛选条件
              </button>
            </div>
          </StateBlock>

          <!-- Default 7d Empty State When Older History Exists -->
          <StateBlock
            v-else-if="analytics.kpis.total_requests === 0"
            title="近 7 天暂无调用记录"
            description="您的账号存在更早期的消耗历史，可切换至近 30 天或自定义区间查看。"
          >
            <div class="state-actions">
              <button type="button" class="secondary-button" @click="selectPreset('30d')">
                查看近 30 天
              </button>
            </div>
          </StateBlock>

          <UsageLineChart
            v-else
            :points="analytics.series"
            :metric="metric"
            :granularity="analytics.granularity"
            :token-series-mode="tokenSeriesMode"
            :quota-warning-tokens="chartThresholds.warningTokens"
            :quota-limit-tokens="chartThresholds.limitTokens"
            :quota-warning-label="chartThresholds.warningLabel"
            :quota-limit-label="chartThresholds.limitLabel"
            :always-show-warning-threshold="chartThresholds.alwaysShowWarning"
            @update:token-series-mode="tokenSeriesMode = $event"
            @drill-down-day="handleDrillDownDay"
          />
        </div>
      </template>
    </section>

    <!-- Section 2: Purpose & Source Breakdown -->
    <section v-if="analytics && analytics.kpis.has_any_history" class="settings-section">
      <div class="section-head">
        <p class="eyebrow">Breakdown</p>
        <h2>按用途与密钥来源拆解</h2>
        <p>与上方筛选区间同步，清晰查看各项能力与凭证来源的 Token 占比。</p>
      </div>

      <div class="breakdown-grid">
        <article class="breakdown-card">
          <h3>业务场景分布</h3>
          <div class="bar-list">
            <div v-for="item in analytics.breakdown_by_purpose" :key="item.purpose" class="bar-row">
              <div class="bar-label-row">
                <strong>{{ purposeLabel(item.purpose) }}</strong>
                <span class="tabular">
                  {{ formatCompactNumber(item.tokens) }}
                  <small>
                    ({{ sharePercent(item.tokens, analytics.kpis.total_tokens) }} ·
                    {{ formatExactNumber(item.requests) }} 次)
                  </small>
                </span>
              </div>
              <div class="bar-track">
                <span
                  class="bar-fill"
                  :style="{ width: shareWidth(item.tokens, analytics.kpis.total_tokens) }"
                ></span>
              </div>
            </div>
          </div>
        </article>

        <article class="breakdown-card">
          <h3>凭证来源占比</h3>
          <div class="bar-list">
            <div v-for="item in analytics.breakdown_by_source" :key="item.source" class="bar-row">
              <div class="bar-label-row">
                <strong>{{ sourceLabel(item.source) }}</strong>
                <span class="tabular">
                  {{ formatCompactNumber(item.tokens) }}
                  <small>
                    ({{ sharePercent(item.tokens, analytics.kpis.total_tokens) }} ·
                    {{ formatExactNumber(item.requests) }} 次)
                  </small>
                </span>
              </div>
              <div class="bar-track">
                <span
                  class="bar-fill"
                  :class="{ byok: item.source === 'byok' }"
                  :style="{ width: shareWidth(item.tokens, analytics.kpis.total_tokens) }"
                ></span>
              </div>
            </div>
          </div>
          <p class="breakdown-note">
            估算费用按模型公开参考费率计算，自定义 Key 的实际扣费请以对应服务商控制台账单为准。
          </p>
        </article>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowLeft, Download, Key, Warning } from '@element-plus/icons-vue'

import StateBlock from '@renderer/components/StateBlock.vue'
import UsageLineChart from '@renderer/views/Profile/components/UsageLineChart.vue'
import { exportUsageCsv, getUsageAnalytics } from '@renderer/services/llmSettingsService'
import type {
  UsageAnalyticsQuery,
  UsageAnalyticsResponse,
  UsageCredentialSource,
  UsageGranularity,
  UsageMetric,
  UsagePurpose,
  UsageTimePreset,
  UsageTokenSeriesMode
} from '@renderer/types/llmSettingsType'
import { getErrorMessage } from '@renderer/utils'
import { notify } from '@renderer/utils/uiFeedback'
import {
  coerceGranularity,
  computeDateSpanDays,
  formatCompactNumber,
  formatExactNumber,
  formatPercent,
  formatTimeZoneOffsetLabel,
  formatUsdCurrency,
  getGranularityOptions,
  purposeLabel,
  resolveLocalTimeZone,
  sourceLabel,
  toLocalIsoDate
} from '@renderer/views/Profile/features/usage/formatters'

const emit = defineEmits<{
  (event: 'navigate-ai-config'): void
}>()

const router = useRouter()

const localTimeZone = resolveLocalTimeZone()
const todayIso = ref(toLocalIsoDate(new Date()))

const presetOptions: ReadonlyArray<{ value: UsageTimePreset; label: string }> = [
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
  { value: 'custom', label: '自定义' }
]

const metricOptions: ReadonlyArray<{ value: UsageMetric; label: string }> = [
  { value: 'tokens', label: 'Token 消耗' },
  { value: 'requests', label: '请求次数' },
  { value: 'cost', label: '估算成本' }
]

const preset = ref<UsageTimePreset>('7d')
const customPickerOpen = ref(false)
const granularity = ref<UsageGranularity>('1d')
const metric = ref<UsageMetric>('tokens')
const tokenSeriesMode = ref<UsageTokenSeriesMode>('breakdown')
const customStart = ref(toLocalIsoDate(new Date(Date.now() - 6 * 86_400_000)))
const customEnd = ref(todayIso.value)
const appliedCustomStart = ref(customStart.value)
const appliedCustomEnd = ref(customEnd.value)
const sourceFilter = ref<'all' | UsageCredentialSource>('all')
const purposeFilter = ref<'all' | UsagePurpose>('all')
const modelFilter = ref<string>('all')

const loading = ref(false)
const refreshing = ref(false)
const exporting = ref(false)
const errorMessage = ref('')
const analytics = ref<UsageAnalyticsResponse | null>(null)

interface DrillDownPreviousState {
  preset: UsageTimePreset
  granularity: UsageGranularity
  customStart: string
  customEnd: string
}

const drillDownReturnState = ref<DrillDownPreviousState | null>(null)

let activeController: AbortController | null = null
let requestSequence = 0

const granularityOptions = computed(() =>
  getGranularityOptions(preset.value, appliedCustomStart.value, appliedCustomEnd.value)
)

const timezoneDisplay = computed(() =>
  formatTimeZoneOffsetLabel(analytics.value?.timezone || localTimeZone)
)

const hasActiveFilters = computed(
  () =>
    sourceFilter.value !== 'all' ||
    purposeFilter.value !== 'all' ||
    modelFilter.value !== 'all' ||
    preset.value !== '7d'
)

const quotaBanner = computed(() => {
  const quota = analytics.value?.quota
  if (!quota || !quota.has_platform_quota || quota.usage_ratio === null || !quota.limit_tokens) {
    return null
  }
  if (quota.usage_ratio >= 1) {
    return {
      tone: 'danger',
      title: '平台默认额度已用尽，对话与屏幕观察已暂停',
      description: `${quota.period_label || '本月'}已消耗 ${formatCompactNumber(quota.used_tokens)} / ${formatCompactNumber(quota.limit_tokens)} Tokens（${formatPercent(quota.usage_ratio)}）。配置自定义 API Key 即可立即继续使用。`,
      cta: '立即配置自定义 API Key 继续使用'
    }
  }
  if (quota.usage_ratio >= 0.8) {
    return {
      tone: 'warning',
      title: `${quota.period_label || '本月'}平台默认额度已使用 ${formatPercent(quota.usage_ratio)}`,
      description: `当前已使用 ${formatCompactNumber(quota.used_tokens)} / ${formatCompactNumber(quota.limit_tokens)} Tokens。建议提前配置自定义 API Key 备选，避免触发上限中断对话。`,
      cta: '配置自定义 Key 备选'
    }
  }
  return null
})

const chartThresholds = computed(() => {
  const quota = analytics.value?.quota
  if (
    sourceFilter.value === 'byok' ||
    !quota ||
    !quota.has_platform_quota ||
    !quota.limit_tokens ||
    quota.limit_tokens <= 0
  ) {
    return {
      warningTokens: null as number | null,
      limitTokens: null as number | null,
      warningLabel: null as string | null,
      limitLabel: null as string | null,
      alwaysShowWarning: false
    }
  }
  const now = new Date()
  const daysInMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)
  ).getUTCDate()
  const activeGranularity = analytics.value?.granularity || granularity.value
  let perBucketLimit = Math.max(1, Math.round(quota.limit_tokens / daysInMonth))
  let scopePrefix = '日均配额'
  if (activeGranularity === '1w') {
    perBucketLimit = Math.max(1, Math.round((quota.limit_tokens / daysInMonth) * 7))
    scopePrefix = '周均配额'
  } else if (activeGranularity === '1h') {
    perBucketLimit = Math.max(1, Math.round(quota.limit_tokens / (daysInMonth * 24)))
    scopePrefix = '时均配额'
  }
  const warningTokens = Math.max(1, Math.round(perBucketLimit * 0.8))
  return {
    warningTokens,
    limitTokens: perBucketLimit,
    warningLabel: `${scopePrefix} 80% 预警 (${formatCompactNumber(warningTokens)})`,
    limitLabel: `${scopePrefix}参考线 (${formatCompactNumber(perBucketLimit)})`,
    alwaysShowWarning: (quota.usage_ratio || 0) >= 0.8
  }
})

function buildQuery(): UsageAnalyticsQuery {
  const query: UsageAnalyticsQuery = {
    preset: preset.value,
    granularity: granularity.value,
    tz: localTimeZone,
    source: sourceFilter.value,
    purpose: purposeFilter.value,
    model: modelFilter.value
  }
  if (preset.value === 'custom') {
    query.start = appliedCustomStart.value
    query.end = appliedCustomEnd.value
  }
  return query
}

async function fetchAnalytics(): Promise<void> {
  todayIso.value = toLocalIsoDate(new Date())
  if (activeController) {
    activeController.abort()
  }
  const controller = new AbortController()
  activeController = controller
  const seq = ++requestSequence

  if (analytics.value) {
    refreshing.value = true
  } else {
    loading.value = true
  }
  errorMessage.value = ''

  try {
    const data = await getUsageAnalytics(buildQuery(), { signal: controller.signal })
    if (seq !== requestSequence) return
    analytics.value = data
    granularity.value = data.granularity
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return
    if (seq !== requestSequence) return
    errorMessage.value = getErrorMessage(error, '加载用量统计数据失败')
  } finally {
    if (seq === requestSequence) {
      loading.value = false
      refreshing.value = false
    }
  }
}

function selectPreset(nextPreset: UsageTimePreset): void {
  todayIso.value = toLocalIsoDate(new Date())
  if (nextPreset === 'custom') {
    customPickerOpen.value = true
    return
  }
  customPickerOpen.value = false
  drillDownReturnState.value = null
  preset.value = nextPreset
  if (nextPreset === 'today') {
    granularity.value = '1h'
  } else if (nextPreset === '7d') {
    granularity.value = '1d'
  } else {
    granularity.value = coerceGranularity(granularity.value, '30d')
  }
  void fetchAnalytics()
}

function selectGranularity(nextGranularity: UsageGranularity): void {
  if (granularity.value === nextGranularity) return
  granularity.value = nextGranularity
  void fetchAnalytics()
}

function applyCustomRange(): void {
  if (!customStart.value || !customEnd.value) {
    notify.error('请选择起止日期')
    return
  }
  if (customStart.value > customEnd.value) {
    notify.error('起始日期不能晚于结束日期')
    return
  }
  const span = computeDateSpanDays('custom', customStart.value, customEnd.value)
  if (span > 90) {
    notify.error('自定义查询区间最多支持 90 天')
    return
  }
  drillDownReturnState.value = null
  preset.value = 'custom'
  customPickerOpen.value = true
  appliedCustomStart.value = customStart.value
  appliedCustomEnd.value = customEnd.value
  granularity.value = coerceGranularity(
    granularity.value,
    'custom',
    appliedCustomStart.value,
    appliedCustomEnd.value
  )
  void fetchAnalytics()
}

function handleDrillDownDay(isoDate: string): void {
  drillDownReturnState.value = {
    preset: preset.value,
    granularity: granularity.value,
    customStart: appliedCustomStart.value,
    customEnd: appliedCustomEnd.value
  }
  preset.value = 'custom'
  customPickerOpen.value = false
  customStart.value = isoDate
  customEnd.value = isoDate
  appliedCustomStart.value = isoDate
  appliedCustomEnd.value = isoDate
  granularity.value = '1h'
  void fetchAnalytics()
}

function exitDrillDown(): void {
  const prev = drillDownReturnState.value
  if (!prev) return
  drillDownReturnState.value = null
  preset.value = prev.preset
  customPickerOpen.value = prev.preset === 'custom'
  granularity.value = prev.granularity
  customStart.value = prev.customStart
  customEnd.value = prev.customEnd
  appliedCustomStart.value = prev.customStart
  appliedCustomEnd.value = prev.customEnd
  void fetchAnalytics()
}

function resetFilters(): void {
  drillDownReturnState.value = null
  customPickerOpen.value = false
  preset.value = '7d'
  granularity.value = '1d'
  sourceFilter.value = 'all'
  purposeFilter.value = 'all'
  modelFilter.value = 'all'
  void fetchAnalytics()
}

async function handleExportCsv(): Promise<void> {
  if (exporting.value) return
  exporting.value = true
  try {
    const { filename, blob } = await exportUsageCsv(buildQuery())
    const blobUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = blobUrl
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(blobUrl)
    notify.success('已导出用量 CSV 文件')
  } catch (error) {
    notify.error(getErrorMessage(error, '导出 CSV 失败'))
  } finally {
    exporting.value = false
  }
}

function purposeRequestCount(purpose: UsagePurpose): number {
  const item = analytics.value?.breakdown_by_purpose.find((row) => row.purpose === purpose)
  return item ? item.requests : 0
}

function sharePercent(part: number, total: number): string {
  if (total <= 0) return '0.0%'
  return `${((part / total) * 100).toFixed(1)}%`
}

function shareWidth(part: number, total: number): string {
  if (total <= 0 || part <= 0) return '0%'
  return `${Math.max(2, Math.min(100, (part / total) * 100))}%`
}

function goDashboard(): void {
  void router.push({ name: 'dashboard' })
}

onMounted(() => {
  void fetchAnalytics()
})

onBeforeUnmount(() => {
  activeController?.abort()
})
</script>

<style scoped>
.usage-stack {
  min-width: 0;
  display: grid;
}

.quota-banner {
  padding: 14px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  border-bottom: 1px solid var(--em-border);
}

.quota-banner.warning {
  background: var(--em-warning-soft);
  border-bottom-color: var(--em-warning-border);
}

.quota-banner.danger {
  background: var(--em-danger-soft);
  border-bottom-color: var(--em-danger-border);
}

.quota-banner-copy {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.banner-icon {
  width: 18px;
  height: 18px;
  flex: 0 0 auto;
  margin-top: 2px;
}

.quota-banner.warning .banner-icon,
.quota-banner.warning strong {
  color: var(--em-warning);
}

.quota-banner.danger .banner-icon,
.quota-banner.danger strong {
  color: var(--em-danger);
}

.quota-banner-copy strong {
  font-size: 13px;
  display: block;
}

.quota-banner-copy p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--em-text-soft);
  line-height: 1.45;
}

.settings-section {
  padding: 24px 28px;
  border-top: 1px solid var(--em-border);
  display: grid;
  gap: 18px;
}

.settings-section:first-child {
  border-top: 0;
}

.usage-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.section-head h2,
.section-head p {
  margin: 0;
}

.section-head h2 {
  color: var(--em-text);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.015em;
}

.section-head p {
  margin-top: 5px;
  color: var(--em-muted);
  font-size: var(--em-font-sm);
  line-height: 1.5;
}

.tz-badge {
  flex: 0 0 auto;
  padding: 4px 10px;
  border-radius: var(--em-radius-pill);
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  font-variant-numeric: tabular-nums;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.kpi-card {
  min-width: 0;
  padding: 14px 15px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-panel-soft);
  display: grid;
  gap: 5px;
  align-content: start;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.kpi-card:hover {
  border-color: var(--em-border-strong);
  box-shadow: var(--em-shadow-xs);
}

.kpi-label {
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 600;
}

.kpi-value {
  color: var(--em-text);
  font-size: 22px;
  font-weight: 800;
  line-height: 1.2;
}

.kpi-sub {
  color: var(--em-muted);
  font-size: 11px;
  line-height: 1.4;
}

.tabular {
  font-variant-numeric: tabular-nums;
}

.mini-progress {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--em-border);
  overflow: hidden;
}

.mini-progress-bar {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--em-accent);
}

.mini-progress-bar.warning {
  background: var(--em-warning);
}

.mini-progress-bar.danger {
  background: var(--em-danger);
}

.usage-toolbar {
  display: grid;
  gap: 10px;
}

.toolbar-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.filters-row {
  justify-content: space-between;
}

.segmented {
  height: 34px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
}

.seg-btn {
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--em-radius-xs);
  background: transparent;
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
  transition:
    color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease;
}

.seg-btn:hover:not(:disabled):not(.active) {
  color: var(--em-text);
}

.seg-btn.active {
  background: var(--em-panel);
  color: var(--em-accent-strong);
  box-shadow: var(--em-shadow-xs);
}

.seg-btn:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 1px;
}

.seg-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.custom-range-row {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
}

.date-field {
  display: grid;
  gap: 4px;
}

.date-field span {
  font-size: 11px;
  color: var(--em-muted);
  font-weight: 700;
}

.date-field input {
  height: 34px;
  padding: 0 8px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-xs);
  background: var(--em-panel);
  color: var(--em-text);
  font-size: var(--em-font-xs);
  box-sizing: border-box;
  outline: none;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.date-field input:focus {
  border-color: var(--em-accent);
  box-shadow: var(--em-focus-ring);
}

.filter-selects {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.filter-select-shell {
  position: relative;
}

.filter-select-shell::after {
  position: absolute;
  top: 50%;
  right: 10px;
  width: 6px;
  height: 6px;
  border-right: 1.5px solid var(--em-muted);
  border-bottom: 1.5px solid var(--em-muted);
  transform: translateY(-70%) rotate(45deg);
  pointer-events: none;
  content: '';
}

.filter-selects select {
  height: 34px;
  padding: 0 26px 0 10px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text-soft);
  font-size: var(--em-font-xs);
  font-weight: 600;
  appearance: none;
  cursor: pointer;
  outline: none;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.filter-selects select:hover {
  border-color: var(--em-border-strong);
}

.filter-selects select:focus {
  border-color: var(--em-accent);
  box-shadow: var(--em-focus-ring);
}

.toolbar-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.breadcrumb-btn {
  height: 32px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.unreported-badge {
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid var(--em-warning-border);
  background: var(--em-warning-soft);
  color: var(--em-warning);
  font-size: 11px;
  font-weight: 700;
}

.chart-wrapper {
  position: relative;
  min-width: 0;
}

.refresh-overlay {
  position: absolute;
  inset: 0;
  z-index: 6;
  background: color-mix(in srgb, var(--em-panel) 54%, transparent);
  border-radius: 10px;
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  padding: 12px;
  pointer-events: none;
}

.refresh-pill {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-accent-strong);
  font-size: 12px;
  font-weight: 700;
  box-shadow: var(--em-shadow-xs);
}

.state-actions {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.breakdown-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.breakdown-card {
  padding: 16px 18px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
  display: grid;
  gap: 12px;
  align-content: start;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.breakdown-card:hover {
  border-color: var(--em-border-strong);
  box-shadow: var(--em-shadow-xs);
}

.breakdown-card h3 {
  margin: 0;
  color: var(--em-text);
  font-size: 14px;
}

.bar-list {
  display: grid;
  gap: 10px;
}

.bar-row {
  display: grid;
  gap: 5px;
}

.bar-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.bar-label-row strong {
  color: var(--em-text-soft);
}

.bar-label-row span {
  color: var(--em-text);
  font-weight: 700;
}

.bar-label-row small {
  color: var(--em-muted);
  font-weight: 400;
}

.bar-track {
  height: 7px;
  border-radius: 999px;
  background: var(--em-border);
  overflow: hidden;
}

.bar-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--em-accent);
}

.bar-fill.byok {
  background: var(--em-pink);
}

.breakdown-note {
  margin: 4px 0 0;
  color: var(--em-muted);
  font-size: 11px;
  line-height: 1.45;
}

.primary-button,
.secondary-button {
  height: var(--em-control-h-md);
  border-radius: var(--em-radius-sm);
  border: 1px solid transparent;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font: inherit;
  font-size: var(--em-font-sm);
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.compact-btn {
  height: 34px;
  padding: 0 12px;
  font-size: var(--em-font-xs);
}

.primary-button {
  background: var(--em-accent);
  color: #ffffff;
}

.primary-button:hover:not(:disabled) {
  background: var(--em-accent-hover);
  box-shadow: 0 6px 16px rgba(82, 119, 255, 0.24);
}

.secondary-button {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.secondary-button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--em-accent) 42%, var(--em-border));
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.primary-button:focus-visible,
.secondary-button:focus-visible,
.breadcrumb-btn:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.primary-button:disabled,
.secondary-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.button-icon {
  width: 15px;
  height: 15px;
}

.mini-icon {
  width: 14px;
  height: 14px;
}

/* Loading skeletons */
.skeleton-card {
  min-height: 92px;
}

.skeleton-line {
  display: block;
  border-radius: 6px;
  background: var(--em-border);
  animation: shimmer 1.4s ease-in-out infinite;
}

.skeleton-line.short {
  width: 48%;
  height: 12px;
}

.skeleton-line.tall {
  width: 68%;
  height: 24px;
}

.skeleton-line.medium {
  width: 82%;
  height: 11px;
}

.skeleton-chart {
  height: 286px;
  border-radius: 10px;
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  animation: shimmer 1.4s ease-in-out infinite;
}

@keyframes shimmer {
  0%,
  100% {
    opacity: 0.55;
  }
  50% {
    opacity: 0.95;
  }
}

@media (prefers-reduced-motion: reduce) {
  .skeleton-line,
  .skeleton-chart {
    animation: none;
  }
}

@media (max-width: 960px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .breakdown-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 720px) {
  .settings-section {
    padding: 20px;
  }

  .usage-header,
  .quota-banner {
    flex-direction: column;
    align-items: flex-start;
  }
}

@media (max-width: 540px) {
  .kpi-grid {
    grid-template-columns: 1fr;
  }
}
</style>
