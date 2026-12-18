export {
  formatDebugDateTime as formatDate,
  formatDebugMessageContent as messageContent,
  formatDebugRoleLabel as roleLabel,
  stringifyDebugValue as stringify
} from '@renderer/utils/debugDateTime'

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
