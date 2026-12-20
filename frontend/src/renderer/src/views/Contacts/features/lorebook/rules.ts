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
  if (form.trigger_type === 'regex') {
    if (!regexPattern) throw new Error('请填写正则')
    const regexError = validateLorebookRegex(regexPattern)
    if (regexError) throw new Error(regexError)
  }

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

export const MAX_LOREBOOK_REGEX_LENGTH = 256
const QUANTIFIER_PATTERN = /^(?:([*+?])|\{(\d+)(?:,(\d*))?\})[?+]?/
const GROUP_PREFIX_PATTERN = /^\?(?:<=|<!|[:=!]|<[^>]*>|[ims-]+:)?/
const BACKREF_PATTERN = /^\\(?:[1-9]\d?(?!\d)|k<[^>]+>)/
const CHAR_CLASS_PATTERN = /^\[\^?(?:\\.?|[^\]\\])*\]?/s
const ALL_CHAR_CLASS = /^\[(?:\^|\\s\\S|\\S\\s|\\w\\W|\\W\\w|\\d\\D|\\D\\d)\]$/

function readQuantifier(pattern: string, i: number): [boolean, boolean, boolean, number] | null {
  const m = QUANTIFIER_PATTERN.exec(pattern.slice(i))
  if (!m) return null
  if (m[1]) return [m[1] !== '?', true, m[1] !== '?', i + m[0].length]
  const max = m[3] === undefined ? Number(m[2]) : m[3] === '' ? Infinity : Number(m[3])
  return [max > 1, max !== Number(m[2]), max === Infinity, i + m[0].length]
}

export function hasUnsafeLorebookRegex(pattern: string): boolean {
  const stack: boolean[] = []
  let prevWildcard = false
  for (let i = 0; i < pattern.length; ) {
    const ch = pattern[i]
    if (ch === '\\') {
      prevWildcard = false
      const ref = BACKREF_PATTERN.exec(pattern.slice(i))
      i += ref ? ref[0].length : 2
      if (!ref) continue
      const q = readQuantifier(pattern, i)
      if (q?.[0]) return true
      if (q) i = q[3]
      if (stack.length) stack[stack.length - 1] = true
    } else if (ch === '.' || ch === '[') {
      const tok = ch === '.' ? '.' : (CHAR_CLASS_PATTERN.exec(pattern.slice(i))?.[0] ?? '[')
      i += tok.length
      const q = ch === '.' || ALL_CHAR_CLASS.test(tok) ? readQuantifier(pattern, i) : null
      if (q?.[2] && prevWildcard) return true
      prevWildcard = Boolean(q?.[2])
      if (q && stack.length && q[1]) stack[stack.length - 1] = true
      if (q) i = q[3]
    } else if (ch === '(') {
      i += 1 + (GROUP_PREFIX_PATTERN.exec(pattern.slice(i + 1))?.[0].length ?? 0)
      stack.push(false)
    } else if (ch === ')') {
      const hasVar = stack.pop() ?? false
      const q = readQuantifier(pattern, i + 1)
      if (q?.[0] && hasVar) return true
      i = q ? q[3] : i + 1
      if (stack.length && (hasVar || q?.[1])) stack[stack.length - 1] = true
    } else {
      const q = readQuantifier(pattern, i)
      if (q && stack.length && q[1]) stack[stack.length - 1] = true
      if (!q) prevWildcard = false
      i = q ? q[3] : i + 1
    }
  }
  return false
}

export function validateLorebookRegex(pattern: string): string {
  const trimmed = pattern.trim()
  if (!trimmed) return ''
  if (trimmed.length > MAX_LOREBOOK_REGEX_LENGTH) {
    return `正则表达式长度不能超过 ${MAX_LOREBOOK_REGEX_LENGTH} 个字符`
  }
  try {
    new RegExp(trimmed)
  } catch {
    return '正则表达式语法无效，请检查括号与转义字符'
  }
  if (hasUnsafeLorebookRegex(trimmed)) {
    return '正则表达式存在嵌套量词、重复通配符或重复反向引用风险，请简化表达式'
  }
  return ''
}

export function estimateLorebookTokens(content: string): number {
  const trimmed = content.trim()
  if (!trimmed) return 0
  const cjkMatches = trimmed.match(/[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g)
  const cjkCount = cjkMatches ? cjkMatches.length : 0
  const stripped = trimmed.replace(/[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g, ' ')
  const nonCjkTokens = stripped
    .trim()
    .split(/\s+/)
    .filter((segment) => segment.length > 0).length
  return Math.max(1, Math.ceil(cjkCount * 0.72 + nonCjkTokens * 1.3))
}

export function isLorebookFormDirty(
  form: LorebookForm,
  keysText: string,
  baseEntry: LorebookEntry | null
): boolean {
  const baseline = createLorebookForm(baseEntry)
  const baselineKeys = baseEntry ? normalizeLorebookKeys(baseEntry.keys.join(', ')) : []
  const currentKeys = normalizeLorebookKeys(keysText)
  if (
    form.title !== baseline.title ||
    form.content !== baseline.content ||
    form.trigger_type !== baseline.trigger_type ||
    form.regex_pattern !== baseline.regex_pattern ||
    Number(form.priority) !== baseline.priority ||
    Number(form.token_budget) !== baseline.token_budget ||
    form.enabled !== baseline.enabled
  ) {
    return true
  }
  if (baselineKeys.length !== currentKeys.length) return true
  return baselineKeys.some((key, index) => key !== currentKeys[index])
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
