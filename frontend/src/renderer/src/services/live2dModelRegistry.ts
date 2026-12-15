import type { CharacterItem } from '@renderer/types/characterServiceType'
import { resolveRendererPublicAssetUrl } from '@renderer/services/rendererPublicAssetUrl'
import {
  assertLive2DModelId,
  isLive2DEmotion,
  type Live2DEmotion,
  type Live2DExpressionId,
  type Live2DModelId
} from '@shared/live2dModelContract'

export {
  DEFAULT_LIVE2D_MODEL_ID,
  assertLive2DModelId,
  isLive2DExpressionId,
  isLive2DModelId
} from '@shared/live2dModelContract'
export type { Live2DExpressionId, Live2DModelId } from '@shared/live2dModelContract'

export type Live2DMotionGroup = 'Idle' | 'TapBody'
export type Live2DMotionId = `${Live2DMotionGroup}:${number}`

export interface Live2DMotionConfig {
  id: Live2DMotionId
  group: Live2DMotionGroup
  index: number
  label: string
}

export interface Live2DMotionRequest {
  group: Live2DMotionGroup
  index: number
  sequence: number
}

interface Live2DScaleConfig {
  previewScale: number
  previewYOffset: number
  petScale: number
  petYOffset: number
}

export interface Live2DModelConfig extends Live2DScaleConfig {
  id: Live2DModelId
  name: string
  modelUrl: string
  expressionIds: readonly Live2DExpressionId[]
  expressionLabels: Readonly<Record<string, string>>
  expressionByEmotion: Partial<Record<Live2DEmotion, Live2DExpressionId>>
  motions: readonly Live2DMotionConfig[]
}

export interface Live2DModelManifest {
  id: Live2DModelId
  name: string
  modelFile: string
  expressionIds?: readonly string[]
  expressionLabels?: Readonly<Record<string, string>>
  expressionByEmotion?: Partial<Record<string, string>>
  motions?: readonly { group: Live2DMotionGroup; count: number; label: string }[]
  previewScale?: number
  previewYOffset?: number
  petScale?: number
  petYOffset?: number
}

const DEFAULT_SCALE_CONFIG: Live2DScaleConfig = {
  previewScale: 0.92,
  previewYOffset: 0.56,
  petScale: 1.08,
  petYOffset: 0.52
}

const MANIFEST_MODULES = import.meta.glob<Live2DModelManifest>(
  '../../../public/live2d/*/manifest.json',
  { eager: true, import: 'default' }
)

export const LIVE2D_MODEL_REGISTRY: Record<Live2DModelId, Live2DModelConfig> = Object.fromEntries(
  Object.entries(MANIFEST_MODULES).map(([manifestPath, manifest]) => {
    const config = createModelConfigFromManifest(manifestPath, manifest)
    return [config.id, config]
  })
)

export const LIVE2D_MODEL_IDS = Object.keys(LIVE2D_MODEL_REGISTRY)
export const DEFAULT_INSTALLED_LIVE2D_MODEL_ID: Live2DModelId | null = LIVE2D_MODEL_IDS[0] ?? null

export const LIVE2D_MODEL_OPTIONS = LIVE2D_MODEL_IDS.map((modelId) => {
  const model = LIVE2D_MODEL_REGISTRY[modelId]
  const supportsAutomaticExpressions = Object.keys(model.expressionByEmotion).length > 0

  return {
    id: modelId,
    name: model.name,
    label: supportsAutomaticExpressions ? model.name : `${model.name}（不支持自动表情）`,
    supportsAutomaticExpressions
  }
})

export function tryResolveLive2DModelConfig(modelId: Live2DModelId): Live2DModelConfig | null {
  return LIVE2D_MODEL_REGISTRY[modelId] ?? null
}

export function resolveLive2DModelConfig(modelId: Live2DModelId): Live2DModelConfig {
  const config = tryResolveLive2DModelConfig(modelId)
  if (!config) {
    throw new Error(`LIVE2D_MODEL_NOT_INSTALLED:${modelId}`)
  }
  return config
}

export function resolveCharacterLive2DModelId(character: CharacterItem): Live2DModelId {
  if (!character.profile) {
    throw new Error(`CHARACTER_PROFILE_REQUIRED:${character.id}`)
  }
  return assertLive2DModelId(character.profile.reply_strategy.live2d.model_id)
}

export function resolveLive2DMotionConfig(
  modelId: Live2DModelId,
  motionId: Live2DMotionId
): Live2DMotionConfig {
  const motion = resolveLive2DModelConfig(modelId).motions.find((item) => item.id === motionId)
  if (!motion) {
    throw new Error(`INVALID_LIVE2D_MOTION_ID:${modelId}:${motionId}`)
  }
  return motion
}

function createModelConfigFromManifest(
  manifestPath: string,
  manifest: Live2DModelManifest
): Live2DModelConfig {
  const folderName = directoryNameFromManifestPath(manifestPath)
  const modelId = assertLive2DModelId(manifest.id)
  if (folderName !== modelId) {
    throw new Error(`LIVE2D_MANIFEST_ID_MISMATCH:${folderName}:${modelId}`)
  }
  if (!manifest.name.trim()) {
    throw new Error(`LIVE2D_MANIFEST_NAME_MISSING:${modelId}`)
  }
  const modelFile = manifest.modelFile.trim()
  if (
    !modelFile ||
    modelFile.includes('/') ||
    modelFile.includes('\\') ||
    modelFile.includes('..')
  ) {
    throw new Error(`LIVE2D_MANIFEST_MODEL_FILE_INVALID:${modelId}:${manifest.modelFile}`)
  }

  const expressionIds = (manifest.expressionIds ?? []).map((item) => {
    if (typeof item !== 'string' || item.length === 0) {
      throw new Error(`LIVE2D_MANIFEST_EXPRESSION_INVALID:${modelId}:${String(item)}`)
    }
    return item
  })
  const expressionLabels = manifest.expressionLabels ?? {}
  const expressionByEmotion = normalizeEmotionMap(
    modelId,
    manifest.expressionByEmotion,
    expressionIds
  )

  return {
    id: modelId,
    name: manifest.name.trim(),
    modelUrl: resolveRendererPublicAssetUrl(`live2d/${modelId}/${modelFile}`),
    expressionIds,
    expressionLabels,
    expressionByEmotion,
    motions: createMotionOptions(manifest.motions ?? []),
    ...createScaleConfig({
      previewScale: manifest.previewScale,
      previewYOffset: manifest.previewYOffset,
      petScale: manifest.petScale,
      petYOffset: manifest.petYOffset
    })
  }
}

function normalizeEmotionMap(
  modelId: Live2DModelId,
  raw: Partial<Record<string, string>> | undefined,
  expressionIds: readonly string[]
): Partial<Record<Live2DEmotion, Live2DExpressionId>> {
  if (!raw) return {}
  const mapped: Partial<Record<Live2DEmotion, Live2DExpressionId>> = {}
  for (const [emotion, expressionId] of Object.entries(raw)) {
    if (!isLive2DEmotion(emotion)) {
      throw new Error(`LIVE2D_MANIFEST_EMOTION_INVALID:${modelId}:${emotion}`)
    }
    if (!expressionId || !expressionIds.includes(expressionId)) {
      throw new Error(
        `LIVE2D_MANIFEST_EMOTION_EXPRESSION_MISSING:${modelId}:${emotion}:${expressionId}`
      )
    }
    mapped[emotion] = expressionId
  }
  return mapped
}

function directoryNameFromManifestPath(manifestPath: string): string {
  const match = manifestPath.replaceAll('\\', '/').match(/\/live2d\/([^/]+)\/manifest\.json$/)
  if (!match) {
    throw new Error(`INVALID_LIVE2D_MANIFEST_PATH:${manifestPath}`)
  }
  return match[1]
}

function createMotionOptions(
  groups: readonly { group: Live2DMotionGroup; count: number; label: string }[]
): Live2DMotionConfig[] {
  return groups.flatMap(({ group, count, label }) => {
    if (group !== 'Idle' && group !== 'TapBody') {
      throw new Error(`INVALID_LIVE2D_MOTION_GROUP:${group}`)
    }
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`INVALID_LIVE2D_MOTION_COUNT:${group}:${count}`)
    }

    return Array.from({ length: count }, (_, index) => ({
      id: `${group}:${index}` as Live2DMotionId,
      group,
      index,
      label: count === 1 ? label : `${label} ${String(index + 1).padStart(2, '0')}`
    }))
  })
}

function createScaleConfig(input: Partial<Live2DScaleConfig> = {}): Live2DScaleConfig {
  const scaleConfig = { ...DEFAULT_SCALE_CONFIG, ...omitUndefined(input) }
  assertPositiveFiniteNumber('previewScale', scaleConfig.previewScale)
  assertUnitNumber('previewYOffset', scaleConfig.previewYOffset)
  assertPositiveFiniteNumber('petScale', scaleConfig.petScale)
  assertUnitNumber('petYOffset', scaleConfig.petYOffset)
  return scaleConfig
}

function omitUndefined<T extends object>(input: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined)
  ) as Partial<T>
}

function assertPositiveFiniteNumber(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`INVALID_LIVE2D_SCALE_CONFIG:${name}:${value}`)
  }
}

function assertUnitNumber(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`INVALID_LIVE2D_SCALE_CONFIG:${name}:${value}`)
  }
}
