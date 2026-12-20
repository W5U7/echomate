export interface CompanionUserRef {
  nickname?: string | null
  account?: string | null
}

export type CompanionDaypart = 'morning' | 'noon' | 'afternoon' | 'evening' | 'late-night'

const WELCOME_PREFIX: Record<CompanionDaypart, string> = {
  morning: '早上好',
  noon: '中午好',
  afternoon: '下午好',
  evening: '晚上好',
  'late-night': '夜深了'
}

export function resolveCompanionDaypart(now = new Date()): CompanionDaypart {
  const hour = now.getHours()
  if (hour >= 5 && hour < 11) return 'morning'
  if (hour >= 11 && hour < 14) return 'noon'
  if (hour >= 14 && hour < 18) return 'afternoon'
  if (hour >= 18 && hour < 23) return 'evening'
  return 'late-night'
}

export function formatCompanionDisplayName(user?: CompanionUserRef | null, maxLength = 16): string {
  const raw = user?.nickname?.trim() || user?.account?.trim() || ''
  if (!raw) return ''
  const chars = Array.from(raw)
  if (chars.length <= maxLength) return raw
  return `${chars.slice(0, Math.max(1, maxLength - 1)).join('')}…`
}

export function buildWelcomeBackMessage(user?: CompanionUserRef | null, now = new Date()): string {
  const prefix = WELCOME_PREFIX[resolveCompanionDaypart(now)]
  const name = formatCompanionDisplayName(user)
  return name ? `${prefix}，${name}，欢迎回来～` : `${prefix}，欢迎回来～`
}

export function buildWelcomeNewUserMessage(user?: CompanionUserRef | null): string {
  const name = formatCompanionDisplayName(user)
  return name ? `很高兴认识你，${name}！欢迎来到 EchoMate～` : '很高兴认识你！欢迎来到 EchoMate～'
}

export function buildFarewellMessage(user?: CompanionUserRef | null, now = new Date()): string {
  const hour = now.getHours()
  const isNight = hour >= 22 || hour < 5
  const name = formatCompanionDisplayName(user)
  if (isNight) {
    return name ? `晚安，${name}，早点休息，下次再见～` : '晚安，早点休息，下次再见～'
  }
  return name ? `已安全退出，${name}，下次再见～` : '已安全退出，下次再见～'
}

export function buildCharacterCreatedMessage(characterName?: string | null): string {
  const name = formatCompanionDisplayName({ nickname: characterName })
  return name
    ? `新伙伴「${name}」已就位，来完善 TA 的设定吧～`
    : '新伙伴已就位，来完善 TA 的设定吧～'
}
