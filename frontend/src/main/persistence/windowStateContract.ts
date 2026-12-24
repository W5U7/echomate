import type { MainWindowCloseBehavior } from '../../shared/electronIpcContract'
import { isRecord } from '../../shared/guards'
import {
  assertLive2DPetScaleMultiplier,
  type Live2DPetScaleMultiplier
} from '../../shared/live2dModelContract'
import {
  isPetRendererPreferences,
  type PetRendererPreferences
} from '../../shared/petRendererContract'

export const MAIN_WINDOW_SETTINGS_FILE_NAME = 'main-window-settings.json'
export const LIVE2D_PET_WINDOW_STATE_FILE_NAME = 'live2d-pet-window.json'

export type { MainWindowCloseBehavior }

export type MainWindowSettings = {
  closeBehavior?: MainWindowCloseBehavior
}

export type PersistedWindowBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type Live2DPetWindowState = {
  bounds?: PersistedWindowBounds
  alwaysOnTop?: boolean
  gravityEnabled?: boolean
  windowPerchEnabled?: boolean
  workRhythmEnabled?: boolean
  scaleMultiplier?: Live2DPetScaleMultiplier
  rendererPreferences?: PetRendererPreferences
}

export function decodeMainWindowSettings(value: unknown): MainWindowSettings {
  if (!isRecord(value)) {
    throw new Error('INVALID_MAIN_WINDOW_SETTINGS')
  }
  assertExactKeys(value, ['closeBehavior'], 'INVALID_MAIN_WINDOW_SETTINGS_FIELDS')

  return {
    closeBehavior: readMainWindowCloseBehavior(value.closeBehavior)
  }
}

export function parseMainWindowSettings(json: string): MainWindowSettings {
  return decodeMainWindowSettings(JSON.parse(json) as unknown)
}

export function serializeMainWindowSettings(settings: MainWindowSettings): string {
  assertExactKeys(settings, ['closeBehavior'], 'INVALID_MAIN_WINDOW_SETTINGS_FIELDS')
  return JSON.stringify(
    {
      closeBehavior: settings.closeBehavior
    },
    null,
    2
  )
}

const LIVE2D_PET_WINDOW_STATE_KEYS = [
  'bounds',
  'alwaysOnTop',
  'gravityEnabled',
  'windowPerchEnabled',
  'workRhythmEnabled',
  'scaleMultiplier',
  'rendererPreferences'
] as const

export function decodeLive2DPetWindowState(value: unknown): Live2DPetWindowState {
  if (!isRecord(value)) {
    throw new Error('INVALID_LIVE2D_PET_WINDOW_STATE')
  }
  assertExactKeys(value, LIVE2D_PET_WINDOW_STATE_KEYS, 'INVALID_LIVE2D_PET_WINDOW_STATE_FIELDS')

  const windowPerchEnabled = readPersistedBooleanFlag(
    value.windowPerchEnabled,
    'INVALID_LIVE2D_PET_WINDOW_PERCH_ENABLED'
  )
  const workRhythmEnabled = readPersistedBooleanFlag(
    value.workRhythmEnabled,
    'INVALID_LIVE2D_PET_WORK_RHYTHM_ENABLED'
  )

  return {
    bounds: readPersistedWindowBounds(value.bounds),
    alwaysOnTop: readPersistedAlwaysOnTop(value.alwaysOnTop),
    gravityEnabled: readPersistedGravityEnabled(value.gravityEnabled),
    ...(windowPerchEnabled !== undefined ? { windowPerchEnabled } : {}),
    ...(workRhythmEnabled !== undefined ? { workRhythmEnabled } : {}),
    scaleMultiplier: readPersistedScaleMultiplier(value.scaleMultiplier),
    rendererPreferences: readPersistedRendererPreferences(value.rendererPreferences)
  }
}

export function parseLive2DPetWindowState(json: string): Live2DPetWindowState {
  return decodeLive2DPetWindowState(JSON.parse(json) as unknown)
}

export function serializeLive2DPetWindowState(state: Live2DPetWindowState): string {
  assertExactKeys(state, LIVE2D_PET_WINDOW_STATE_KEYS, 'INVALID_LIVE2D_PET_WINDOW_STATE_FIELDS')
  const bounds = state.bounds ? readPersistedWindowBounds(state.bounds) : undefined
  const gravityEnabled = readPersistedGravityEnabled(state.gravityEnabled)
  const windowPerchEnabled = readPersistedBooleanFlag(
    state.windowPerchEnabled,
    'INVALID_LIVE2D_PET_WINDOW_PERCH_ENABLED'
  )
  const workRhythmEnabled = readPersistedBooleanFlag(
    state.workRhythmEnabled,
    'INVALID_LIVE2D_PET_WORK_RHYTHM_ENABLED'
  )
  const rendererPreferences = readPersistedRendererPreferences(state.rendererPreferences)

  return JSON.stringify(
    {
      bounds,
      alwaysOnTop: state.alwaysOnTop,
      gravityEnabled,
      ...(windowPerchEnabled !== undefined ? { windowPerchEnabled } : {}),
      ...(workRhythmEnabled !== undefined ? { workRhythmEnabled } : {}),
      scaleMultiplier: state.scaleMultiplier,
      rendererPreferences
    },
    null,
    2
  )
}

function readMainWindowCloseBehavior(value: unknown): MainWindowCloseBehavior | undefined {
  if (value === undefined) return undefined
  if (value !== 'ask' && value !== 'minimize-to-tray' && value !== 'quit') {
    throw new Error('INVALID_MAIN_WINDOW_CLOSE_BEHAVIOR')
  }
  return value
}

function readPersistedScaleMultiplier(value: unknown): Live2DPetScaleMultiplier | undefined {
  if (value === undefined) return undefined
  return assertLive2DPetScaleMultiplier(value)
}

function readPersistedAlwaysOnTop(value: unknown): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') {
    throw new Error('INVALID_LIVE2D_PET_ALWAYS_ON_TOP')
  }
  return value
}

function readPersistedGravityEnabled(value: unknown): boolean | undefined {
  return readPersistedBooleanFlag(value, 'INVALID_LIVE2D_PET_GRAVITY_ENABLED')
}

function readPersistedBooleanFlag(value: unknown, errorCode: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') {
    throw new Error(errorCode)
  }
  return value
}

function readPersistedRendererPreferences(value: unknown): PetRendererPreferences | undefined {
  if (value === undefined) return undefined
  if (!isPetRendererPreferences(value)) {
    throw new Error('INVALID_LIVE2D_PET_RENDERER_PREFERENCES')
  }
  return { ...value }
}

function readPersistedWindowBounds(value: unknown): PersistedWindowBounds | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) {
    throw new Error('INVALID_LIVE2D_PET_BOUNDS')
  }
  assertExactKeys(value, ['x', 'y', 'width', 'height'], 'INVALID_LIVE2D_PET_BOUNDS_FIELDS')

  const { x, y, width, height } = value
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    throw new Error('INVALID_LIVE2D_PET_BOUNDS')
  }

  return {
    x,
    y,
    width,
    height
  }
}

function assertExactKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
  errorCode: string
): void {
  const allowed = new Set(allowedKeys)
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw new Error(errorCode)
  }
}
