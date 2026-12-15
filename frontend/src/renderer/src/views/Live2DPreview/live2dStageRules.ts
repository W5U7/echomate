import type { Live2DActivity } from '@shared/live2dModelContract'

export const LIVE2D_LOADING_MESSAGE = '加载 Live2D...'

export interface Live2DModelPlacement {
  scale: number
  x: number
  y: number
}

export function resolveLive2DStageActivity(
  statusMessage: string,
  activity: Live2DActivity
): Live2DActivity {
  if (statusMessage && statusMessage !== LIVE2D_LOADING_MESSAGE) return 'error'
  return activity
}

export function live2DStageStatusLabel(
  statusMessage: string,
  modelReady: boolean,
  activity: Live2DActivity
): string {
  if (statusMessage && statusMessage !== LIVE2D_LOADING_MESSAGE) return '异常'
  if (!modelReady) return 'Live2D'
  if (activity === 'talking') return '说话中'
  if (activity === 'thinking') return '思考中'
  if (activity === 'error') return '异常'
  return '待机'
}

export function calculateLive2DModelPlacement(
  stageWidth: number,
  stageHeight: number,
  modelWidth: number,
  modelHeight: number,
  modelScale: number,
  modelYOffset: number
): Live2DModelPlacement {
  assertPositiveFiniteNumber('modelScale', modelScale)
  assertUnitNumber('modelYOffset', modelYOffset)

  if (stageWidth <= 0 || stageHeight <= 0) {
    throw new Error(`LIVE2D_STAGE_SIZE_INVALID:${stageWidth}x${stageHeight}`)
  }
  if (
    !Number.isFinite(modelWidth) ||
    modelWidth <= 0 ||
    !Number.isFinite(modelHeight) ||
    modelHeight <= 0
  ) {
    throw new Error(`LIVE2D_MODEL_SIZE_INVALID:${modelWidth}x${modelHeight}`)
  }

  return {
    scale: Math.min(stageWidth / modelWidth, stageHeight / modelHeight) * modelScale,
    x: stageWidth * 0.5,
    y: stageHeight * modelYOffset
  }
}

export function assertCubism4CoreVersion(version?: number): void {
  if (!version) throw new Error('CUBISM_CORE_VERSION_MISSING')
  const major = version >>> 24
  if (major !== 4) {
    throw new Error(`CUBISM_CORE_INCOMPATIBLE:${formatCubismCoreVersion(version)}`)
  }
}

export function formatCubismCoreVersion(version: number): string {
  const major = version >>> 24
  const minor = (version >>> 16) & 0xff
  const patch = version & 0xffff
  return `${major}.${minor}.${patch}`
}

export function live2DStepError(step: string, error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error || '未知错误')
  const wrapped = new Error(`${step}失败：${detail}`)
  if (error instanceof Error) wrapped.stack = error.stack
  return wrapped
}

export function live2DErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || '')
  if (message.includes('CUBISM_CORE_MISSING')) {
    return '缺少 live2dcubismcore.min.js，请按 docs/live2d-setup.md 放到 /Core/cubism4/'
  }
  if (message.includes('LIVE2D_MODEL_NOT_INSTALLED')) {
    return `未安装 Live2D 模型：${message.split(':')[1] || '未知模型'}。请按 docs/live2d-setup.md 添加 manifest.json`
  }
  if (message.includes('LIVE2D_MODEL_URL_MISSING')) {
    return '当前没有可加载的 Live2D 模型。请按 docs/live2d-setup.md 安装 Core 与模型'
  }
  if (message.includes('CUBISM_CORE_INCOMPATIBLE')) {
    const version = message.split(':')[1] || '未知版本'
    return `当前 Cubism Core ${version} 与 pixi-live2d-display 不兼容，请使用 Cubism 4.x Core`
  }
  if (message.includes('CUBISM_CORE_VERSION_MISSING')) return 'Cubism Core 缺少版本信息'
  if (message.includes('Cubism 4 runtime')) return 'Cubism Core 未在插件导入前完成加载'
  if (message.includes('LIVE2D_STAGE_SIZE_INVALID')) {
    return `Live2D 舞台尺寸无效：${message.split(':')[1] || '未知尺寸'}`
  }
  if (message.includes('LIVE2D_MODEL_SIZE_INVALID')) {
    return `Live2D 模型尺寸无效：${message.split(':')[1] || '未知尺寸'}`
  }
  if (message.includes('INVALID_LIVE2D_STAGE_SCALE')) {
    return `Live2D 缩放配置无效：${message.split(':').slice(1).join(':')}`
  }
  if (message.includes('LIVE2D_EXPRESSION_NOT_FOUND')) {
    return `Live2D 表情不存在：${message.split(':')[1] || '未知表情'}`
  }
  if (message.includes('LIVE2D_MOTION_NOT_FOUND')) {
    return `Live2D 动作不存在：${message.split(':').slice(1).join(':')}`
  }
  if (message.includes('model3') || message.includes('/live2d/')) {
    return 'Live2D 模型资源加载失败'
  }
  return `Live2D 初始化失败：${message || '未知错误'}`
}

function assertPositiveFiniteNumber(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`INVALID_LIVE2D_STAGE_SCALE:${name}:${value}`)
  }
}

function assertUnitNumber(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`INVALID_LIVE2D_STAGE_SCALE:${name}:${value}`)
  }
}
