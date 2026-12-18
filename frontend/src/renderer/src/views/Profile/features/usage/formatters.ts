import type {
  UsageCredentialSource,
  UsageGranularity,
  UsagePurpose,
  UsageTimePreset
} from '@renderer/types/llmSettingsType'

export function formatCompactNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0
  if (safe >= 1_000_000) {
    const scaled = safe / 1_000_000
    return `${
      scaled >= 10
        ? scaled.toFixed(1)
        : scaled
            .toFixed(2)
            .replace(/\.00$/, '')
            .replace(/(\.\d)0$/, '$1')
    }M`
  }
  if (safe >= 1_000) {
    const scaled = safe / 1_000
    return `${scaled >= 100 ? Math.round(scaled) : scaled.toFixed(1).replace(/\.0$/, '')}K`
  }
  return String(Math.round(safe))
}

export function formatExactNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0
  return safe.toLocaleString('en-US')
}

export function formatUsdCurrency(value: number, peakInSeries = value): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0
  const peak = Number.isFinite(peakInSeries) ? Math.max(0, peakInSeries) : safe
  if (peak > 0 && peak < 0.05) {
    return `$${safe.toFixed(4)}`
  }
  return `$${safe.toFixed(2)}`
}

export function formatPercent(ratio: number): string {
  const safe = Number.isFinite(ratio) ? Math.max(0, ratio) : 0
  return `${(safe * 100).toFixed(1)}%`
}

export function resolveLocalTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (tz && tz.trim()) return tz.trim()
  } catch {
    // Fallback to UTC
  }
  return 'UTC'
}

export function formatTimeZoneOffsetLabel(tzName: string, refDate: Date = new Date()): string {
  const normalized = (tzName || 'UTC').trim() || 'UTC'
  if (normalized.toUpperCase() === 'UTC' || normalized.toUpperCase() === 'ETC/UTC') {
    return 'UTC (UTC+0)'
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: normalized,
      timeZoneName: 'shortOffset'
    }).formatToParts(refDate)
    const offsetPart = parts.find((part) => part.type === 'timeZoneName')?.value
    if (offsetPart) {
      const utcNormalized = offsetPart === 'GMT' ? 'UTC+0' : offsetPart.replace(/^GMT/, 'UTC')
      return `${normalized} (${utcNormalized})`
    }
  } catch {
    // Fall back to local offset only if Intl timeZone lookup fails
  }
  try {
    const offsetMinutes = -refDate.getTimezoneOffset()
    const sign = offsetMinutes >= 0 ? '+' : '-'
    const absMinutes = Math.abs(offsetMinutes)
    const hours = Math.floor(absMinutes / 60)
    const mins = absMinutes % 60
    const offsetStr =
      mins === 0 ? `UTC${sign}${hours}` : `UTC${sign}${hours}:${String(mins).padStart(2, '0')}`
    return `${normalized} (${offsetStr})`
  } catch {
    return normalized
  }
}

function parseUtcDayMs(isoDate: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const ms = Date.UTC(year, month - 1, day)
  const verify = new Date(ms)
  if (
    verify.getUTCFullYear() !== year ||
    verify.getUTCMonth() !== month - 1 ||
    verify.getUTCDate() !== day
  ) {
    return null
  }
  return ms
}

export function computeDateSpanDays(
  preset: UsageTimePreset,
  startDate?: string,
  endDate?: string
): number {
  if (preset === 'today') return 1
  if (preset === '7d') return 7
  if (preset === '30d') return 30
  if (!startDate || !endDate) return 7
  const startMs = parseUtcDayMs(startDate)
  const endMs = parseUtcDayMs(endDate)
  if (startMs === null || endMs === null || endMs < startMs) return 7
  return Math.round((endMs - startMs) / 86_400_000) + 1
}

export interface GranularityAvailability {
  value: UsageGranularity
  label: string
  disabled: boolean
  disabledReason: string | null
}

export function getGranularityOptions(
  preset: UsageTimePreset,
  startDate?: string,
  endDate?: string
): GranularityAvailability[] {
  const spanDays = computeDateSpanDays(preset, startDate, endDate)
  return [
    {
      value: '1h',
      label: '小时 (1h)',
      disabled: spanDays > 7,
      disabledReason: spanDays > 7 ? '超过 7 天的范围请使用「天」或「周」粒度' : null
    },
    {
      value: '1d',
      label: '天 (1d)',
      disabled: false,
      disabledReason: null
    },
    {
      value: '1w',
      label: '周 (1w)',
      disabled: spanDays <= 1,
      disabledReason: spanDays <= 1 ? '单日范围不支持按周聚合' : null
    }
  ]
}

export function coerceGranularity(
  current: UsageGranularity,
  preset: UsageTimePreset,
  startDate?: string,
  endDate?: string
): UsageGranularity {
  const spanDays = computeDateSpanDays(preset, startDate, endDate)
  if (current === '1h' && spanDays > 7) return '1d'
  if (current === '1w' && spanDays <= 1) return preset === 'today' ? '1h' : '1d'
  return current
}

export function computeNiceYAxisTicks(maxValue: number, tickCount = 4): number[] {
  const safeMax = Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 0
  if (safeMax === 0) {
    return [0, 1]
  }
  const rawStep = safeMax / tickCount
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)))
  const residual = rawStep / magnitude
  let niceStepFactor = 1
  if (residual <= 1) niceStepFactor = 1
  else if (residual <= 2) niceStepFactor = 2
  else if (residual <= 2.5) niceStepFactor = 2.5
  else if (residual <= 5) niceStepFactor = 5
  else niceStepFactor = 10

  const step = niceStepFactor * magnitude
  const niceMax = Math.ceil(safeMax / step) * step
  const ticks: number[] = []
  const count = Math.max(1, Math.round(niceMax / step))
  for (let i = 0; i <= count; i += 1) {
    ticks.push(Number((i * step).toPrecision(10)))
  }
  return ticks
}

export function purposeLabel(purpose: UsagePurpose): string {
  switch (purpose) {
    case 'character_runtime':
      return '角色对话'
    case 'screen_proactive_runtime':
      return '屏幕观察'
    case 'memory_extraction':
      return '记忆提取'
    case 'history_conversation_summary':
      return '历史摘要'
  }
}

export function sourceLabel(source: UsageCredentialSource): string {
  return source === 'byok' ? '自定义 BYOK' : '平台默认额度'
}

export function toLocalIsoDate(d: Date): string {
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
