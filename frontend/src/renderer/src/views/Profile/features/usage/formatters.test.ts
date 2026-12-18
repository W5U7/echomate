import { describe, expect, it } from 'vitest'

import {
  coerceGranularity,
  computeDateSpanDays,
  computeNiceYAxisTicks,
  formatCompactNumber,
  formatExactNumber,
  formatTimeZoneOffsetLabel,
  formatUsdCurrency,
  getGranularityOptions
} from './formatters'

describe('usage formatters & granularity rules', () => {
  it('formats compact and exact numbers cleanly', () => {
    expect(formatCompactNumber(0)).toBe('0')
    expect(formatCompactNumber(842)).toBe('842')
    expect(formatCompactNumber(1_250)).toBe('1.3K')
    expect(formatCompactNumber(1_240_000)).toBe('1.24M')
    expect(formatExactNumber(142_300)).toBe('142,300')
  })

  it('adapts USD precision to 4 decimals for small sub-$0.05 peaks', () => {
    expect(formatUsdCurrency(0.42, 1.2)).toBe('$0.42')
    expect(formatUsdCurrency(0.0025, 0.012)).toBe('$0.0025')
    expect(formatUsdCurrency(0, 0)).toBe('$0.00')
  })

  it('enforces granularity constraints for wide (>7d) and single-day ranges', () => {
    const options30d = getGranularityOptions('30d')
    expect(options30d.find((o) => o.value === '1h')?.disabled).toBe(true)
    expect(options30d.find((o) => o.value === '1d')?.disabled).toBe(false)
    expect(coerceGranularity('1h', '30d')).toBe('1d')

    const optionsToday = getGranularityOptions('today')
    expect(optionsToday.find((o) => o.value === '1w')?.disabled).toBe(true)
    expect(optionsToday.find((o) => o.value === '1h')?.disabled).toBe(false)
    expect(coerceGranularity('1w', 'today')).toBe('1h')

    expect(coerceGranularity('1h', 'custom', '2026-12-01', '2026-12-15')).toBe('1d')
    expect(coerceGranularity('1h', 'custom', '2026-12-12', '2026-12-18')).toBe('1h')
  })

  it('computes 0-based nice Y-axis ticks', () => {
    const ticksZero = computeNiceYAxisTicks(0)
    expect(ticksZero[0]).toBe(0)
    expect(ticksZero[ticksZero.length - 1]).toBe(1)

    const ticksLarge = computeNiceYAxisTicks(265_000, 4)
    expect(ticksLarge[0]).toBe(0)
    expect(ticksLarge[ticksLarge.length - 1]).toBeGreaterThanOrEqual(265_000)
  })

  it('computes timezone offset for the requested IANA zone rather than local browser zone', () => {
    const ref = new Date('2026-12-18T12:00:00Z')
    expect(formatTimeZoneOffsetLabel('UTC', ref)).toBe('UTC (UTC+0)')
    expect(formatTimeZoneOffsetLabel('Asia/Shanghai', ref)).toBe('Asia/Shanghai (UTC+8)')
    expect(computeDateSpanDays('custom', '2026-03-01', '2026-03-31')).toBe(31)
  })
})
