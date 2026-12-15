import type { Rectangle } from 'electron'

import type { Live2DPetScaleMultiplier } from '../../shared/live2dModelContract'

export const DEFAULT_LIVE2D_PET_WIDTH = 360
export const DEFAULT_LIVE2D_PET_HEIGHT = 520
export const LIVE2D_PET_WORK_AREA_MARGIN = 32

export interface Live2DPetScreenGeometryPort {
  getPrimaryDisplay(): { workArea: Rectangle }
  getDisplayMatching(bounds: Rectangle): { workArea: Rectangle }
}

export function getLive2DPetSize(scaleMultiplier: Live2DPetScaleMultiplier): {
  width: number
  height: number
} {
  return {
    width: Math.round(DEFAULT_LIVE2D_PET_WIDTH * scaleMultiplier),
    height: Math.round(DEFAULT_LIVE2D_PET_HEIGHT * scaleMultiplier)
  }
}

export function getDefaultLive2DPetBounds(
  screen: Live2DPetScreenGeometryPort,
  scaleMultiplier: Live2DPetScaleMultiplier
): Rectangle {
  const workArea = screen.getPrimaryDisplay().workArea
  const size = getLive2DPetSize(scaleMultiplier)
  return {
    width: size.width,
    height: size.height,
    x: Math.round(workArea.x + workArea.width - size.width - LIVE2D_PET_WORK_AREA_MARGIN),
    y: Math.round(workArea.y + workArea.height - size.height - LIVE2D_PET_WORK_AREA_MARGIN)
  }
}

export function resolveLive2DPetBounds(
  screen: Live2DPetScreenGeometryPort,
  scaleMultiplier: Live2DPetScaleMultiplier,
  input?: Rectangle
): Rectangle {
  const fallback = getDefaultLive2DPetBounds(screen, scaleMultiplier)
  if (!input) return fallback

  const size = getLive2DPetSize(scaleMultiplier)
  const workArea = screen.getDisplayMatching({
    x: input.x,
    y: input.y,
    width: size.width,
    height: size.height
  }).workArea

  return {
    x: Math.round(
      clampNumber(
        input.x,
        workArea.x,
        Math.max(workArea.x, workArea.x + workArea.width - size.width)
      )
    ),
    y: Math.round(
      clampNumber(
        input.y,
        workArea.y,
        Math.max(workArea.y, workArea.y + workArea.height - size.height)
      )
    ),
    width: size.width,
    height: size.height
  }
}

export function resolveScaledLive2DPetBounds(
  screen: Live2DPetScreenGeometryPort,
  currentBounds: Rectangle,
  scaleMultiplier: Live2DPetScaleMultiplier
): Rectangle {
  const nextSize = getLive2DPetSize(scaleMultiplier)
  return resolveLive2DPetBounds(screen, scaleMultiplier, {
    x: Math.round(currentBounds.x + currentBounds.width / 2 - nextSize.width / 2),
    y: Math.round(currentBounds.y + currentBounds.height - nextSize.height),
    width: nextSize.width,
    height: nextSize.height
  })
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
