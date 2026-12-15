export { formatDebugDateTime as formatDate } from '@renderer/utils/debugDateTime'

export function statusLabel(value: string): string {
  if (value === 'queued') return '已入队'
  if (value === 'processing') return '处理中'
  if (value === 'completed') return '已完成'
  if (value === 'ready') return '待截图'
  if (value === 'consumed') return '已使用'
  if (value === 'failed') return '失败'
  if (value === 'cancelled') return '已取消'
  if (value === 'skipped') return '已跳过'
  return value || '-'
}

export function roleLabel(value: string): string {
  if (value === 'system') return 'System'
  if (value === 'user') return 'User'
  if (value === 'assistant') return 'Assistant'
  return value || '-'
}

export function messageContent(value: unknown): string {
  if (typeof value === 'string') return value
  return stringify(value)
}

export function stringify(value: unknown): string {
  if (value === null || value === undefined) return '-'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}
