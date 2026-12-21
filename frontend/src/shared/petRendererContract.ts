import { isRecord } from './guards'
import {
  DEFAULT_LIVE2D_MODEL_ID,
  assertLive2DModelId,
  type Live2DActivity,
  type Live2DEmotion,
  type Live2DModelId
} from './live2dModelContract'

export const PIXEL_PET_STYLES = ['cat', 'dog', 'slime'] as const
export type PixelPetStyle = (typeof PIXEL_PET_STYLES)[number]

export const DEFAULT_PIXEL_PET_STYLE: PixelPetStyle = 'cat'

export const PIXEL_PET_MODEL_IDS: Record<PixelPetStyle, Live2DModelId> = {
  cat: 'pixel-cat',
  dog: 'pixel-dog',
  slime: 'pixel-slime'
} as const

const MODEL_ID_TO_PIXEL_STYLE: Readonly<Record<string, PixelPetStyle>> = {
  'pixel-cat': 'cat',
  'pixel-dog': 'dog',
  'pixel-slime': 'slime'
}

export type PetActivity = Live2DActivity
export type PetEmotion = Live2DEmotion

export interface PetRendererPreferences {
  defaultPixelStyle: PixelPetStyle
  pixelStyleOverride: PixelPetStyle | null
}

export type PetRendererPreferencesPatch = Partial<PetRendererPreferences>

export const DEFAULT_PET_RENDERER_PREFERENCES: Readonly<PetRendererPreferences> = Object.freeze({
  defaultPixelStyle: DEFAULT_PIXEL_PET_STYLE,
  pixelStyleOverride: null
})

export interface ResolvedPetRenderTarget {
  pixelStyle: PixelPetStyle
}

export function isPixelPetStyle(value: unknown): value is PixelPetStyle {
  return typeof value === 'string' && PIXEL_PET_STYLES.includes(value as PixelPetStyle)
}

export function isPetRendererPreferences(value: unknown): value is PetRendererPreferences {
  if (!isRecord(value)) return false
  const allowedKeys = new Set(['defaultPixelStyle', 'pixelStyleOverride'])
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false
  return (
    isPixelPetStyle(value.defaultPixelStyle) &&
    (value.pixelStyleOverride === null || isPixelPetStyle(value.pixelStyleOverride))
  )
}

export function isPetRendererPreferencesPatch(
  value: unknown
): value is PetRendererPreferencesPatch {
  if (!isRecord(value)) return false
  const allowedKeys = new Set(['defaultPixelStyle', 'pixelStyleOverride'])
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false
  if (value.defaultPixelStyle !== undefined && !isPixelPetStyle(value.defaultPixelStyle)) {
    return false
  }
  if (
    value.pixelStyleOverride !== undefined &&
    value.pixelStyleOverride !== null &&
    !isPixelPetStyle(value.pixelStyleOverride)
  ) {
    return false
  }
  return true
}

export function normalizePetRendererPreferences(
  value?: Partial<PetRendererPreferences> | null
): PetRendererPreferences {
  const defaultPixelStyle = isPixelPetStyle(value?.defaultPixelStyle)
    ? value.defaultPixelStyle
    : DEFAULT_PET_RENDERER_PREFERENCES.defaultPixelStyle
  const pixelStyleOverride =
    value?.pixelStyleOverride === null
      ? null
      : isPixelPetStyle(value?.pixelStyleOverride)
        ? value.pixelStyleOverride
        : DEFAULT_PET_RENDERER_PREFERENCES.pixelStyleOverride

  return {
    defaultPixelStyle,
    pixelStyleOverride
  }
}

export function pixelStyleToModelId(style: PixelPetStyle): Live2DModelId {
  return PIXEL_PET_MODEL_IDS[style]
}

export function modelIdToPixelStyle(modelId: Live2DModelId): PixelPetStyle | null {
  return MODEL_ID_TO_PIXEL_STYLE[modelId] ?? null
}

export function resolvePetRenderTarget(
  modelId: Live2DModelId,
  options?: {
    preferences?: Partial<PetRendererPreferences>
  }
): ResolvedPetRenderTarget {
  const validModelId = assertLive2DModelId(modelId)
  const preferences = normalizePetRendererPreferences(options?.preferences)
  const parsedPixelStyle =
    validModelId === DEFAULT_LIVE2D_MODEL_ID ? null : modelIdToPixelStyle(validModelId)
  return {
    pixelStyle: preferences.pixelStyleOverride ?? parsedPixelStyle ?? preferences.defaultPixelStyle
  }
}
