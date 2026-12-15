import type { Live2DActivity, Live2DEmotion } from '@shared/live2dModelContract'

export const LIVE2D_ACTIVITY_OPTIONS: Array<{ value: Live2DActivity; label: string }> = [
  { value: 'idle', label: '待机' },
  { value: 'thinking', label: '思考' },
  { value: 'talking', label: '说话' },
  { value: 'error', label: '异常' }
]

export const LIVE2D_EMOTION_OPTIONS: Array<{ value: Live2DEmotion; label: string }> = [
  { value: 'calm', label: '平静' },
  { value: 'happy', label: '开心' },
  { value: 'sad', label: '伤心' },
  { value: 'angry', label: '生气' },
  { value: 'disappointed', label: '失望' }
]

interface Live2DPreviewStatus {
  activity: Live2DActivity
  expressionId: string | null
  expressionLabel: string | null
  modelName: string
}

export function formatLive2DPreviewStatus(status: Live2DPreviewStatus): string {
  const expressionLabel = status.expressionLabel || '无表情配置'
  const expressionText = status.expressionId
    ? `${status.expressionId} ${expressionLabel}`
    : expressionLabel
  if (status.activity === 'talking') return `说话中 · ${status.modelName} · ${expressionText}`

  const activity = LIVE2D_ACTIVITY_OPTIONS.find((option) => option.value === status.activity)
  return `${activity?.label || '待机'} · ${status.modelName} · ${expressionText}`
}
