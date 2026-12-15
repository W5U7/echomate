export type LoginDaypart = 'morning' | 'noon' | 'afternoon' | 'evening'

const DAYPART_HELLO: Record<LoginDaypart, string> = {
  morning: '早上好。',
  noon: '中午好。',
  afternoon: '下午好。',
  evening: '晚上好。'
}

export function resolveLoginDaypart(now = new Date()): LoginDaypart {
  const hour = now.getHours()
  if (hour >= 5 && hour < 11) return 'morning'
  if (hour >= 11 && hour < 14) return 'noon'
  if (hour >= 14 && hour < 18) return 'afternoon'
  return 'evening'
}

export function formatClockTime(now = new Date()): string {
  const hours = String(now.getHours()).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

export function resolveLoginHello(now = new Date()): string {
  return DAYPART_HELLO[resolveLoginDaypart(now)]
}
