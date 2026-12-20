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
    if (haystacks.some((text) => text.includes(pattern))) {
      return true
    }
  }

  return false
}
