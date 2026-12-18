export function formatDebugDateTime(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (input: number): string => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`
}

export function stringifyDebugValue(value: unknown): string {
  if (value === null || value === undefined) return '-'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

export function formatDebugRoleLabel(value: string, fallback = '-'): string {
  if (value === 'system') return 'System'
  if (value === 'user') return 'User'
  if (value === 'assistant') return 'Assistant'
  return value || fallback
}

export function formatDebugMessageContent(value: unknown): string {
  return typeof value === 'string' ? value : stringifyDebugValue(value)
}
