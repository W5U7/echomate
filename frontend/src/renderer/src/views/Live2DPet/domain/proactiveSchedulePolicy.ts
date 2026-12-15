import type { Live2DProactiveAttemptResult } from '@renderer/types/live2dProactiveContract'
import type { Live2DProactiveFrequencyConfig } from '@renderer/types/characterServiceType'

export const PET_PERIODIC_RECHECK_MS = 60_000
const HANDLED_SCREEN_SKIP_REASONS = new Set(['screen_unchanged', 'screen_change_not_actionable'])

export function resolvePetProactiveIntervalMs(
  config: Live2DProactiveFrequencyConfig
): number | null {
  if (config.mode === 'silent' || config.probability <= 0) return null
  return Math.max(1, config.interval_minutes) * 60 * 1000
}

export function shouldWaitFullProactiveInterval(result: Live2DProactiveAttemptResult): boolean {
  if (result.status === 'queued') return true
  if (result.status !== 'skipped') return false
  return (
    result.skip_reason === 'probability_missed' ||
    HANDLED_SCREEN_SKIP_REASONS.has(result.skip_reason ?? '')
  )
}

export function resolveNextPetProactiveDelayMs(
  result: Live2DProactiveAttemptResult,
  shouldRecordAttempt: boolean,
  intervalMs: number
): number | undefined {
  const nextCheckMs = secondsToDelayMs(result.next_check_after_seconds)
  if (nextCheckMs !== undefined) return nextCheckMs

  const retryMs = secondsToDelayMs(result.retry_after_seconds)
  if (retryMs !== undefined) return retryMs

  if (shouldRecordAttempt) return intervalMs
  if (result.status === 'skipped') return PET_PERIODIC_RECHECK_MS
  return undefined
}

export function secondsToDelayMs(seconds?: number | null): number | undefined {
  if (seconds === null || seconds === undefined) return undefined
  return Math.max(1, Math.ceil(seconds)) * 1000
}
