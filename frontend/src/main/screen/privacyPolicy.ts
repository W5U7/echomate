export type ScreenObservationCaptureRule = {
  id: string
  appKey: string
  titlePattern?: string | null
  displayLabel: string
}

export const DEFAULT_PRIVACY_DENYLIST_PATTERNS: readonly string[] = [
  '1password',
  'bitwarden',
  'keepass',
  'lastpass',
  'dashlane',
  'enpass',
  'incognito',
  'inprivate',
  '无痕',
  '隐私浏览',
  'private browsing',
  'credential',
  '凭据',
  'keychain',
  '钥匙串',
  '网银',
  '网上银行',
  '支付宝',
  'wechat pay',
  '微信支付',
  'paypal',
  'private key',
  '私钥',
  '助记词',
  'seed phrase',
  'authenticator',
  '密码管理',
  'password manager'
]

export type WindowIdentityCandidate = {
  title?: string | null
  appName?: string | null
  processPath?: string | null
}

export function normalizeAppKey(value: string | null | undefined): string {
  if (!value) return ''
  const trimmed = value.trim().toLowerCase()
  if (!trimmed) return ''
  const baseName = trimmed.split(/[\\/]/).pop() ?? trimmed
  return baseName.replace(/\.(exe|app)$/i, '')
}

export function normalizeDenylistPatterns(patterns: readonly string[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const raw of patterns) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim().toLowerCase()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    normalized.push(trimmed)
  }
  return normalized
}

export function matchesPrivacyDenylist(
  candidate: WindowIdentityCandidate,
  patterns: readonly string[] = DEFAULT_PRIVACY_DENYLIST_PATTERNS
): boolean {
  const haystacks = [candidate.title, candidate.appName, candidate.processPath]
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.toLowerCase())

  if (haystacks.length === 0) return false

  for (const rawPattern of patterns) {
    const pattern = rawPattern.trim().toLowerCase()
    if (!pattern) continue
    if (haystacks.some((text) => matchesPattern(text, pattern))) {
      return true
    }
  }

  return false
}

export function matchesAllowlistRule(
  candidate: WindowIdentityCandidate,
  rule: ScreenObservationCaptureRule
): boolean {
  const expectedAppKey = normalizeAppKey(rule.appKey)
  if (!expectedAppKey) return false

  const candidateKeys = [
    normalizeAppKey(candidate.appName),
    normalizeAppKey(candidate.processPath)
  ].filter((key) => key.length > 0)

  const appMatched = candidateKeys.some(
    (key) => key === expectedAppKey || key.includes(expectedAppKey)
  )
  if (!appMatched) return false

  const titlePattern = rule.titlePattern?.trim().toLowerCase()
  if (!titlePattern) return true

  const candidateTitle = (candidate.title ?? '').toLowerCase()
  return matchesPattern(candidateTitle, titlePattern)
}

export function matchesAnyAllowlistRule(
  candidate: WindowIdentityCandidate,
  rules: readonly ScreenObservationCaptureRule[]
): boolean {
  return rules.some((rule) => matchesAllowlistRule(candidate, rule))
}

function matchesPattern(text: string, pattern: string): boolean {
  if (!pattern.includes('*')) {
    return text.includes(pattern)
  }
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(escaped, 'i').test(text)
}
