export const LIVE2D_MODEL_IDS = ['default', 'pixel-cat', 'pixel-dog', 'pixel-slime'] as const
export type Live2DModelId = (typeof LIVE2D_MODEL_IDS)[number]

export const DEFAULT_LIVE2D_MODEL_ID: Live2DModelId = 'default'

export const LIVE2D_ACTIVITIES = ['idle', 'thinking', 'talking', 'error'] as const
export type Live2DActivity = (typeof LIVE2D_ACTIVITIES)[number]

export const LIVE2D_EMOTIONS = ['calm', 'sad', 'angry', 'happy', 'disappointed'] as const
export type Live2DEmotion = (typeof LIVE2D_EMOTIONS)[number]

export const LIVE2D_PET_SCALE_OPTIONS = [
  { value: 0.25, label: '25%' },
  { value: 0.5, label: '50%' },
  { value: 0.8, label: '80%' },
  { value: 1, label: '100%' },
  { value: 1.2, label: '120%' },
  { value: 1.5, label: '150%' }
] as const
export type Live2DPetScaleMultiplier = (typeof LIVE2D_PET_SCALE_OPTIONS)[number]['value']
export const DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER: Live2DPetScaleMultiplier = 1

export function isLive2DModelId(value: unknown): value is Live2DModelId {
  return typeof value === 'string' && LIVE2D_MODEL_IDS.includes(value as Live2DModelId)
}

export function assertLive2DModelId(value: unknown): Live2DModelId {
  if (!isLive2DModelId(value)) {
    throw new Error(`INVALID_LIVE2D_MODEL_ID:${String(value)}`)
  }
  return value
}

export function isLive2DEmotion(value: unknown): value is Live2DEmotion {
  return typeof value === 'string' && LIVE2D_EMOTIONS.includes(value as Live2DEmotion)
}

export function isLive2DPetScaleMultiplier(value: unknown): value is Live2DPetScaleMultiplier {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    LIVE2D_PET_SCALE_OPTIONS.some((option) => option.value === value)
  )
}

export function assertLive2DPetScaleMultiplier(value: unknown): Live2DPetScaleMultiplier {
  if (!isLive2DPetScaleMultiplier(value)) {
    throw new Error(`INVALID_LIVE2D_PET_SCALE:${String(value)}`)
  }
  return value
}
