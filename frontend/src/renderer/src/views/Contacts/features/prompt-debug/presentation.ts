import type { LLMRawOutputDebug } from '@renderer/types/debugServiceType'

export function stringifyDebugValue(value: unknown): string {
  if (value === null || value === undefined) return '-'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function promptMessageContent(value: unknown): string {
  return typeof value === 'string' ? value : stringifyDebugValue(value)
}

export function shouldShowParsedJson(output: LLMRawOutputDebug): boolean {
  const parsed = output.parsed_json
  if (!isRecord(parsed)) return false
  const keys = Object.keys(parsed)
  return !(
    keys.length === 1 &&
    keys[0] === 'visible_text' &&
    parsed.visible_text === output.visible_text
  )
}

export function promptRoleLabel(value: string): string {
  if (value === 'user') return 'User'
  if (value === 'assistant') return 'Assistant'
  if (value === 'system') return 'System'
  return value || 'Unknown'
}

export function formatPromptToken(value?: number | null): string {
  return typeof value === 'number' ? String(value) : '-'
}

export function formatPromptScore(value?: number | null): string {
  return typeof value === 'number' ? value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') : '-'
}

export function promptTokenCacheHit(output: LLMRawOutputDebug): string {
  return formatPromptToken(readNumber(output.token_usage?.raw, ['prompt_cache_hit_tokens']))
}

export function promptTokenCacheMiss(output: LLMRawOutputDebug): string {
  return formatPromptToken(readNumber(output.token_usage?.raw, ['prompt_cache_miss_tokens']))
}

export function promptModelName(output: LLMRawOutputDebug): string {
  return readString(output.response_metadata, ['model_name']) ?? '-'
}

export function promptProviderMetadata(output: LLMRawOutputDebug): Record<string, unknown> {
  return output.response_metadata || {}
}

export function hasDebugObjectContent(value: Record<string, unknown>): boolean {
  return Object.keys(value).length > 0
}

function readNumber(source: unknown, path: string[]): number | null {
  let current = source
  for (const key of path) {
    if (!isRecord(current)) return null
    current = current[key]
  }
  return typeof current === 'number' ? current : null
}

function readString(source: unknown, path: string[]): string | null {
  let current = source
  for (const key of path) {
    if (!isRecord(current)) return null
    current = current[key]
  }
  return typeof current === 'string' && current.trim() ? current.trim() : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
