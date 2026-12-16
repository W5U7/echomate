import {
  DEFAULT_LIVE2D_MODEL_ID,
  isLive2DModelId,
  type Live2DActivity,
  type Live2DEmotion,
  type Live2DModelId
} from './live2dModelContract'

export const PET_RENDERER_TYPES = ['pixel', 'live2d'] as const
export type PetRendererType = (typeof PET_RENDERER_TYPES)[number]

/**
 * Controls whether Live2D renderer UI entries (switches, model selectors, context menu items)
 * are exposed to users. Underlying Live2D rendering code remains preserved for future reuse.
 */
export const LIVE2D_UI_ENABLED = false

export const PET_RENDERER_MODES = ['auto', 'pixel', 'live2d'] as const
export type PetRendererMode = (typeof PET_RENDERER_MODES)[number]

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
  rendererMode: PetRendererMode
  defaultPixelStyle: PixelPetStyle
  pixelStyleOverride: PixelPetStyle | null
  preferredLive2DModelId: Live2DModelId | null
}

export type PetRendererPreferencesPatch = Partial<PetRendererPreferences>

export const DEFAULT_PET_RENDERER_PREFERENCES: Readonly<PetRendererPreferences> = Object.freeze({
  rendererMode: 'auto',
  defaultPixelStyle: DEFAULT_PIXEL_PET_STYLE,
  pixelStyleOverride: null,
  preferredLive2DModelId: null
})

export interface ResolvedPetRenderTarget {
  renderer: PetRendererType
  pixelStyle: PixelPetStyle
  live2dModelId: Live2DModelId | null
  effectiveModelId: Live2DModelId
  resolutionSource:
    | 'pixel-model-id'
    | 'default-pixel-fallback'
    | 'live2d-model-id'
    | 'renderer-override'
}

export function isPixelPetStyle(value: unknown): value is PixelPetStyle {
  return typeof value === 'string' && PIXEL_PET_STYLES.includes(value as PixelPetStyle)
}

export function isPetRendererType(value: unknown): value is PetRendererType {
  return typeof value === 'string' && PET_RENDERER_TYPES.includes(value as PetRendererType)
}

export function isPetRendererMode(value: unknown): value is PetRendererMode {
  return typeof value === 'string' && PET_RENDERER_MODES.includes(value as PetRendererMode)
}

export function isPetRendererPreferences(value: unknown): value is PetRendererPreferences {
  if (!isRecord(value)) return false
  const allowedKeys = new Set([
    'rendererMode',
    'defaultPixelStyle',
    'pixelStyleOverride',
    'preferredLive2DModelId'
  ])
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false
  return (
    isPetRendererMode(value.rendererMode) &&
    isPixelPetStyle(value.defaultPixelStyle) &&
    (value.pixelStyleOverride === null || isPixelPetStyle(value.pixelStyleOverride)) &&
    (value.preferredLive2DModelId === null ||
      (isLive2DModelId(value.preferredLive2DModelId) &&
        !isPixelPetModelId(value.preferredLive2DModelId) &&
        value.preferredLive2DModelId !== DEFAULT_LIVE2D_MODEL_ID))
  )
}

export function isPetRendererPreferencesPatch(
  value: unknown
): value is PetRendererPreferencesPatch {
  if (!isRecord(value)) return false
  const allowedKeys = new Set([
    'rendererMode',
    'defaultPixelStyle',
    'pixelStyleOverride',
    'preferredLive2DModelId'
  ])
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false
  if (value.rendererMode !== undefined && !isPetRendererMode(value.rendererMode)) return false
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
  if (
    value.preferredLive2DModelId !== undefined &&
    value.preferredLive2DModelId !== null &&
    (!isLive2DModelId(value.preferredLive2DModelId) ||
      isPixelPetModelId(value.preferredLive2DModelId) ||
      value.preferredLive2DModelId === DEFAULT_LIVE2D_MODEL_ID)
  ) {
    return false
  }
  return true
}

export function normalizePetRendererPreferences(
  value?: Partial<PetRendererPreferences> | null
): PetRendererPreferences {
  const rendererMode = isPetRendererMode(value?.rendererMode)
    ? value.rendererMode
    : DEFAULT_PET_RENDERER_PREFERENCES.rendererMode
  const defaultPixelStyle = isPixelPetStyle(value?.defaultPixelStyle)
    ? value.defaultPixelStyle
    : DEFAULT_PET_RENDERER_PREFERENCES.defaultPixelStyle
  const pixelStyleOverride =
    value?.pixelStyleOverride === null
      ? null
      : isPixelPetStyle(value?.pixelStyleOverride)
        ? value.pixelStyleOverride
        : DEFAULT_PET_RENDERER_PREFERENCES.pixelStyleOverride
  const preferredLive2DModelId =
    value?.preferredLive2DModelId === null
      ? null
      : isLive2DModelId(value?.preferredLive2DModelId) &&
          !isPixelPetModelId(value.preferredLive2DModelId) &&
          value.preferredLive2DModelId !== DEFAULT_LIVE2D_MODEL_ID
        ? value.preferredLive2DModelId
        : DEFAULT_PET_RENDERER_PREFERENCES.preferredLive2DModelId

  return {
    rendererMode,
    defaultPixelStyle,
    pixelStyleOverride,
    preferredLive2DModelId
  }
}

export function pixelStyleToModelId(style: PixelPetStyle): Live2DModelId {
  return PIXEL_PET_MODEL_IDS[style]
}

export function modelIdToPixelStyle(modelId: Live2DModelId): PixelPetStyle | null {
  return MODEL_ID_TO_PIXEL_STYLE[modelId] ?? null
}

export function isPixelPetModelId(modelId: Live2DModelId): boolean {
  return modelIdToPixelStyle(modelId) !== null
}

export function resolvePetRenderTarget(
  modelId: Live2DModelId,
  options?: {
    preferences?: Partial<PetRendererPreferences>
    installedLive2DModelIds?: readonly Live2DModelId[]
  }
): ResolvedPetRenderTarget {
  const preferences = normalizePetRendererPreferences(options?.preferences)
  const defaultStyle = preferences.defaultPixelStyle
  const styleOverride = preferences.pixelStyleOverride
  const mode = preferences.rendererMode
  const parsedPixelStyle = modelIdToPixelStyle(modelId)
  const installedLive2DIds = (options?.installedLive2DModelIds ?? []).filter(
    (id) => isLive2DModelId(id) && !isPixelPetModelId(id) && id !== DEFAULT_LIVE2D_MODEL_ID
  )

  if (mode === 'pixel') {
    const pixelStyle = styleOverride ?? parsedPixelStyle ?? defaultStyle
    return {
      renderer: 'pixel',
      pixelStyle,
      live2dModelId: null,
      effectiveModelId: pixelStyleToModelId(pixelStyle),
      resolutionSource: 'renderer-override'
    }
  }

  if (mode === 'live2d') {
    const explicitLive2DId =
      parsedPixelStyle === null && modelId !== DEFAULT_LIVE2D_MODEL_ID ? modelId : null
    const candidateLive2dId =
      explicitLive2DId ?? preferences.preferredLive2DModelId ?? installedLive2DIds[0] ?? null

    if (candidateLive2dId === null) {
      return {
        renderer: 'live2d',
        pixelStyle: defaultStyle,
        live2dModelId: null,
        effectiveModelId: DEFAULT_LIVE2D_MODEL_ID,
        resolutionSource: 'renderer-override'
      }
    }

    return {
      renderer: 'live2d',
      pixelStyle: defaultStyle,
      live2dModelId: candidateLive2dId,
      effectiveModelId: candidateLive2dId,
      resolutionSource: 'renderer-override'
    }
  }

  if (parsedPixelStyle !== null) {
    const pixelStyle = styleOverride ?? parsedPixelStyle
    return {
      renderer: 'pixel',
      pixelStyle,
      live2dModelId: null,
      effectiveModelId: pixelStyleToModelId(pixelStyle),
      resolutionSource: styleOverride ? 'renderer-override' : 'pixel-model-id'
    }
  }

  if (modelId === DEFAULT_LIVE2D_MODEL_ID) {
    const pixelStyle = styleOverride ?? defaultStyle
    return {
      renderer: 'pixel',
      pixelStyle,
      live2dModelId: null,
      effectiveModelId: pixelStyleToModelId(pixelStyle),
      resolutionSource: 'default-pixel-fallback'
    }
  }

  return {
    renderer: 'live2d',
    pixelStyle: defaultStyle,
    live2dModelId: modelId,
    effectiveModelId: modelId,
    resolutionSource: 'live2d-model-id'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
