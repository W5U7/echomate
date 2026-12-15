import {
  resolveLive2DModelConfig,
  type Live2DExpressionId,
  type Live2DModelId
} from '@renderer/services/live2dModelRegistry'
import type { Live2DEmotion } from '@shared/live2dModelContract'

export interface Live2DExpressionTarget {
  expression: (expressionId: Live2DExpressionId) => Promise<boolean>
}

export function resolveLive2DExpressionId(
  modelId: Live2DModelId,
  emotion: Live2DEmotion,
  expressionOverride: Live2DExpressionId | null
): Live2DExpressionId | null {
  if (expressionOverride) return expressionOverride
  return resolveLive2DModelConfig(modelId).expressionByEmotion[emotion] ?? null
}

export async function driveLive2DExpression(
  target: Live2DExpressionTarget,
  expressionId: Live2DExpressionId
): Promise<void> {
  const applied = await target.expression(expressionId)
  if (!applied) throw new Error(`LIVE2D_EXPRESSION_NOT_FOUND:${expressionId}`)
}
