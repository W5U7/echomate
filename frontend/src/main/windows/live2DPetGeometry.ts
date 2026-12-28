import type { Rectangle } from 'electron'

import type { Live2DPetScaleMultiplier } from '../../shared/live2dModelContract'
import {
  resolveGravityPlayBounds,
  resolvePetBodyCollisionInsets,
  resolvePetBodyScreenRect
} from '../../shared/petGravityPhysics'
import type { PixelPetStyle } from '../../shared/petRendererContract'

export const DEFAULT_LIVE2D_PET_WIDTH = 360
export const DEFAULT_LIVE2D_PET_HEIGHT = 520
export const LIVE2D_PET_WORK_AREA_MARGIN = 32

export interface Live2DPetScreenGeometryPort {
  getPrimaryDisplay(): { workArea: Rectangle }
  getDisplayMatching(bounds: Rectangle): { workArea: Rectangle }
}

export interface ResolveLive2DPetBoundsOptions {
  style?: PixelPetStyle
  platform?: string
  alwaysOnTop?: boolean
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
    x: roundInt(workArea.x + workArea.width - size.width - LIVE2D_PET_WORK_AREA_MARGIN),
    y: roundInt(workArea.y + workArea.height - size.height - LIVE2D_PET_WORK_AREA_MARGIN)
  }
}

export function resolveLive2DPetBounds(
  screen: Live2DPetScreenGeometryPort,
  scaleMultiplier: Live2DPetScaleMultiplier,
  input?: Rectangle,
  options?: ResolveLive2DPetBoundsOptions
): Rectangle {
  const fallback = getDefaultLive2DPetBounds(screen, scaleMultiplier)
  if (!input) return fallback

  const size = getLive2DPetSize(scaleMultiplier)
  if (options?.style) {
    if (
      input.width > 0 &&
      input.height > 0 &&
      (input.width !== size.width || input.height !== size.height)
    ) {
      return resolveScaledLive2DPetBounds(screen, input, scaleMultiplier, options)
    }
    const matchSourceRect: Rectangle = {
      x: input.x,
      y: input.y,
      width: input.width > 0 ? input.width : size.width,
      height: input.height > 0 ? input.height : size.height
    }
    const bodyRect = resolvePetBodyScreenRect(matchSourceRect, options.style, {
      platform: options.platform,
      alwaysOnTop: options.alwaysOnTop
    })
    const workArea = screen.getDisplayMatching(bodyRect).workArea
    const playBounds = resolveGravityPlayBounds(workArea, size, {
      style: options.style,
      platform: options.platform,
      alwaysOnTop: options.alwaysOnTop
    })
    return {
      x: roundInt(clampNumber(input.x, playBounds.minX, playBounds.maxX)),
      y: roundInt(clampNumber(input.y, playBounds.minY, playBounds.maxY)),
      width: size.width,
      height: size.height
    }
  }

  const workArea = screen.getDisplayMatching({
    x: input.x,
    y: input.y,
    width: size.width,
    height: size.height
  }).workArea

  return {
    x: roundInt(
      clampNumber(
        input.x,
        workArea.x,
        Math.max(workArea.x, workArea.x + workArea.width - size.width)
      )
    ),
    y: roundInt(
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
  scaleMultiplier: Live2DPetScaleMultiplier,
  options?: ResolveLive2DPetBoundsOptions
): Rectangle {
  const nextSize = getLive2DPetSize(scaleMultiplier)
  if (options?.style) {
    const bodyRect = resolvePetBodyScreenRect(currentBounds, options.style, {
      platform: options.platform,
      alwaysOnTop: options.alwaysOnTop
    })
    const workArea = screen.getDisplayMatching(bodyRect).workArea
    const currentInsets = resolvePetBodyCollisionInsets(currentBounds, options.style, {
      platform: options.platform,
      alwaysOnTop: options.alwaysOnTop
    })
    const nextInsets = resolvePetBodyCollisionInsets(nextSize, options.style, {
      platform: options.platform,
      alwaysOnTop: options.alwaysOnTop
    })
    const bodyCenterX = currentBounds.x + currentInsets.left + currentInsets.bodyWidth / 2
    const feetBottomY = currentBounds.y + currentBounds.height - currentInsets.bottom
    const candidateX = roundInt(bodyCenterX - (nextInsets.left + nextInsets.bodyWidth / 2))
    const candidateY = roundInt(feetBottomY - (nextSize.height - nextInsets.bottom))
    const playBounds = resolveGravityPlayBounds(workArea, nextSize, {
      style: options.style,
      platform: options.platform,
      alwaysOnTop: options.alwaysOnTop
    })
    return {
      x: roundInt(clampNumber(candidateX, playBounds.minX, playBounds.maxX)),
      y: roundInt(clampNumber(candidateY, playBounds.minY, playBounds.maxY)),
      width: nextSize.width,
      height: nextSize.height
    }
  }

  return resolveLive2DPetBounds(screen, scaleMultiplier, {
    x: roundInt(currentBounds.x + currentBounds.width / 2 - nextSize.width / 2),
    y: roundInt(currentBounds.y + currentBounds.height - nextSize.height),
    width: nextSize.width,
    height: nextSize.height
  })
}

function roundInt(value: number): number {
  const rounded = Math.round(value)
  return rounded === 0 ? 0 : rounded
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
