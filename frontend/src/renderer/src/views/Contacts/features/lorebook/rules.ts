import type {
  LorebookEntry,
  LorebookEntryPayload,
  LorebookTriggerType
} from '@renderer/types/lorebookServiceType'

export interface LorebookForm {
  title: string
  content: string
  trigger_type: LorebookTriggerType
  regex_pattern: string
  priority: number
  token_budget: number
  enabled: boolean
}

export const LOREBOOK_TRIGGER_TYPE_LABELS: Record<LorebookTriggerType, string> = {
  keyword: '关键词',
  regex: '正则',
  always: '常驻'
}

export function createLorebookForm(entry?: LorebookEntry | null): LorebookForm {
  return {
    title: entry?.title ?? '',
    content: entry?.content ?? '',
    trigger_type: entry?.trigger_type ?? 'keyword',
    regex_pattern: entry?.regex_pattern ?? '',
    priority: entry?.priority ?? 50,
    token_budget: entry?.token_budget ?? 200,
    enabled: entry?.enabled ?? true
  }
}

export function buildLorebookPayload(form: LorebookForm, keysText: string): LorebookEntryPayload {
  const title = form.title.trim()
  const content = form.content.trim()
  const keys = normalizeLorebookKeys(keysText)
  const regexPattern = form.regex_pattern.trim()

  if (!title) throw new Error('请填写标题')
  if (!content) throw new Error('请填写内容')
  if (form.trigger_type === 'keyword' && !keys.length) throw new Error('请填写关键词')
  if (form.trigger_type === 'regex' && !regexPattern) throw new Error('请填写正则')

  return {
    title,
    content,
    trigger_type: form.trigger_type,
    keys: form.trigger_type === 'keyword' ? keys : [],
    regex_pattern: form.trigger_type === 'regex' ? regexPattern : null,
    priority: clampInteger(form.priority, 0, 100, 50),
    token_budget: clampInteger(form.token_budget, 1, 2000, 200),
    enabled: form.enabled
  }
}

export function normalizeLorebookKeys(value: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value.split(/[,，\n]/)) {
    const key = item.trim()
    if (!key) continue
    const lowered = key.toLowerCase()
    if (seen.has(lowered)) continue
    seen.add(lowered)
    result.push(key.slice(0, 80))
  }
  return result
}

export function sortLorebookEntries(entries: LorebookEntry[]): LorebookEntry[] {
  return [...entries].sort(
    (a, b) => b.priority - a.priority || lorebookEntryTime(b) - lorebookEntryTime(a)
  )
}

function clampInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.round(value)))
}

function lorebookEntryTime(entry: LorebookEntry): number {
  const time = new Date(entry.updated_at).getTime()
  return Number.isNaN(time) ? 0 : time
}
