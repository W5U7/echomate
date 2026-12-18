<template>
  <div class="chart-card">
    <div class="chart-top-bar">
      <div class="legend-list" role="group" aria-label="图表系列图例">
        <button
          v-for="seriesItem in activeSeriesDefs"
          :key="seriesItem.key"
          type="button"
          class="legend-pill"
          :class="{ inactive: !isSeriesVisible(seriesItem.key) }"
          :aria-pressed="isSeriesVisible(seriesItem.key)"
          @click="toggleSeries(seriesItem.key)"
        >
          <span
            class="legend-swatch"
            :style="{ backgroundColor: seriesItem.color }"
            aria-hidden="true"
          ></span>
          <span>{{ seriesItem.label }}</span>
        </button>
      </div>

      <div v-if="metric === 'tokens'" class="mode-switch" role="group" aria-label="Token 展示维度">
        <button
          type="button"
          class="mode-btn"
          :class="{ active: tokenSeriesMode === 'breakdown' }"
          @click="emit('update:tokenSeriesMode', 'breakdown')"
        >
          按构成
        </button>
        <button
          type="button"
          class="mode-btn"
          :class="{ active: tokenSeriesMode === 'source' }"
          @click="emit('update:tokenSeriesMode', 'source')"
        >
          平台 vs BYOK
        </button>
      </div>
    </div>

    <div
      ref="containerRef"
      class="chart-stage"
      tabindex="0"
      role="img"
      :aria-label="chartAriaLabel"
      @pointermove="handlePointerMove"
      @pointerleave="clearHover"
      @click="handleChartClick"
      @keydown="handleKeydown"
    >
      <svg :viewBox="`0 0 ${svgWidth} ${SVG_HEIGHT}`" class="chart-svg">
        <defs>
          <linearGradient :id="areaGradientId" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--em-accent)" :stop-opacity="isDark ? 0.22 : 0.14" />
            <stop offset="100%" stop-color="var(--em-accent)" stop-opacity="0" />
          </linearGradient>
        </defs>

        <!-- Horizontal grid lines + Y axis ticks -->
        <g class="grid-group">
          <template v-for="tick in yTicks" :key="tick">
            <line
              :x1="PAD_LEFT"
              :x2="svgWidth - PAD_RIGHT"
              :y1="yPos(tick)"
              :y2="yPos(tick)"
              class="grid-line"
            />
            <text
              :x="PAD_LEFT - 10"
              :y="yPos(tick) + 4"
              text-anchor="end"
              class="axis-text tabular"
            >
              {{ formatYTick(tick) }}
            </text>
          </template>
        </g>

        <!-- Optional quota threshold horizontal dashed lines -->
        <g v-if="visibleThresholds.length" class="threshold-group">
          <template v-for="threshold in visibleThresholds" :key="threshold.key">
            <line
              :x1="PAD_LEFT"
              :x2="svgWidth - PAD_RIGHT"
              :y1="yPos(threshold.value)"
              :y2="yPos(threshold.value)"
              class="threshold-line"
              :style="{ stroke: threshold.color }"
            />
            <text
              :x="svgWidth - PAD_RIGHT - 4"
              :y="yPos(threshold.value) - 6"
              text-anchor="end"
              class="threshold-label"
              :style="{ fill: threshold.color }"
            >
              {{ threshold.label }}
            </text>
          </template>
        </g>

        <!-- Primary area fill under first visible series (for N >= 2) -->
        <path v-if="primaryAreaPath" :d="primaryAreaPath" :fill="`url(#${areaGradientId})`" />

        <!-- Series lines (solid completed segment + dashed in-progress tail segment) -->
        <g v-for="seriesItem in visibleSeriesDefs" :key="seriesItem.key">
          <path
            v-if="solidPathFor(seriesItem)"
            :d="solidPathFor(seriesItem)"
            fill="none"
            :stroke="seriesItem.color"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path
            v-if="dashedTailPathFor(seriesItem)"
            :d="dashedTailPathFor(seriesItem)"
            fill="none"
            :stroke="seriesItem.color"
            stroke-width="2.2"
            stroke-dasharray="4 4"
            stroke-linecap="round"
          />

          <!-- Explicit dots for N=1, isolated non-zero peaks, sparse datasets, or rightmost in-progress hollow marker -->
          <template
            v-for="(point, index) in points"
            :key="`${seriesItem.key}:${point.bucket_start}`"
          >
            <circle
              v-if="shouldShowDot(seriesItem, index, point)"
              :cx="xPos(index)"
              :cy="yPos(seriesItem.accessor(point))"
              :r="dotRadius(seriesItem, index, point)"
              :fill="point.is_in_progress ? 'var(--em-panel)' : seriesItem.color"
              :stroke="point.is_in_progress ? seriesItem.color : 'var(--em-panel)'"
              :stroke-width="point.is_in_progress ? 2.2 : 1.8"
              :class="{ 'in-progress-dot': point.is_in_progress }"
            />
          </template>
        </g>

        <!-- Unreported-usage indicator ticks along baseline -->
        <g class="unreported-group">
          <template v-for="(point, index) in points" :key="`unrep:${point.bucket_start}`">
            <circle
              v-if="point.unreported_usage_requests > 0"
              :cx="xPos(index)"
              :cy="SVG_HEIGHT - PAD_BOTTOM - 5"
              r="3.2"
              class="unreported-dot"
            />
          </template>
        </g>

        <!-- Hover vertical crosshair -->
        <line
          v-if="hoveredIndex !== null && points[hoveredIndex]"
          :x1="xPos(hoveredIndex)"
          :x2="xPos(hoveredIndex)"
          :y1="PAD_TOP"
          :y2="SVG_HEIGHT - PAD_BOTTOM"
          class="crosshair-line"
        />

        <!-- X axis baseline & sparse labels -->
        <line
          :x1="PAD_LEFT"
          :x2="svgWidth - PAD_RIGHT"
          :y1="SVG_HEIGHT - PAD_BOTTOM"
          :y2="SVG_HEIGHT - PAD_BOTTOM"
          class="baseline-line"
        />
        <g class="x-axis-group">
          <text
            v-for="labelItem in xAxisLabels"
            :key="labelItem.index"
            :x="xPos(labelItem.index)"
            :y="SVG_HEIGHT - PAD_BOTTOM + 18"
            :text-anchor="labelItem.anchor"
            class="axis-text tabular"
          >
            {{ labelItem.text }}
          </text>
        </g>
      </svg>

      <!-- Frosted Glass Hover Tooltip -->
      <div
        v-if="hoveredPoint && hoveredIndex !== null"
        class="chart-tooltip"
        :class="{ 'flip-left': tooltipFlipLeft }"
        :style="tooltipStyle"
      >
        <div class="tooltip-header">
          <strong>{{ formatTooltipHeader(hoveredPoint) }}</strong>
          <span v-if="hoveredPoint.is_in_progress" class="in-progress-badge">进行中</span>
        </div>

        <div class="tooltip-series">
          <div v-for="seriesItem in visibleSeriesDefs" :key="seriesItem.key" class="tooltip-row">
            <span class="tooltip-label">
              <i :style="{ backgroundColor: seriesItem.color }"></i>
              {{ seriesItem.label }}
            </span>
            <strong class="tabular">{{
              formatSeriesValue(seriesItem.accessor(hoveredPoint))
            }}</strong>
          </div>
        </div>

        <div class="tooltip-footer">
          <div class="tooltip-meta-row">
            <span>平台 {{ formatCompactNumber(hoveredPoint.platform_tokens) }}</span>
            <span>BYOK {{ formatCompactNumber(hoveredPoint.byok_tokens) }}</span>
          </div>
          <div class="tooltip-meta-row">
            <span>调用 {{ formatExactNumber(hoveredPoint.request_count) }} 次</span>
            <span v-if="hoveredPoint.input_tokens > 0">
              缓存命中 {{ formatBucketCacheRate(hoveredPoint) }}
            </span>
          </div>
          <p v-if="hoveredPoint.unreported_usage_requests > 0" class="tooltip-unreported">
            含 {{ hoveredPoint.unreported_usage_requests }} 次未返回精确 Token 的请求
          </p>
          <p v-if="granularity === '1d'" class="tooltip-drill-hint">点击下钻查看当日小时分布</p>
        </div>
      </div>
    </div>

    <div v-if="hasInProgressTail" class="chart-footnote">
      <span class="footnote-dash" aria-hidden="true"></span>
      <span
        >最右侧空心圆点与虚线尾段表示当前尚未结算完毕的时间桶（进行中），数值仍在持续累计。</span
      >
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { chatWorkspaceStore, resolveEffectiveTheme } from '@renderer/stores/chatWorkspaceStore'
import type {
  UsageBucketPoint,
  UsageGranularity,
  UsageMetric,
  UsageTokenSeriesMode
} from '@renderer/types/llmSettingsType'
import {
  computeNiceYAxisTicks,
  formatCompactNumber,
  formatExactNumber,
  formatUsdCurrency
} from '@renderer/views/Profile/features/usage/formatters'

interface SeriesDef {
  key: string
  label: string
  color: string
  accessor: (point: UsageBucketPoint) => number
}

interface ThresholdLine {
  key: string
  label: string
  value: number
  color: string
}

const props = defineProps<{
  points: UsageBucketPoint[]
  metric: UsageMetric
  granularity: UsageGranularity
  tokenSeriesMode: UsageTokenSeriesMode
  quotaWarningTokens?: number | null
  quotaLimitTokens?: number | null
  quotaWarningLabel?: string | null
  quotaLimitLabel?: string | null
  alwaysShowWarningThreshold?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:tokenSeriesMode', mode: UsageTokenSeriesMode): void
  (event: 'drill-down-day', isoDate: string): void
}>()

const SVG_HEIGHT = 286
const PAD_TOP = 18
const PAD_RIGHT = 18
const PAD_BOTTOM = 34
const PAD_LEFT = 56

const containerRef = ref<HTMLElement | null>(null)
const containerWidth = ref(680)
const hoveredIndex = ref<number | null>(null)
const hiddenSeriesKeys = ref<Set<string>>(new Set())
const themeTick = ref(0)

const areaGradientId = `em-usage-area-${Math.random().toString(36).slice(2, 8)}`

let resizeObserver: ResizeObserver | null = null
let themeObserver: MutationObserver | null = null

const isDark = computed(() => {
  void themeTick.value
  if (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark') {
    return true
  }
  return resolveEffectiveTheme(chatWorkspaceStore.state.themeMode) === 'dark'
})

watch(
  () => chatWorkspaceStore.state.themeMode,
  () => {
    themeTick.value += 1
  }
)

const svgWidth = computed(() => Math.max(320, Math.round(containerWidth.value)))
const plotWidth = computed(() => Math.max(120, svgWidth.value - PAD_LEFT - PAD_RIGHT))
const plotHeight = computed(() => SVG_HEIGHT - PAD_TOP - PAD_BOTTOM)

const activeSeriesDefs = computed<SeriesDef[]>(() => {
  if (props.metric === 'requests') {
    return [
      {
        key: 'request_count',
        label: '调用次数',
        color: 'var(--em-accent)',
        accessor: (p) => p.request_count
      }
    ]
  }
  if (props.metric === 'cost') {
    return [
      {
        key: 'estimated_cost_usd',
        label: '估算费用 (USD)',
        color: 'var(--em-accent)',
        accessor: (p) => p.estimated_cost_usd
      }
    ]
  }
  if (props.tokenSeriesMode === 'source') {
    return [
      {
        key: 'platform_tokens',
        label: '平台默认额度',
        color: 'var(--em-accent)',
        accessor: (p) => p.platform_tokens
      },
      {
        key: 'byok_tokens',
        label: '自定义 BYOK',
        color: 'var(--em-pink)',
        accessor: (p) => p.byok_tokens
      }
    ]
  }
  return [
    {
      key: 'input_tokens',
      label: '输入 Token',
      color: 'var(--em-accent)',
      accessor: (p) => p.input_tokens
    },
    {
      key: 'output_tokens',
      label: '输出 Token',
      color: 'var(--em-pink)',
      accessor: (p) => p.output_tokens
    },
    {
      key: 'reasoning_tokens',
      label: '思考 / 推理',
      color: 'var(--em-violet)',
      accessor: (p) => p.reasoning_tokens
    },
    {
      key: 'cache_hit_tokens',
      label: '缓存命中',
      color: 'var(--em-cyan)',
      accessor: (p) => p.cache_hit_tokens
    }
  ]
})

watch(
  () => [props.metric, props.tokenSeriesMode],
  () => {
    hiddenSeriesKeys.value = new Set()
    hoveredIndex.value = null
  }
)

function isSeriesVisible(key: string): boolean {
  return !hiddenSeriesKeys.value.has(key)
}

function toggleSeries(key: string): void {
  const next = new Set(hiddenSeriesKeys.value)
  if (next.has(key)) {
    next.delete(key)
  } else {
    const currentlyVisible = activeSeriesDefs.value.filter((item) => !next.has(item.key))
    if (currentlyVisible.length <= 1) return
    next.add(key)
  }
  hiddenSeriesKeys.value = next
}

const visibleSeriesDefs = computed(() =>
  activeSeriesDefs.value.filter((item) => isSeriesVisible(item.key))
)

const rawMaxValue = computed(() => {
  let max = 0
  for (const seriesItem of visibleSeriesDefs.value) {
    for (const p of props.points) {
      const val = seriesItem.accessor(p)
      if (val > max) max = val
    }
  }
  return max
})

const visibleThresholds = computed<ThresholdLine[]>(() => {
  if (props.metric !== 'tokens') return []
  const items: ThresholdLine[] = []
  const dataMax = rawMaxValue.value
  const warnValue = props.quotaWarningTokens ?? null
  const limitValue = props.quotaLimitTokens ?? null
  if (
    warnValue &&
    warnValue > 0 &&
    (dataMax >= warnValue * 0.15 || (props.alwaysShowWarningThreshold && dataMax > 0))
  ) {
    items.push({
      key: 'warning',
      label: props.quotaWarningLabel || `80% 预警线 (${formatCompactNumber(warnValue)})`,
      value: warnValue,
      color: 'var(--em-warning)'
    })
  }
  if (
    limitValue &&
    limitValue > 0 &&
    (dataMax >= limitValue * 0.25 || (props.alwaysShowWarningThreshold && dataMax > 0))
  ) {
    items.push({
      key: 'limit',
      label: props.quotaLimitLabel || `配额上限 (${formatCompactNumber(limitValue)})`,
      value: limitValue,
      color: 'var(--em-danger)'
    })
  }
  return items
})

const scaleMaxInput = computed(() => {
  let max = rawMaxValue.value
  for (const t of visibleThresholds.value) {
    if (t.value > max) max = t.value
  }
  return max
})

const yTicks = computed(() => computeNiceYAxisTicks(scaleMaxInput.value, 4))
const yMax = computed(() => {
  const ticks = yTicks.value
  return ticks[ticks.length - 1] || 1
})

function xPos(index: number): number {
  const n = props.points.length
  if (n <= 1) {
    return PAD_LEFT + plotWidth.value / 2
  }
  return PAD_LEFT + (index / (n - 1)) * plotWidth.value
}

function yPos(value: number): number {
  const ratio = yMax.value > 0 ? Math.min(1, Math.max(0, value / yMax.value)) : 0
  return PAD_TOP + (1 - ratio) * plotHeight.value
}

const hasInProgressTail = computed(() => {
  const n = props.points.length
  return n > 0 && props.points[n - 1].is_in_progress
})

function solidPathFor(seriesItem: SeriesDef): string {
  const n = props.points.length
  if (n < 2) return ''
  const endIndex = hasInProgressTail.value ? n - 1 : n
  if (endIndex < 2) return ''
  const parts: string[] = []
  for (let i = 0; i < endIndex; i += 1) {
    const cmd = i === 0 ? 'M' : 'L'
    parts.push(
      `${cmd}${xPos(i).toFixed(1)},${yPos(seriesItem.accessor(props.points[i])).toFixed(1)}`
    )
  }
  return parts.join(' ')
}

function dashedTailPathFor(seriesItem: SeriesDef): string {
  const n = props.points.length
  if (n < 2 || !hasInProgressTail.value) return ''
  const prev = props.points[n - 2]
  const last = props.points[n - 1]
  return `M${xPos(n - 2).toFixed(1)},${yPos(seriesItem.accessor(prev)).toFixed(1)} L${xPos(n - 1).toFixed(1)},${yPos(seriesItem.accessor(last)).toFixed(1)}`
}

const primaryAreaPath = computed(() => {
  const n = props.points.length
  const primary = visibleSeriesDefs.value[0]
  if (!primary || n < 2) return ''
  const baselineY = (SVG_HEIGHT - PAD_BOTTOM).toFixed(1)
  const parts: string[] = [`M${xPos(0).toFixed(1)},${baselineY}`]
  for (let i = 0; i < n; i += 1) {
    parts.push(`L${xPos(i).toFixed(1)},${yPos(primary.accessor(props.points[i])).toFixed(1)}`)
  }
  parts.push(`L${xPos(n - 1).toFixed(1)},${baselineY} Z`)
  return parts.join(' ')
})

function isIsolatedNonZero(seriesItem: SeriesDef, index: number): boolean {
  const n = props.points.length
  const val = seriesItem.accessor(props.points[index])
  if (val <= 0) return false
  const prevVal = index > 0 ? seriesItem.accessor(props.points[index - 1]) : 0
  const nextVal = index < n - 1 ? seriesItem.accessor(props.points[index + 1]) : 0
  return prevVal === 0 && nextVal === 0
}

function shouldShowDot(seriesItem: SeriesDef, index: number, point: UsageBucketPoint): boolean {
  const n = props.points.length
  if (n === 1) return true
  if (point.is_in_progress && index === n - 1) return true
  if (hoveredIndex.value === index) return true
  if (isIsolatedNonZero(seriesItem, index)) return true
  return n <= 16
}

function dotRadius(seriesItem: SeriesDef, index: number, point: UsageBucketPoint): number {
  if (hoveredIndex.value === index) return 5.2
  if (point.is_in_progress) return 4.4
  if (props.points.length === 1) return 4.8
  if (isIsolatedNonZero(seriesItem, index)) return 4.5
  return 3.4
}

const xAxisLabels = computed(() => {
  const n = props.points.length
  if (n === 0) return []
  if (n === 1) {
    return [{ index: 0, text: formatShortXLabel(props.points[0]), anchor: 'middle' as const }]
  }
  const maxLabels = Math.max(2, Math.floor(plotWidth.value / 78))
  const step = Math.max(1, Math.ceil((n - 1) / (maxLabels - 1)))
  const indices: number[] = []
  for (let i = 0; i < n; i += step) {
    indices.push(i)
  }
  if (indices[indices.length - 1] !== n - 1) {
    if (n - 1 - indices[indices.length - 1] < Math.max(1, Math.floor(step / 2))) {
      indices[indices.length - 1] = n - 1
    } else {
      indices.push(n - 1)
    }
  }
  return indices.map((index) => ({
    index,
    text: formatShortXLabel(props.points[index]),
    anchor: (index === 0 ? 'start' : index === n - 1 ? 'end' : 'middle') as
      | 'start'
      | 'middle'
      | 'end'
  }))
})

function formatShortXLabel(point: UsageBucketPoint): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(point.bucket_label)) {
    return point.bucket_label.slice(5)
  }
  return point.bucket_label
}

function formatYTick(value: number): string {
  if (props.metric === 'cost') {
    const ticks = yTicks.value
    const step = ticks.length >= 2 ? ticks[1] - ticks[0] : yMax.value
    const effectivePeak =
      step > 0 && step < 0.01 ? 0.01 : Math.min(rawMaxValue.value || yMax.value, yMax.value)
    return formatUsdCurrency(value, effectivePeak)
  }
  return formatCompactNumber(value)
}

function formatSeriesValue(value: number): string {
  if (props.metric === 'cost') {
    return formatUsdCurrency(value, rawMaxValue.value)
  }
  if (props.metric === 'requests') {
    return `${formatExactNumber(value)} 次`
  }
  return formatExactNumber(value)
}

function formatTooltipHeader(point: UsageBucketPoint): string {
  if (props.granularity === '1h') {
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):/.exec(point.bucket_start)
    if (match) {
      const hour = Number(match[2])
      const nextHour = (hour + 1) % 24
      return `${match[1]} ${String(hour).padStart(2, '0')}:00 - ${String(nextHour).padStart(2, '0')}:00`
    }
  }
  return point.bucket_label
}

function formatBucketCacheRate(point: UsageBucketPoint): string {
  if (point.input_tokens <= 0) return '0.0%'
  const ratio = Math.min(point.cache_hit_tokens, point.input_tokens) / point.input_tokens
  return `${(ratio * 100).toFixed(1)}%`
}

const hoveredPoint = computed(() =>
  hoveredIndex.value !== null ? (props.points[hoveredIndex.value] ?? null) : null
)

const tooltipFlipLeft = computed(() => {
  if (hoveredIndex.value === null) return false
  return xPos(hoveredIndex.value) > svgWidth.value * 0.58
})

const tooltipStyle = computed(() => {
  if (hoveredIndex.value === null) return {}
  const x = xPos(hoveredIndex.value)
  const approxTooltipWidth = Math.min(250, Math.max(180, svgWidth.value - 20))
  if (tooltipFlipLeft.value) {
    const maxRight = Math.max(8, svgWidth.value - approxTooltipWidth - 8)
    const desiredRight = svgWidth.value - x + 14
    return {
      right: `${Math.max(8, Math.min(maxRight, desiredRight))}px`,
      top: '12px'
    }
  }
  const maxLeft = Math.max(8, svgWidth.value - approxTooltipWidth - 8)
  return {
    left: `${Math.max(8, Math.min(maxLeft, x + 14))}px`,
    top: '12px'
  }
})

const chartAriaLabel = computed(() => {
  const metricName =
    props.metric === 'tokens' ? 'Token 消耗' : props.metric === 'requests' ? '调用次数' : '估算费用'
  return `个人模型${metricName}折线趋势图，共 ${props.points.length} 个时间桶`
})

function handlePointerMove(event: PointerEvent): void {
  const el = containerRef.value
  const n = props.points.length
  if (!el || n === 0) return
  const rect = el.getBoundingClientRect()
  const scaleX = rect.width > 0 ? svgWidth.value / rect.width : 1
  const relX = (event.clientX - rect.left) * scaleX
  if (n === 1) {
    hoveredIndex.value = 0
    return
  }
  const ratio = Math.min(1, Math.max(0, (relX - PAD_LEFT) / plotWidth.value))
  hoveredIndex.value = Math.round(ratio * (n - 1))
}

function clearHover(): void {
  hoveredIndex.value = null
}

function handleChartClick(): void {
  if (props.granularity !== '1d' || hoveredIndex.value === null) return
  const point = props.points[hoveredIndex.value]
  if (!point) return
  if (/^\d{4}-\d{2}-\d{2}$/.test(point.bucket_label)) {
    emit('drill-down-day', point.bucket_label)
  }
}

function handleKeydown(event: KeyboardEvent): void {
  const n = props.points.length
  if (n === 0) return
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    hoveredIndex.value = hoveredIndex.value === null ? 0 : Math.min(n - 1, hoveredIndex.value + 1)
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    hoveredIndex.value = hoveredIndex.value === null ? n - 1 : Math.max(0, hoveredIndex.value - 1)
  } else if (event.key === 'Escape') {
    hoveredIndex.value = null
  } else if (event.key === 'Enter' && props.granularity === '1d') {
    handleChartClick()
  }
}

onMounted(() => {
  const el = containerRef.value
  if (el) {
    containerWidth.value = el.clientWidth || 680
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width
        if (width && width > 0) {
          containerWidth.value = width
        }
      })
      resizeObserver.observe(el)
    }
  }
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      themeTick.value += 1
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    })
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  themeObserver?.disconnect()
})
</script>

<style scoped>
.chart-card {
  display: grid;
  gap: 10px;
}

.chart-top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.legend-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.legend-pill {
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    opacity 0.14s ease,
    border-color 0.14s ease;
}

.legend-pill:hover {
  border-color: var(--em-border-strong);
}

.legend-pill.inactive {
  opacity: 0.42;
}

.legend-swatch {
  width: 8px;
  height: 8px;
  border-radius: 999px;
}

.mode-switch {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
}

.mode-btn {
  height: 24px;
  padding: 0 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.mode-btn.active {
  background: var(--em-panel);
  color: var(--em-accent-strong);
  box-shadow: var(--em-shadow-xs);
}

.chart-stage {
  position: relative;
  width: 100%;
  height: 286px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-panel);
  overflow: hidden;
  user-select: none;
  cursor: crosshair;
}

.chart-stage:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.chart-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.grid-line {
  stroke: var(--em-border);
  stroke-width: 1;
  stroke-dasharray: 3 4;
}

.baseline-line {
  stroke: var(--em-border-strong);
  stroke-width: 1;
}

.crosshair-line {
  stroke: var(--em-border-strong);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.threshold-line {
  stroke-width: 1.3;
  stroke-dasharray: 5 4;
  opacity: 0.85;
}

.threshold-label {
  font-size: 11px;
  font-weight: 700;
}

.axis-text {
  fill: var(--em-muted);
  font-size: 11px;
}

.tabular {
  font-variant-numeric: tabular-nums;
}

.unreported-dot {
  fill: var(--em-panel);
  stroke: var(--em-warning);
  stroke-width: 1.8;
}

.in-progress-dot {
  animation: progress-ring 2s ease-in-out infinite;
}

@keyframes progress-ring {
  0%,
  100% {
    opacity: 0.72;
  }
  50% {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .in-progress-dot {
    animation: none;
  }
}

.chart-tooltip {
  position: absolute;
  min-width: min(210px, calc(100% - 16px));
  max-width: min(270px, calc(100% - 16px));
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--em-border);
  background: color-mix(in srgb, var(--em-panel) 90%, transparent);
  backdrop-filter: blur(12px);
  box-shadow: var(--em-shadow-md);
  pointer-events: none;
  z-index: 5;
  display: grid;
  gap: 8px;
}

.tooltip-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--em-text);
}

.in-progress-badge {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 11px;
  font-weight: 700;
}

.tooltip-series {
  display: grid;
  gap: 5px;
}

.tooltip-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: var(--em-text-soft);
}

.tooltip-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.tooltip-label i {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  display: inline-block;
}

.tooltip-row strong {
  color: var(--em-text);
  font-weight: 700;
}

.tooltip-footer {
  padding-top: 7px;
  border-top: 1px solid var(--em-border);
  display: grid;
  gap: 4px;
  font-size: 11px;
  color: var(--em-muted);
}

.tooltip-meta-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}

.tooltip-unreported {
  margin: 0;
  color: var(--em-warning);
  font-weight: 600;
}

.tooltip-drill-hint {
  margin: 0;
  color: var(--em-accent-strong);
}

.chart-footnote {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--em-muted);
}

.footnote-dash {
  width: 22px;
  border-top: 2px dashed var(--em-accent);
}
</style>
