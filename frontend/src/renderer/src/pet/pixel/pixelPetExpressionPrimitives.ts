import {
  PIXEL_PET_GRID_SIZE,
  type PixelPetBodyFrameKey,
  type PixelPetStyleManifest,
  type PixelPetStylePalette
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PixelPetStyle } from '@shared/petRendererContract'

import type {
  PixelBrowStyle,
  PixelEyeStyle,
  PixelMouthStyle,
  PixelPetFramePlan
} from './pixelPetAnimation'

export type PixelPlotter = (x: number, y: number, w: number, h: number, color: string) => void

export interface ResolvedFaceAnchors {
  xShift: number
  yShift: number
  lx: number
  rx: number
  ey: number
  mx: number
  my: number
  browY: number
  noseY: number
  earY: number
  coreX: number
  coreY: number
  crownY: number
}

export function isBackFacingFrame(style: PixelPetStyle, bodyFrame: PixelPetBodyFrameKey): boolean {
  return style === 'cat' && bodyFrame === 'action_0'
}

export function isSideGlanceFrame(
  style: PixelPetStyle,
  bodyFrame: PixelPetBodyFrameKey,
  anatomyState?: string
): boolean {
  return isBackFacingFrame(style, bodyFrame) && parseAnatomyTokens(anatomyState).has('side-glance')
}

export function resolveFaceYShift(style: PixelPetStyle, bodyFrame: PixelPetBodyFrameKey): number {
  if (style === 'slime') {
    if (bodyFrame === 'happy_0') return -6
    if (bodyFrame === 'action_1') return -4
    if (bodyFrame === 'angry' || bodyFrame === 'thinking') return -2
    if (bodyFrame === 'normal_1' || bodyFrame === 'special_0') return 2
    if (bodyFrame === 'happy_1' || bodyFrame === 'disappointed' || bodyFrame === 'action_0') {
      return 4
    }
    if (bodyFrame === 'sad') return 5
    // Keep sleep mouth (mouthY=50 + 3 = 53..56) cleanly inside bright gel well above y=59..60 shadow band
    if (bodyFrame === 'sleep') return 3
    return 0
  }
  if (bodyFrame === 'happy_1' || bodyFrame === 'special_1') return -2
  if (bodyFrame === 'disappointed' || bodyFrame === 'sad') return 2
  if (bodyFrame === 'action_0') return style === 'dog' ? 4 : 2
  if (bodyFrame === 'action_1') return style === 'cat' ? 4 : 2
  if (bodyFrame === 'sleep') return 4
  return 0
}

export function resolveFaceXShift(style: PixelPetStyle, bodyFrame: PixelPetBodyFrameKey): number {
  if (bodyFrame === 'thinking' && style === 'cat') return 2
  if (bodyFrame === 'thinking' && style === 'dog') return -1
  if (bodyFrame === 'special_0' && style === 'dog') return 2
  if (bodyFrame === 'action_0' && style === 'dog') return -2
  return 0
}

export function resolveSlimeCrownY(baseCrownY: number, bodyFrame: PixelPetBodyFrameKey): number {
  if (bodyFrame === 'happy_0' || bodyFrame === 'action_1') return baseCrownY - 6
  if (bodyFrame === 'angry' || bodyFrame === 'thinking') return baseCrownY - 2
  if (bodyFrame === 'normal_1' || bodyFrame === 'special_0') return baseCrownY + 2
  if (bodyFrame === 'happy_1') return baseCrownY + 4
  if (bodyFrame === 'disappointed' || bodyFrame === 'action_0') return baseCrownY + 6
  if (bodyFrame === 'sad') return baseCrownY + 8
  if (bodyFrame === 'sleep') return baseCrownY + 10
  return baseCrownY
}

export function resolveFaceAnchors(
  manifest: PixelPetStyleManifest,
  bodyFrame: PixelPetBodyFrameKey
): ResolvedFaceAnchors {
  const { faceAnchor } = manifest
  const yShift = resolveFaceYShift(manifest.style, bodyFrame)
  const xShift = resolveFaceXShift(manifest.style, bodyFrame)
  return {
    xShift,
    yShift,
    lx: faceAnchor.leftEyeX + xShift,
    rx: faceAnchor.rightEyeX + xShift,
    ey: faceAnchor.eyeY + yShift,
    mx: faceAnchor.mouthX + xShift,
    my: faceAnchor.mouthY + yShift,
    browY: (faceAnchor.browY ?? faceAnchor.eyeY - 5) + yShift,
    noseY: (faceAnchor.noseY ?? faceAnchor.eyeY + 5) + yShift,
    earY: (faceAnchor.earY ?? 10) + yShift,
    coreX: (faceAnchor.coreX ?? faceAnchor.mouthX + 1) + xShift,
    coreY: (faceAnchor.coreY ?? faceAnchor.eyeY - 3) + yShift,
    crownY: resolveSlimeCrownY(faceAnchor.crownY ?? 20, bodyFrame)
  }
}

/**
 * Renders an aloof over-the-shoulder side-glance eye & single peeking whisker on cat action_0
 * during the cat_ignore_turnaway transition window (OPT-CAT-P2).
 */
export function drawCatSideGlanceOverlay(
  px: PixelPlotter,
  anchors: ResolvedFaceAnchors,
  palette: PixelPetStylePalette
): void {
  const gx = anchors.rx + 4 // Right profile cheek edge (x=42..45 on action_0)
  const gy = anchors.ey + 1 // y=31
  // Single narrow aloof side-glance eye peeking back
  px(gx, gy, 4, 1, palette.eye)
  px(gx + 1, gy + 1, 3, 2, '#4A3342')
  px(gx + 2, gy + 1, 2, 2, palette.eye)
  px(gx + 1, gy + 1, 1, 1, '#FFFFFF')
  // Single peeking outer whisker on turned profile
  px(gx + 5, gy + 4, 3, 1, '#B88B80')
  px(gx + 8, gy + 4, 1, 1, '#D9B4A8')
}

export function drawSpeciesCheeks(
  px: PixelPlotter,
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  anchors: ResolvedFaceAnchors,
  paletteOverride?: PixelPetStylePalette
): void {
  if (!plan.showCheeks) return
  const { lx, rx, ey } = anchors
  const palette = paletteOverride ?? manifest.palette
  const cheek = palette.cheek
  const tokens = parseAnatomyTokens(plan.anatomyState)

  if (manifest.style === 'dog') {
    // Slightly tucked cheek blush matching wider dog eye spacing (leftEyeX=21, rightEyeX=39)
    px(lx - 3, ey + 5, 4, 2, cheek)
    px(rx + 3, ey + 5, 4, 2, cheek)
    if (tokens.has('headpat-bliss')) {
      // Soft extra rosy glow during blissful headpat lean-in (differentiates from happy_panting)
      px(lx - 2, ey + 5, 2, 1, '#FFB8BC')
      px(rx + 4, ey + 5, 2, 1, '#FFB8BC')
    }
    return
  }

  px(lx - 4, ey + 5, 4, 2, cheek)
  px(rx + 4, ey + 5, 4, 2, cheek)
  if (manifest.style === 'slime') {
    const isAngry = plan.bodyFrame === 'angry' || plan.emotion === 'angry'
    // Translucent wet blush glint adapted to angry coral vs cool blue gel
    px(lx - 3, ey + 5, 1, 1, isAngry ? '#FFB8C9' : '#FFD0E6')
    px(rx + 5, ey + 5, 1, 1, isAngry ? '#FFB8C9' : '#FFD0E6')
  }
}

export function drawSpeciesAnatomyLayer(
  px: PixelPlotter,
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  anchors: ResolvedFaceAnchors,
  pupilOffsetX = 0,
  pupilOffsetY = 0
): void {
  const tokens = parseAnatomyTokens(plan.anatomyState)

  if (manifest.style === 'cat') {
    drawCatAnatomyLayer(px, plan, anchors, tokens)
    return
  }
  if (manifest.style === 'dog') {
    drawDogAnatomyLayer(px, plan, anchors, tokens)
    return
  }
  drawSlimeAnatomyLayer(px, plan, anchors, tokens, pupilOffsetX, pupilOffsetY)
}

/**
 * Renders the default procedural attachments (cat ears, dog ears, or slime crown) onto an offscreen
 * 64x64 hit-mask canvas so hitTestPixelPet and computePixelPetBubbleAnchor include stripped assets.
 */
export function drawBaseSpeciesAttachmentsForMask(
  ctx: CanvasRenderingContext2D,
  manifest: PixelPetStyleManifest,
  bodyFrame: PixelPetBodyFrameKey
): void {
  const anchors = resolveFaceAnchors(manifest, bodyFrame)
  const px: PixelPlotter = (x, y, w, h, color) => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }

  if (manifest.style === 'cat') {
    const earPose =
      bodyFrame === 'angry' || bodyFrame === 'action_0'
        ? 'ears-airplane'
        : bodyFrame === 'sad' || bodyFrame === 'disappointed' || bodyFrame === 'sleep'
          ? 'ears-droop'
          : bodyFrame === 'happy_0' || bodyFrame === 'happy_1' || bodyFrame === 'special_1'
            ? 'ears-perked'
            : bodyFrame === 'normal_1' || bodyFrame === 'thinking' || bodyFrame === 'special_0'
              ? 'ears-twitch'
              : 'ears-upright'
    drawCatEars(
      px,
      earPose,
      bodyFrame,
      anchors.xShift,
      anchors.yShift,
      isBackFacingFrame('cat', bodyFrame)
    )
    return
  }

  if (manifest.style === 'dog') {
    const earPose =
      bodyFrame === 'angry'
        ? 'shiba-ears-pin'
        : bodyFrame === 'sad' || bodyFrame === 'disappointed' || bodyFrame === 'sleep'
          ? 'shiba-ears-droop'
          : bodyFrame === 'thinking' || bodyFrame === 'special_0'
            ? 'shiba-ears-tilt'
            : bodyFrame === 'happy_0' ||
                bodyFrame === 'happy_1' ||
                bodyFrame === 'special_1' ||
                bodyFrame === 'action_0'
              ? 'shiba-ears-perk'
              : bodyFrame === 'normal_1'
                ? 'shiba-ears-twitch'
                : 'shiba-ears-up'
    drawDogEars(px, earPose, bodyFrame, anchors.xShift, anchors.yShift)
    return
  }

  const crownPose =
    bodyFrame === 'special_0'
      ? 'crown-slip'
      : bodyFrame === 'sad' || bodyFrame === 'sleep'
        ? 'crown-low'
        : bodyFrame === 'happy_0' || bodyFrame === 'happy_1'
          ? 'crown-bob'
          : 'crown-seated'
  drawSlimeCrown(px, crownPose, bodyFrame, anchors.crownY)
}

function parseAnatomyTokens(anatomyState: string | undefined): Set<string> {
  if (!anatomyState) return new Set()
  return new Set(anatomyState.split(':'))
}

function drawCatAnatomyLayer(
  px: PixelPlotter,
  plan: PixelPetFramePlan,
  anchors: ResolvedFaceAnchors,
  tokens: Set<string>
): void {
  const earPose = tokens.has('ears-airplane')
    ? 'ears-airplane'
    : tokens.has('ears-droop')
      ? 'ears-droop'
      : tokens.has('ears-perked')
        ? 'ears-perked'
        : tokens.has('ears-twitch')
          ? 'ears-twitch'
          : 'ears-upright'
  const backFacing = isBackFacingFrame('cat', plan.bodyFrame)
  drawCatEars(px, earPose, plan.bodyFrame, anchors.xShift, anchors.yShift, backFacing)

  // Back-turned refusal pose faces away from the viewer: omit front cheek whiskers
  if (backFacing) {
    return
  }

  // Native 1x1 tapered dual feline whiskers (4px curved pair per cheek) below blush (ey+5..6)
  const { lx, rx, ey } = anchors
  const whiskerMid = '#B88B80'
  const whiskerTip = '#D9B4A8'
  const isUpturned = tokens.has('whiskers-up')
  const isBouncing = tokens.has('whiskers-bounce')
  const isDrooping = tokens.has('whiskers-droop')
  const isBristling = tokens.has('whiskers-bristle')

  // Upper whisker pair (3px inner + 1px tapered outer tip)
  px(lx - 5, ey + 7, 3, 1, whiskerMid)
  px(rx + 6, ey + 7, 3, 1, whiskerMid)

  if (isUpturned) {
    // Cheerfully lifted outer whisker tips + soft secondary curve
    px(lx - 6, ey + 6, 1, 1, whiskerTip)
    px(rx + 9, ey + 6, 1, 1, whiskerTip)
    px(lx - 4, ey + 9, 2, 1, whiskerTip)
    px(rx + 6, ey + 9, 2, 1, whiskerTip)
  } else if (isBouncing) {
    px(lx - 6, ey + 7, 1, 1, whiskerTip)
    px(rx + 9, ey + 7, 1, 1, whiskerTip)
    px(lx - 4, ey + 8, 2, 1, whiskerTip)
    px(rx + 6, ey + 8, 2, 1, whiskerTip)
  } else if (isDrooping) {
    px(lx - 6, ey + 8, 1, 1, '#A4796F')
    px(rx + 9, ey + 8, 1, 1, '#A4796F')
    px(lx - 4, ey + 9, 2, 1, '#C5A096')
    px(rx + 6, ey + 9, 2, 1, '#C5A096')
  } else if (isBristling) {
    // Stiff flared bristle whiskers in deeper cocoa brown
    px(lx - 6, ey + 6, 2, 1, '#8E5F55')
    px(rx + 8, ey + 6, 2, 1, '#8E5F55')
    px(lx - 5, ey + 9, 3, 1, '#9B6E60')
    px(rx + 6, ey + 9, 3, 1, '#9B6E60')
  } else {
    // Poised gentle 4px tapered twin whiskers
    px(lx - 6, ey + 7, 1, 1, whiskerTip)
    px(rx + 9, ey + 7, 1, 1, whiskerTip)
    px(lx - 4, ey + 9, 2, 1, whiskerTip)
    px(rx + 6, ey + 9, 2, 1, whiskerTip)
  }

  // Feline air-righting reflex wind-rush balance streaks during airborne physics_fall (OPT-CAT-P4)
  if (tokens.has('air-righting')) {
    px(10, 46, 1, 3, '#FFF0D6')
    px(11, 49, 1, 2, '#FFE3B3')
    px(53, 46, 1, 3, '#FFF0D6')
    px(52, 49, 1, 2, '#FFE3B3')
    px(55, 36, 1, 2, '#F5A252')
    px(56, 34, 1, 2, '#FFD28A')
  }
}

function drawCatEars(
  px: PixelPlotter,
  pose: string,
  bodyFrame: PixelPetBodyFrameKey,
  xShift: number,
  yShift: number,
  backFacing = false
): void {
  const headTop = 16 + yShift
  const outDeep = '#35212B'
  const outLit = '#593944'
  const brown = '#7D5247'
  const brownHi = '#A67565'
  const brownSh = '#5B3833'
  const orange = '#F5A252'
  const orangeHi = '#FFC178'
  const orangeSh = '#D67736'
  const cream = creamColor(bodyFrame)

  // Mirror calico colors on back view and replace pink ear canals with back fur
  const leftFur = backFacing ? orange : brown
  const leftHi = backFacing ? orangeHi : brownHi
  const leftSh = backFacing ? orangeSh : brownSh
  const leftInnerLight = backFacing ? orangeHi : '#FFA8BF'
  const leftInnerPink = backFacing ? orange : '#F07B9A'
  const leftTuft = backFacing ? orangeSh : cream

  const rightFur = backFacing ? brown : orange
  const rightHi = backFacing ? brownHi : orangeHi
  const rightSh = backFacing ? brownSh : orangeSh
  const rightInnerLight = backFacing ? brownHi : '#FFA8BF'
  const rightInnerPink = backFacing ? brown : '#F07B9A'
  const rightTuft = backFacing ? brownSh : cream

  if (pose === 'ears-airplane') {
    const lx = xShift
    // Crisp 1x1 flattened swept-back airplane ears seamlessly bridged into head crown
    // Left airplane ear (x=9..21, y=headTop-1..headTop+5)
    px(11 + lx, headTop - 1, 6, 1, outLit)
    px(9 + lx, headTop, 2, 1, outLit)
    px(11 + lx, headTop, 6, 1, leftHi)
    px(17 + lx, headTop, 3, 1, outLit)
    px(9 + lx, headTop + 1, 1, 2, outDeep)
    px(10 + lx, headTop + 1, 6, 1, leftFur)
    px(16 + lx, headTop + 1, 4, 1, leftFur)
    px(10 + lx, headTop + 2, 4, 1, leftFur)
    px(14 + lx, headTop + 2, 4, 1, leftInnerLight)
    px(18 + lx, headTop + 2, 2, 1, leftTuft)
    px(10 + lx, headTop + 3, 2, 1, outDeep)
    px(12 + lx, headTop + 3, 3, 1, leftSh)
    px(15 + lx, headTop + 3, 3, 1, leftInnerPink)
    px(12 + lx, headTop + 4, 4, 1, outDeep)

    // Right airplane ear (x=42..54, y=headTop-1..headTop+5)
    px(46 + lx, headTop - 1, 6, 1, outLit)
    px(43 + lx, headTop, 3, 1, outLit)
    px(46 + lx, headTop, 6, 1, rightHi)
    px(52 + lx, headTop, 2, 1, outLit)
    px(53 + lx, headTop + 1, 1, 2, outDeep)
    px(43 + lx, headTop + 1, 10, 1, rightFur)
    px(43 + lx, headTop + 2, 2, 1, rightTuft)
    px(45 + lx, headTop + 2, 4, 1, rightInnerLight)
    px(49 + lx, headTop + 2, 4, 1, rightFur)
    px(45 + lx, headTop + 3, 3, 1, rightInnerPink)
    px(48 + lx, headTop + 3, 3, 1, rightSh)
    px(51 + lx, headTop + 3, 2, 1, outDeep)
    px(47 + lx, headTop + 4, 4, 1, outDeep)
    return
  }

  if (pose === 'ears-droop') {
    const lx = xShift
    // Crisp 1x1 soft folded drooping calico ears (left x=8..17, right x=46..55)
    px(12 + lx, headTop + 2, 4, 1, outLit)
    px(10 + lx, headTop + 3, 2, 1, outLit)
    px(12 + lx, headTop + 3, 4, 1, leftHi)
    px(9 + lx, headTop + 4, 1, 1, outLit)
    px(10 + lx, headTop + 4, 5, 1, leftFur)
    px(15 + lx, headTop + 4, 1, 1, leftTuft)
    px(8 + lx, headTop + 5, 1, 3, outDeep)
    px(9 + lx, headTop + 5, 4, 1, leftFur)
    px(13 + lx, headTop + 5, 2, 1, leftInnerLight)
    px(9 + lx, headTop + 6, 3, 1, leftFur)
    px(12 + lx, headTop + 6, 3, 1, leftInnerPink)
    px(9 + lx, headTop + 7, 3, 1, leftSh)
    px(12 + lx, headTop + 7, 2, 1, leftInnerPink)
    px(9 + lx, headTop + 8, 1, 1, outDeep)
    px(10 + lx, headTop + 8, 3, 1, leftSh)
    px(10 + lx, headTop + 9, 4, 1, outDeep)

    px(48 + lx, headTop + 2, 4, 1, outLit)
    px(48 + lx, headTop + 3, 4, 1, rightHi)
    px(52 + lx, headTop + 3, 2, 1, outLit)
    px(48 + lx, headTop + 4, 1, 1, rightTuft)
    px(49 + lx, headTop + 4, 5, 1, rightFur)
    px(54 + lx, headTop + 4, 1, 1, outLit)
    px(55 + lx, headTop + 5, 1, 3, outDeep)
    px(49 + lx, headTop + 5, 2, 1, rightInnerLight)
    px(51 + lx, headTop + 5, 4, 1, rightFur)
    px(49 + lx, headTop + 6, 3, 1, rightInnerPink)
    px(52 + lx, headTop + 6, 3, 1, rightFur)
    px(50 + lx, headTop + 7, 2, 1, rightInnerPink)
    px(52 + lx, headTop + 7, 3, 1, rightSh)
    px(51 + lx, headTop + 8, 3, 1, rightSh)
    px(54 + lx, headTop + 8, 1, 1, outDeep)
    px(50 + lx, headTop + 9, 4, 1, outDeep)
    return
  }

  // Native 1x1 crisp pointed feline ears (upright / perked / twitch)
  const leftLift = pose === 'ears-perked' ? 2 : 0
  const rightLift = pose === 'ears-perked' || pose === 'ears-twitch' ? 2 : 0
  const ly = Math.max(4, headTop - 6 - leftLift)
  const ry = Math.max(4, headTop - 6 - rightLift)

  const drawPointedLeft = (topY: number): void => {
    const baseY = headTop + 2
    const span = Math.max(5, baseY - topY)
    // 1px pointed apex at x=19
    px(19 + xShift, topY, 1, 1, outLit)
    px(18 + xShift, topY + 1, 1, 1, outLit)
    px(19 + xShift, topY + 1, 1, 1, leftHi)
    px(20 + xShift, topY + 1, 1, 1, outLit)
    for (let row = 2; row <= span; row += 1) {
      const y = topY + row
      const t = row / span
      const leftEdge = Math.round(19 - t * 3.8)
      const rightEdge = Math.round(19 + t * 5.2)
      px(leftEdge + xShift, y, 1, 1, row <= 3 ? outLit : outDeep)
      if (y < headTop) {
        px(rightEdge + xShift, y, 1, 1, outLit)
      }
      for (let xx = leftEdge + 1; xx < rightEdge; xx += 1) {
        if (row >= 3 && xx >= leftEdge + 2 && xx <= rightEdge - 2) {
          const isLower = row >= span - 1
          px(
            xx + xShift,
            y,
            1,
            1,
            isLower && xx === rightEdge - 2 ? leftTuft : row <= 4 ? leftInnerLight : leftInnerPink
          )
        } else if (xx === leftEdge + 1) {
          px(xx + xShift, y, 1, 1, row <= 3 ? leftHi : leftFur)
        } else {
          px(xx + xShift, y, 1, 1, xx >= rightEdge - 1 ? leftSh : leftFur)
        }
      }
    }
  }

  const drawPointedRight = (topY: number): void => {
    const baseY = headTop + 2
    const span = Math.max(5, baseY - topY)
    // 1px pointed apex at x=44 (mirrored around x=31.5)
    px(44 + xShift, topY, 1, 1, outLit)
    px(43 + xShift, topY + 1, 1, 1, outLit)
    px(44 + xShift, topY + 1, 1, 1, rightHi)
    px(45 + xShift, topY + 1, 1, 1, outLit)
    for (let row = 2; row <= span; row += 1) {
      const y = topY + row
      const t = row / span
      const leftEdge = Math.round(44 - t * 5.2)
      const rightEdge = Math.round(44 + t * 3.8)
      if (y < headTop) {
        px(leftEdge + xShift, y, 1, 1, outLit)
      }
      px(rightEdge + xShift, y, 1, 1, row <= 3 ? outLit : outDeep)
      for (let xx = leftEdge + 1; xx < rightEdge; xx += 1) {
        if (row >= 3 && xx >= leftEdge + 2 && xx <= rightEdge - 2) {
          const isLower = row >= span - 1
          px(
            xx + xShift,
            y,
            1,
            1,
            isLower && xx === leftEdge + 2 ? rightTuft : row <= 4 ? rightInnerLight : rightInnerPink
          )
        } else if (xx === rightEdge - 1) {
          px(xx + xShift, y, 1, 1, row <= 3 ? rightHi : rightSh)
        } else {
          px(xx + xShift, y, 1, 1, rightFur)
        }
      }
    }
  }

  drawPointedLeft(ly)
  drawPointedRight(ry)
}

function creamColor(bodyFrame: PixelPetBodyFrameKey): string {
  return bodyFrame === 'angry' ? '#FFF0F4' : '#FFF7EC'
}

function drawDogAnatomyLayer(
  px: PixelPlotter,
  plan: PixelPetFramePlan,
  anchors: ResolvedFaceAnchors,
  tokens: Set<string>
): void {
  const earPose = tokens.has('shiba-ears-pin')
    ? 'shiba-ears-pin'
    : tokens.has('shiba-ears-droop-twitch')
      ? 'shiba-ears-droop-twitch'
      : tokens.has('shiba-ears-droop')
        ? 'shiba-ears-droop'
        : tokens.has('shiba-ears-tilt')
          ? 'shiba-ears-tilt'
          : tokens.has('shiba-ears-perk')
            ? 'shiba-ears-perk'
            : tokens.has('shiba-ears-twitch')
              ? 'shiba-ears-twitch'
              : 'shiba-ears-up'
  drawDogEars(px, earPose, plan.bodyFrame, anchors.xShift, anchors.yShift)

  const beanPose = tokens.has('beans-angry')
    ? 'beans-angry'
    : tokens.has('beans-sad')
      ? 'beans-sad'
      : tokens.has('beans-low')
        ? 'beans-low'
        : tokens.has('beans-tilt')
          ? 'beans-tilt'
          : tokens.has('beans-high')
            ? 'beans-high'
            : tokens.has('beans-lift')
              ? 'beans-lift'
              : 'beans-neutral'
  drawDogBeanBrows(px, beanPose, anchors)

  const nosePose = tokens.has('nose-wag')
    ? 'nose-wag'
    : tokens.has('nose-sniff')
      ? 'nose-sniff'
      : 'nose-gloss'
  drawDogNose(px, nosePose, plan.bodyFrame, anchors)

  // Subtle wag motion accents strictly inside [0..63] beyond curled tail
  if (
    nosePose === 'nose-wag' &&
    plan.activity !== 'error' &&
    plan.bodyOffsetX + 62 <= PIXEL_PET_GRID_SIZE
  ) {
    if (plan.bodyFrame === 'action_0') {
      px(50, 22, 2, 1, '#FFE3A8')
      px(53, 21, 1, 1, '#F3A248')
    } else {
      const wagY = plan.bodyFrame === 'happy_1' ? 29 : 33
      px(60, wagY, 2, 1, '#FFE3A8')
      px(61, wagY + 2, 1, 1, '#F3A248')
    }
  }

  // OPT-DOG-P4: Alternating airborne front-paw paddling overlay on happy_1 (cleanly replaces tucked paws!)
  if (tokens.has('paws-paddle-a') || tokens.has('paws-paddle-b')) {
    const phaseA = tokens.has('paws-paddle-a')
    // Mask out happy_1's static tucked front paws (y=43..50) over cream belly + orange side flanks (zero double paws!)
    px(22, 44, 20, 8, '#FFF5E6')
    px(20, 44, 2, 8, '#F3A248')
    px(42, 44, 2, 8, '#F3A248')
    // Restore clean matcha bandana lower tip & crisp outline cleanly above paddling paws (y=43..46)
    px(27, 43, 11, 1, '#44B699')
    px(26, 43, 1, 1, '#382016')
    px(38, 43, 1, 1, '#382016')
    px(28, 44, 9, 1, '#2B8A73')
    px(27, 44, 1, 1, '#382016')
    px(37, 44, 1, 1, '#382016')
    px(30, 45, 5, 1, '#2B8A73')
    px(29, 45, 1, 1, '#382016')
    px(35, 45, 1, 1, '#382016')
    px(30, 46, 5, 1, '#382016')

    const leftY = phaseA ? 46 : 50
    const rightY = phaseA ? 50 : 46
    const drawPaddlePaw = (x: number, y: number): void => {
      px(x, y, 5, 1, '#382016')
      px(x - 1, y + 1, 1, 3, '#382016')
      px(x + 5, y + 1, 1, 3, '#382016')
      px(x, y + 1, 5, 3, '#FFF5E6')
      px(x + 1, y + 2, 3, 2, '#AD714E')
      px(x, y + 4, 5, 1, '#382016')
    }
    drawPaddlePaw(21, leftY)
    drawPaddlePaw(38, rightY)
    // Tiny crisp 1px motion tick arcs showing alternating swimming rhythm
    px(19, phaseA ? leftY - 1 : leftY + 5, 2, 1, '#FFE3A8')
    px(43, phaseA ? rightY + 5 : rightY - 1, 2, 1, '#FFE3A8')
  }

  // OPT-DOG-P4: Local paw & ear-tip micro-twitch during dog_dream_run (replaces whole-body horizontal slide)
  if (tokens.has('dream-paw-a') || tokens.has('dream-paw-b')) {
    const phaseA = tokens.has('dream-paw-a')
    const leftPawY = phaseA ? 55 : 57
    const rightPawY = phaseA ? 57 : 55
    px(22, leftPawY, 4, 3, '#FFF5E6')
    px(22, leftPawY + 3, 4, 1, '#382016')
    px(23, leftPawY + 1, 2, 1, '#AD714E')
    px(38, rightPawY, 4, 3, '#FFF5E6')
    px(38, rightPawY + 3, 4, 1, '#382016')
    px(39, rightPawY + 1, 2, 1, '#AD714E')
    // Subtle dream running motion spark beside active twitching paw
    px(phaseA ? 20 : 43, 55, 1, 2, '#FFE3A8')
  }
}

function drawDogEars(
  px: PixelPlotter,
  pose: string,
  bodyFrame: PixelPetBodyFrameKey,
  xShift: number,
  yShift: number
): void {
  const headTop = 16 + yShift
  const outDeep = '#382016'
  const outLit = '#6E3E24'
  const fur = bodyFrame === 'angry' ? '#F5893D' : '#F3A248'
  const furHi = '#FFB963'
  const shade = '#D87B2F'
  const innerPink = '#F7B4A8'
  const innerCream = '#FFF5E6'

  if (pose === 'shiba-ears-pin') {
    // Crisp 1x1 pinned-back alert Shiba ears (left x=9..21, right x=42..54)
    px(11 + xShift, headTop, 6, 1, outLit)
    px(9 + xShift, headTop + 1, 2, 1, outLit)
    px(11 + xShift, headTop + 1, 7, 1, furHi)
    px(18 + xShift, headTop + 1, 2, 1, outLit)
    px(9 + xShift, headTop + 2, 1, 2, outDeep)
    px(10 + xShift, headTop + 2, 9, 1, fur)
    px(10 + xShift, headTop + 3, 4, 1, fur)
    px(14 + xShift, headTop + 3, 3, 1, shade)
    px(17 + xShift, headTop + 3, 2, 1, fur)
    px(10 + xShift, headTop + 4, 6, 1, outDeep)

    px(46 + xShift, headTop, 6, 1, outLit)
    px(43 + xShift, headTop + 1, 2, 1, outLit)
    px(45 + xShift, headTop + 1, 7, 1, furHi)
    px(52 + xShift, headTop + 1, 2, 1, outLit)
    px(53 + xShift, headTop + 2, 1, 2, outDeep)
    px(44 + xShift, headTop + 2, 9, 1, fur)
    px(44 + xShift, headTop + 3, 2, 1, fur)
    px(46 + xShift, headTop + 3, 3, 1, shade)
    px(49 + xShift, headTop + 3, 4, 1, fur)
    px(47 + xShift, headTop + 4, 6, 1, outDeep)
    return
  }

  if (pose === 'shiba-ears-droop' || pose === 'shiba-ears-droop-twitch') {
    const rightTwitch = pose === 'shiba-ears-droop-twitch' ? -1 : 0
    // Crisp 1x1 soft drooped Shiba ears (left x=8..17, right x=46..55; subtle 1px dream twitch on right ear)
    px(11 + xShift, headTop + 2, 5, 1, outLit)
    px(9 + xShift, headTop + 3, 2, 1, outLit)
    px(11 + xShift, headTop + 3, 5, 1, furHi)
    px(8 + xShift, headTop + 4, 1, 4, outDeep)
    px(9 + xShift, headTop + 4, 5, 1, fur)
    px(14 + xShift, headTop + 4, 2, 1, shade)
    px(9 + xShift, headTop + 5, 2, 1, fur)
    px(11 + xShift, headTop + 5, 3, 1, innerPink)
    px(14 + xShift, headTop + 5, 2, 1, fur)
    px(9 + xShift, headTop + 6, 2, 1, fur)
    px(11 + xShift, headTop + 6, 3, 1, innerCream)
    px(14 + xShift, headTop + 6, 1, 1, shade)
    px(9 + xShift, headTop + 7, 4, 1, shade)
    px(9 + xShift, headTop + 8, 5, 1, outDeep)

    px(48 + xShift, headTop + 2 + rightTwitch, 5, 1, outLit)
    px(48 + xShift, headTop + 3 + rightTwitch, 5, 1, furHi)
    px(53 + xShift, headTop + 3 + rightTwitch, 2, 1, outLit)
    px(55 + xShift, headTop + 4 + rightTwitch, 1, 4, outDeep)
    px(48 + xShift, headTop + 4 + rightTwitch, 2, 1, shade)
    px(50 + xShift, headTop + 4 + rightTwitch, 5, 1, fur)
    px(48 + xShift, headTop + 5 + rightTwitch, 2, 1, fur)
    px(50 + xShift, headTop + 5 + rightTwitch, 3, 1, innerPink)
    px(53 + xShift, headTop + 5 + rightTwitch, 2, 1, fur)
    px(49 + xShift, headTop + 6 + rightTwitch, 1, 1, shade)
    px(50 + xShift, headTop + 6 + rightTwitch, 3, 1, innerCream)
    px(53 + xShift, headTop + 6 + rightTwitch, 2, 1, fur)
    px(51 + xShift, headTop + 7 + rightTwitch, 4, 1, shade)
    px(50 + xShift, headTop + 8 + rightTwitch, 5, 1, outDeep)
    return
  }

  // Native 1x1 rounded-triangle Shiba Inu ears (up / perk / twitch / tilt)
  const leftLift = pose === 'shiba-ears-perk' ? 2 : pose === 'shiba-ears-tilt' ? -1 : 0
  const rightLift =
    pose === 'shiba-ears-perk' || pose === 'shiba-ears-tilt' || pose === 'shiba-ears-twitch' ? 2 : 0
  const ly = Math.max(5, headTop - 5 - leftLift)
  const ry = Math.max(5, headTop - 5 - rightLift)
  const leftOut = pose === 'shiba-ears-tilt' ? -2 : 0

  const drawShibaLeft = (topY: number): void => {
    const baseY = headTop + 3
    const span = Math.max(5, baseY - topY)
    const apexX = 16 + xShift + leftOut
    // Rounded 2px Shiba ear tip
    px(apexX, topY, 2, 1, outLit)
    px(apexX - 1, topY + 1, 1, 1, outLit)
    px(apexX, topY + 1, 2, 1, furHi)
    px(apexX + 2, topY + 1, 1, 1, outLit)
    for (let row = 2; row <= span; row += 1) {
      const y = topY + row
      const t = row / span
      const leftEdge = Math.round(apexX - 1 - t * 3.4)
      const rightEdge = Math.round(apexX + 2 + t * 3.6)
      px(leftEdge, y, 1, 1, row <= 3 ? outLit : outDeep)
      if (y < headTop) {
        px(rightEdge, y, 1, 1, outLit)
      }
      for (let xx = leftEdge + 1; xx < rightEdge; xx += 1) {
        if (row >= 3 && xx >= leftEdge + 2 && xx <= rightEdge - 2) {
          px(xx, y, 1, 1, row >= span - 1 ? innerCream : innerPink)
        } else if (xx === leftEdge + 1) {
          px(xx, y, 1, 1, row <= 3 ? furHi : fur)
        } else {
          px(xx, y, 1, 1, row >= span - 1 ? shade : fur)
        }
      }
    }
  }

  const drawShibaRight = (topY: number): void => {
    const baseY = headTop + 3
    const span = Math.max(5, baseY - topY)
    const apexX = 46 + xShift
    // Rounded 2px Shiba ear tip
    px(apexX, topY, 2, 1, outLit)
    px(apexX - 1, topY + 1, 1, 1, outLit)
    px(apexX, topY + 1, 2, 1, furHi)
    px(apexX + 2, topY + 1, 1, 1, outLit)
    for (let row = 2; row <= span; row += 1) {
      const y = topY + row
      const t = row / span
      const leftEdge = Math.round(apexX - 1 - t * 3.6)
      const rightEdge = Math.round(apexX + 2 + t * 3.4)
      if (y < headTop) {
        px(leftEdge, y, 1, 1, outLit)
      }
      px(rightEdge, y, 1, 1, row <= 3 ? outLit : outDeep)
      for (let xx = leftEdge + 1; xx < rightEdge; xx += 1) {
        if (row >= 3 && xx >= leftEdge + 2 && xx <= rightEdge - 2) {
          px(xx, y, 1, 1, row >= span - 1 ? innerCream : innerPink)
        } else if (xx === rightEdge - 1) {
          px(xx, y, 1, 1, row <= 3 ? furHi : shade)
        } else {
          px(xx, y, 1, 1, fur)
        }
      }
    }
  }

  drawShibaLeft(ly)
  drawShibaRight(ry)
}

function drawDogBeanBrows(px: PixelPlotter, pose: string, anchors: ResolvedFaceAnchors): void {
  const { lx, rx, browY } = anchors
  const beanColor = '#FFF5E6'
  const beanShade = '#D87B2F'

  if (pose === 'beans-high') {
    px(lx + 1, browY - 1, 2, 2, beanColor)
    px(lx + 1, browY + 1, 2, 1, beanShade)
    px(rx + 1, browY - 1, 2, 2, beanColor)
    px(rx + 1, browY + 1, 2, 1, beanShade)
    return
  }
  if (pose === 'beans-lift') {
    px(lx + 1, browY - 1, 2, 2, beanColor)
    px(rx + 1, browY - 1, 2, 2, beanColor)
    return
  }
  if (pose === 'beans-tilt') {
    px(lx + 1, browY - 1, 2, 2, beanColor)
    px(rx + 1, browY + 1, 2, 2, beanColor)
    return
  }
  if (pose === 'beans-sad') {
    px(lx, browY + 1, 2, 2, beanColor)
    px(lx + 2, browY, 1, 1, beanColor)
    px(rx + 1, browY, 1, 1, beanColor)
    px(rx + 2, browY + 1, 2, 2, beanColor)
    return
  }
  if (pose === 'beans-angry') {
    px(lx, browY, 1, 1, beanColor)
    px(lx + 1, browY + 1, 2, 2, beanColor)
    px(rx + 1, browY + 1, 2, 2, beanColor)
    px(rx + 3, browY, 1, 1, beanColor)
    return
  }
  if (pose === 'beans-low') {
    px(lx, browY + 2, 3, 2, beanColor)
    px(rx + 1, browY + 2, 3, 2, beanColor)
    return
  }
  px(lx + 1, browY, 2, 2, beanColor)
  px(rx + 1, browY, 2, 2, beanColor)
}

function drawDogNose(
  px: PixelPlotter,
  pose: string,
  bodyFrame: PixelPetBodyFrameKey,
  anchors: ResolvedFaceAnchors
): void {
  const sniffLift =
    pose === 'nose-sniff' &&
    (bodyFrame === 'normal_1' || bodyFrame === 'happy_1' || bodyFrame === 'special_0')
      ? -1
      : 0
  const ny = anchors.noseY + sniffLift
  // Glossy dark Shiba button nose + wet highlight pixel
  px(anchors.mx - 1, ny, 4, 2, '#382016')
  px(anchors.mx, ny, 1, 1, '#B89B8B')
}

function drawSlimeAnatomyLayer(
  px: PixelPlotter,
  plan: PixelPetFramePlan,
  anchors: ResolvedFaceAnchors,
  tokens: Set<string>,
  pupilOffsetX: number,
  pupilOffsetY: number
): void {
  const crownPose = tokens.has('crown-slip')
    ? 'crown-slip'
    : tokens.has('crown-pop')
      ? 'crown-pop'
      : tokens.has('crown-low')
        ? 'crown-low'
        : tokens.has('crown-tilt')
          ? 'crown-tilt'
          : tokens.has('crown-bob')
            ? 'crown-bob'
            : 'crown-seated'
  drawSlimeCrown(px, crownPose, plan.bodyFrame, anchors.crownY)

  const corePose = tokens.has('core-split-a')
    ? 'core-split-a'
    : tokens.has('core-split-b')
      ? 'core-split-b'
      : tokens.has('core-jitter')
        ? 'core-jitter'
        : tokens.has('core-pulse')
          ? 'core-pulse'
          : tokens.has('core-sink')
            ? 'core-sink'
            : tokens.has('core-spark')
              ? 'core-spark'
              : tokens.has('core-droplets')
                ? 'core-droplets'
                : 'core-float'
  drawSlimeCore(px, corePose, anchors, pupilOffsetX, pupilOffsetY, plan.bodyFrame)
}

function drawSlimeCrown(
  px: PixelPlotter,
  pose: string,
  bodyFrame: PixelPetBodyFrameKey,
  baseCrownY: number
): void {
  const outline =
    bodyFrame === 'angry'
      ? '#591228'
      : bodyFrame === 'sad'
        ? '#182E5E'
        : bodyFrame === 'disappointed'
          ? '#22365C'
          : '#14336B'
  const goldHi = '#FFF7B2'
  const gold = '#FFD859'
  const shade = '#DC8E22'
  const gem = bodyFrame === 'angry' ? '#4CE0FF' : '#FF4D7D'
  const gemGlint = '#FFF0F5'

  // OPT-SLIME-P3: Snug compact 14px crown on narrow teardrop action_1 (x=25..38) -> zero floating overhang!
  if (bodyFrame === 'action_1') {
    const cx = 25
    const cy =
      pose === 'crown-pop'
        ? Math.max(4, baseCrownY - 2)
        : pose === 'crown-slip'
          ? baseCrownY + 2
          : pose === 'crown-bob'
            ? Math.max(4, baseCrownY - 1)
            : baseCrownY + 1
    const tilt = pose === 'crown-slip' || pose === 'crown-tilt' ? 1 : 0

    // 14px-wide native 1x1 royal crown (x = cx..cx+13, y = cy..cy+8)
    // Top 3 prong tips
    px(cx + 1, cy + 1 - tilt, 2, 1, outline)
    px(cx + 6, cy, 2, 1, outline)
    px(cx + 11, cy + 1 + tilt, 2, 1, outline)
    // Prong pearls & valleys
    px(cx, cy + 2 - tilt, 1, 2, outline)
    px(cx + 1, cy + 2 - tilt, 2, 1, goldHi)
    px(cx + 3, cy + 2, 2, 1, outline)
    px(cx + 5, cy + 1, 1, 2, outline)
    px(cx + 6, cy + 1, 2, 2, goldHi)
    px(cx + 8, cy + 1, 1, 2, outline)
    px(cx + 9, cy + 2, 2, 1, outline)
    px(cx + 11, cy + 2 + tilt, 2, 1, gold)
    px(cx + 13, cy + 2 + tilt, 1, 2, outline)
    // Upper crown band
    px(cx, cy + 3, 1, 5, outline)
    px(cx + 13, cy + 3, 1, 5, outline)
    px(cx + 1, cy + 3, 3, 1, gold)
    px(cx + 4, cy + 3, 1, 1, outline)
    px(cx + 5, cy + 3, 4, 1, gold)
    px(cx + 9, cy + 3, 1, 1, outline)
    px(cx + 10, cy + 3, 3, 1, shade)
    // Mid bright gold band
    px(cx + 1, cy + 4, 10, 2, gold)
    px(cx + 2, cy + 4, 3, 1, goldHi)
    px(cx + 11, cy + 4, 2, 2, shade)
    // Gem band
    px(cx + 1, cy + 6, 4, 2, shade)
    px(cx + 5, cy + 6, 4, 2, gem)
    px(cx + 6, cy + 6, 1, 1, gemGlint)
    px(cx + 9, cy + 6, 4, 2, shade)
    px(cx + 2, cy + 6, 2, 1, gold)
    px(cx + 10, cy + 6, 2, 1, gold)
    // Curved bottom rim resting snugly on teardrop apex
    px(cx + 1, cy + 8, 12, 1, outline)
    return
  }

  // Standard native 1x1 royal miniature crown (18px wide: x=cx..cx+17, height 10px: y=cy..cy+9)
  let cx = 23
  let cy = baseCrownY
  let tilt = 0

  if (pose === 'crown-bob') {
    cy = bodyFrame === 'happy_0' ? Math.max(4, baseCrownY - 1) : baseCrownY
  } else if (pose === 'crown-pop') {
    cy = Math.max(4, baseCrownY - 2)
  } else if (pose === 'crown-tilt') {
    cx = 24
    tilt = 1
  } else if (pose === 'crown-slip') {
    cx = 26
    cy = baseCrownY + 2
    tilt = 1
  } else if (pose === 'crown-low') {
    cy = baseCrownY + 2
  }

  // Row 0..1: 3 crisp 1x1 pointed crown prongs with golden tips
  px(cx + 2, cy + 1 - tilt, 2, 1, outline)
  px(cx + 8, cy, 2, 1, outline)
  px(cx + 14, cy + 1 + tilt, 2, 1, outline)

  px(cx + 1, cy + 2 - tilt, 1, 1, outline)
  px(cx + 2, cy + 2 - tilt, 2, 1, goldHi)
  px(cx + 4, cy + 2, 1, 1, outline)
  px(cx + 7, cy + 1, 1, 2, outline)
  px(cx + 8, cy + 1, 2, 2, goldHi)
  px(cx + 10, cy + 1, 1, 2, outline)
  px(cx + 13, cy + 2, 1, 1, outline)
  px(cx + 14, cy + 2 + tilt, 2, 1, gold)
  px(cx + 16, cy + 2 + tilt, 1, 1, outline)

  // Row 3: Prong valleys & side rims
  px(cx, cy + 3, 1, 6, outline)
  px(cx + 17, cy + 3, 1, 6, outline)
  px(cx + 1, cy + 3, 4, 1, gold)
  px(cx + 5, cy + 3, 2, 1, outline)
  px(cx + 7, cy + 3, 4, 1, gold)
  px(cx + 11, cy + 3, 2, 1, outline)
  px(cx + 13, cy + 3, 4, 1, shade)
  px(cx + 2, cy + 3, 2, 1, goldHi)

  // Row 4..5: Faceted mid gold band
  px(cx + 1, cy + 4, 14, 2, gold)
  px(cx + 2, cy + 4, 5, 1, goldHi)
  px(cx + 14, cy + 4, 3, 2, shade)
  px(cx + 1, cy + 5, 2, 1, shade)

  // Row 6..8: Center ruby/sapphire jewel & golden trim
  px(cx + 1, cy + 6, 6, 3, shade)
  px(cx + 11, cy + 6, 6, 3, shade)
  px(cx + 3, cy + 6, 3, 2, gold)
  px(cx + 12, cy + 6, 3, 2, gold)
  px(cx + 7, cy + 6, 4, 3, gem)
  px(cx + 8, cy + 6, 1, 1, gemGlint)
  px(cx + 7, cy + 8, 4, 1, outline)

  // Row 9: Bottom outline trim seated flush on gel dome
  px(cx + 1, cy + 9, 16, 1, outline)
}

function drawSlimeCore(
  px: PixelPlotter,
  pose: string,
  anchors: ResolvedFaceAnchors,
  pupilOffsetX: number,
  pupilOffsetY: number,
  bodyFrame: PixelPetBodyFrameKey
): void {
  const gx = Math.max(-1, Math.min(1, Math.round(pupilOffsetX)))
  const gy = Math.max(-1, Math.min(1, Math.round(pupilOffsetY)))
  const coreX = anchors.coreX - 1 + gx
  const sinkOffset = pose === 'core-sink' ? 2 : 0
  const coreY = anchors.coreY + Math.min(0, gy) + sinkOffset
  const isAngry = bodyFrame === 'angry'

  // OPT-SLIME-P4: Twin separating budding gel cores for slime_bubble_split_preview
  if (pose === 'core-split-a' || pose === 'core-split-b') {
    const spread = pose === 'core-split-a' ? 3 : 5
    const budOut = pose === 'core-split-a' ? 5 : 7
    const halo = 'rgba(216, 248, 255, 0.72)'
    const mid = 'rgba(130, 232, 255, 0.75)'
    // Symmetric twin separating inner cores
    px(coreX - spread, coreY, 2, 2, halo)
    px(coreX - spread, coreY, 1, 1, '#FFFFFF')
    px(coreX + spread, coreY, 2, 2, halo)
    px(coreX + spread, coreY, 1, 1, '#FFFFFF')
    // Budding side mini-droplet gel pearls inside outer gel membrane (clear of eyes!)
    px(anchors.lx - budOut, anchors.ey - 2, 3, 2, mid)
    px(anchors.lx - budOut, anchors.ey - 2, 1, 1, '#FFFFFF')
    px(anchors.rx + 3 + budOut, anchors.ey - 2, 3, 2, mid)
    px(anchors.rx + 3 + budOut, anchors.ey - 2, 1, 1, '#FFFFFF')
    return
  }

  if (pose === 'core-spark') {
    // Glowing internal star-core centered safely above eyes (zero collision with special_1 or eyes!)
    px(coreX - 1, coreY, 4, 2, 'rgba(255, 244, 184, 0.62)')
    px(coreX, coreY - 1, 2, 4, 'rgba(255, 244, 184, 0.62)')
    px(coreX, coreY, 2, 2, '#FFF9D6')
    px(coreX, coreY, 1, 1, '#FFFFFF')
    return
  }

  if (pose === 'core-droplets') {
    const dropTint = isAngry ? 'rgba(255, 214, 224, 0.68)' : 'rgba(216, 247, 255, 0.68)'
    // Bright core + two floating internal water droplets placed cleanly clear of eyes
    px(coreX, coreY, 2, 2, dropTint)
    px(coreX, coreY, 1, 1, '#FFFFFF')
    px(anchors.lx - 6, anchors.ey - 2, 2, 2, dropTint)
    px(anchors.lx - 6, anchors.ey - 2, 1, 1, '#FFFFFF')
    px(anchors.rx + 7, anchors.ey - 2, 2, 2, dropTint)
    px(anchors.rx + 7, anchors.ey - 2, 1, 1, '#FFFFFF')
    return
  }

  if (pose === 'core-jitter') {
    px(anchors.mx - 6, coreY + 1, 14, 1, 'rgba(255, 255, 255, 0.45)')
    px(coreX, coreY, 2, 2, 'rgba(216, 247, 255, 0.72)')
    px(coreX, coreY, 1, 1, '#FFFFFF')
    return
  }

  if (pose === 'core-pulse') {
    px(coreX, coreY, 3, 2, 'rgba(255, 220, 230, 0.68)')
    px(coreX + 1, coreY, 1, 1, '#FFFFFF')
    return
  }

  const halo =
    pose === 'core-sink'
      ? 'rgba(155, 205, 245, 0.45)'
      : isAngry
        ? 'rgba(255, 214, 224, 0.58)'
        : 'rgba(216, 247, 255, 0.58)'
  px(coreX, coreY, 2, 2, halo)
  px(coreX, coreY, 1, 1, '#FFFFFF')
}

export function drawEyePair(
  px: PixelPlotter,
  species: PixelPetStyle,
  style: PixelEyeStyle,
  lx: number,
  rx: number,
  ey: number,
  color: string,
  pupilOffsetX = 0,
  pupilOffsetY = 0,
  anatomyState?: string
): void {
  const tokens = parseAnatomyTokens(anatomyState)

  if (style === 'blink') {
    px(lx, ey + 2, 4, 2, color)
    px(rx, ey + 2, 4, 2, color)
    return
  }

  if (style === 'happy' || style === 'glance-happy') {
    const lift = style === 'glance-happy' ? -1 : 0
    for (const ex of [lx, rx]) {
      px(ex - 1, ey + 2 + lift, 2, 2, color)
      px(ex + 1, ey + lift, 2, 2, color)
      px(ex + 3, ey + 2 + lift, 2, 2, color)
    }
    if (species === 'slime') {
      px(lx + 1, ey + 2 + lift, 1, 1, 'rgba(200, 246, 255, 0.85)')
      px(rx + 1, ey + 2 + lift, 1, 1, 'rgba(200, 246, 255, 0.85)')
    }
    return
  }

  if (style === 'sad' || style === 'glance-down') {
    const shiftX = style === 'glance-down' ? 1 : 0
    for (const ex of [lx, rx]) {
      if (species === 'cat') {
        px(ex + shiftX, ey + 1, 4, 4, '#4A3342')
        px(ex + shiftX + 1, ey + 1, 2, 4, color)
        px(ex + shiftX, ey + 1, 1, 2, '#FFFFFF')
        px(ex + shiftX + 2, ey + 3, 2, 2, '#6CE0FF')
      } else if (species === 'slime') {
        px(ex + shiftX + 1, ey + 1, 2, 1, color)
        px(ex + shiftX, ey + 2, 4, 3, color)
        px(ex + shiftX + 1, ey + 2, 1, 1, '#FFFFFF')
        px(ex + shiftX + 2, ey + 4, 2, 1, 'rgba(140, 232, 255, 0.88)')
      } else {
        px(ex + shiftX, ey + 1, 4, 4, color)
        px(ex + shiftX, ey + 1, 2, 2, '#FFFFFF')
        px(ex + shiftX + 1, ey + 4, 2, 1, '#6CE0FF')
        px(ex + shiftX + 3, ey + 3, 1, 1, '#A8F0FF')
      }
    }
    return
  }

  if (style === 'angry' || style === 'glance-glare') {
    const shiftX = style === 'glance-glare' ? 1 : 0
    if (species === 'cat') {
      px(lx + shiftX, ey + 1, 4, 2, '#4A3342')
      px(lx + shiftX + 1, ey + 1, 2, 3, color)
      px(lx + shiftX, ey + 1, 1, 1, '#FFFFFF')
      px(rx + shiftX, ey + 1, 4, 2, '#4A3342')
      px(rx + shiftX + 1, ey + 1, 2, 3, color)
      px(rx + shiftX + 3, ey + 1, 1, 1, '#FFFFFF')
      return
    }
    if (species === 'slime') {
      px(lx + shiftX + 1, ey + 1, 3, 3, color)
      px(lx + shiftX, ey + 2, 1, 2, color)
      px(lx + shiftX + 2, ey + 1, 1, 1, '#FFF1F4')
      px(rx + shiftX, ey + 1, 3, 3, color)
      px(rx + shiftX + 3, ey + 2, 1, 2, color)
      px(rx + shiftX + 1, ey + 1, 1, 1, '#FFF1F4')
      return
    }
    for (const ex of [lx, rx]) {
      px(ex + shiftX, ey + 1, 4, 3, color)
      px(ex + shiftX + 1, ey + 1, 1, 1, '#FFFFFF')
    }
    return
  }

  if (style === 'disappointed' || style === 'glance-flat') {
    const shiftX = style === 'glance-flat' ? 1 : 0
    for (const ex of [lx, rx]) {
      px(ex - 1, ey + 1, 6, 2, color)
      px(ex + shiftX, ey + 3, 4, 1, color)
    }
    return
  }

  if (style === 'glance-up') {
    if (species === 'cat') {
      px(lx, ey + 1, 4, 2, '#4A3342')
      px(lx + 1, ey + 1, 2, 2, color)
      px(lx + 3, ey + 1, 1, 1, '#FFFFFF')
      px(rx + 1, ey - 1, 4, 4, '#4A3342')
      px(rx + 2, ey - 1, 2, 4, color)
      px(rx + 4, ey - 1, 1, 2, '#FFFFFF')
      return
    }
    if (species === 'slime') {
      for (const ex of [lx, rx]) {
        px(ex + 1, ey - 1, 3, 3, color)
        px(ex + 2, ey + 2, 1, 1, color)
        px(ex + 2, ey - 1, 1, 1, '#FFFFFF')
        px(ex + 1, ey + 1, 1, 1, 'rgba(140, 232, 255, 0.88)')
      }
      return
    }
    for (const ex of [lx, rx]) {
      px(ex + 1, ey - 1, 4, 4, color)
      px(ex + 3, ey - 1, 2, 2, '#FFFFFF')
    }
    return
  }

  if (style === 'error-x') {
    px(lx, ey, 2, 2, color)
    px(lx + 2, ey + 2, 2, 2, color)
    px(lx, ey + 4, 2, 2, color)

    px(rx + 2, ey, 2, 2, color)
    px(rx, ey + 2, 2, 2, color)
    px(rx + 2, ey + 4, 2, 2, color)
    return
  }

  if (style === 'error-wide') {
    for (const ex of [lx, rx]) {
      px(ex - 1, ey - 1, 6, 6, '#FFFFFF')
      px(ex - 1, ey - 1, 6, 1, color)
      px(ex - 1, ey + 4, 6, 1, color)
      px(ex - 1, ey - 1, 1, 6, color)
      px(ex + 4, ey - 1, 1, 6, color)
      px(ex + 1, ey + 1, 2, 2, color)
    }
    return
  }

  if (style === 'error-dizzy') {
    for (const ex of [lx, rx]) {
      px(ex, ey, 2, 2, color)
      px(ex + 4, ey, 2, 2, color)
      px(ex + 2, ey + 2, 2, 2, color)
      px(ex, ey + 4, 2, 2, color)
      px(ex + 4, ey + 4, 2, 2, color)
    }
    return
  }

  if (style === 'error-at') {
    for (const ex of [lx, rx]) {
      px(ex - 1, ey, 6, 1, color)
      px(ex + 4, ey, 1, 5, color)
      px(ex - 1, ey + 4, 6, 1, color)
      px(ex - 1, ey + 1, 1, 3, color)
      px(ex + 1, ey + 2, 2, 1, color)
    }
    return
  }

  if (style === 'error-wave' || style === 'error-half-wave') {
    for (const [idx, ex] of [lx, rx].entries()) {
      if (style === 'error-half-wave' && idx === 0) {
        px(ex - 1, ey + 2, 6, 2, color)
      } else {
        px(ex - 1, ey + 2, 2, 2, color)
        px(ex + 1, ey + 1, 2, 2, color)
        px(ex + 3, ey + 2, 2, 2, color)
      }
    }
    return
  }

  const gx = Math.max(-1, Math.min(1, Math.round(pupilOffsetX)))
  const gy = Math.max(-1, Math.min(1, Math.round(pupilOffsetY)))
  const hiX = gx > 0 ? 2 : 0
  const hiY = gy > 0 ? 2 : 0

  if (species === 'cat') {
    if (tokens.has('pupil-dilated')) {
      for (const ex of [lx, rx]) {
        px(ex + gx, ey + gy, 4, 4, color)
        px(ex + gx + (gx > 0 ? 2 : 0), ey + gy + (gy > 0 ? 2 : 0), 2, 2, '#FFFFFF')
      }
      return
    }
    const slitHighlightX = gx > 0 ? 3 : 0
    for (const ex of [lx, rx]) {
      px(ex + gx, ey + gy, 4, 4, '#4A3342')
      px(ex + gx + 1, ey + gy, 2, 4, color)
      px(ex + gx + slitHighlightX, ey + gy + (gy > 0 ? 2 : 0), 1, 2, '#FFFFFF')
    }
    return
  }

  if (species === 'slime') {
    for (const ex of [lx, rx]) {
      px(ex + gx, ey + gy, 4, 3, color)
      px(ex + gx + 1, ey + gy + 3, 2, 1, color)
      px(ex + gx + (gx > 0 ? 2 : 1), ey + gy, 1, 2, '#FFFFFF')
      px(ex + gx + (gx > 0 ? 0 : 3), ey + gy + 2, 1, 1, 'rgba(140, 232, 255, 0.88)')
    }
    return
  }

  const twinkleX = hiX === 0 ? 3 : 0
  const twinkleY = hiY === 0 ? 3 : 0
  for (const ex of [lx, rx]) {
    px(ex + gx, ey + gy, 4, 4, color)
    px(ex + gx + hiX, ey + gy + hiY, 2, 2, '#FFFFFF')
    px(ex + gx + twinkleX, ey + gy + twinkleY, 1, 1, '#FFF3DF')
  }
}

export function drawBrowPair(
  px: PixelPlotter,
  species: PixelPetStyle,
  _bodyFrame: PixelPetBodyFrameKey,
  style: PixelBrowStyle,
  lx: number,
  rx: number,
  ey: number,
  color: string
): void {
  if (style === 'none') return

  if (species === 'slime') {
    const refractionColor =
      _bodyFrame === 'angry' ? 'rgba(255, 226, 234, 0.82)' : 'rgba(216, 247, 255, 0.82)'
    if (style === 'angry') {
      px(lx + 1, ey - 2, 3, 1, refractionColor)
      px(lx + 3, ey - 1, 2, 1, refractionColor)
      px(rx, ey - 2, 3, 1, refractionColor)
      px(rx - 1, ey - 1, 2, 1, refractionColor)
      return
    }
    if (style === 'sad') {
      px(lx, ey - 1, 2, 1, refractionColor)
      px(lx + 2, ey - 2, 2, 1, refractionColor)
      px(rx + 2, ey - 1, 2, 1, refractionColor)
      px(rx, ey - 2, 2, 1, refractionColor)
      return
    }
    if (style === 'disappointed') {
      px(lx, ey - 2, 4, 1, refractionColor)
      px(rx, ey - 2, 4, 1, refractionColor)
    }
    return
  }

  if (species === 'dog') {
    if (style === 'angry') {
      px(lx + 2, ey - 1, 3, 1, color)
      px(rx - 1, ey - 1, 3, 1, color)
      return
    }
    if (style === 'disappointed') {
      px(lx, ey - 1, 4, 1, color)
      px(rx, ey - 1, 4, 1, color)
    }
    return
  }

  if (style === 'angry') {
    px(lx - 1, ey - 2, 3, 1, color)
    px(lx + 2, ey - 1, 3, 1, color)
    px(rx + 2, ey - 2, 3, 1, color)
    px(rx - 1, ey - 1, 3, 1, color)
    px(Math.floor((lx + rx) / 2) + 1, ey - 3, 2, 1, color)
    return
  }
  if (style === 'sad') {
    px(lx - 1, ey - 1, 3, 1, color)
    px(lx + 2, ey - 2, 2, 1, color)
    px(rx + 2, ey - 1, 3, 1, color)
    px(rx, ey - 2, 2, 1, color)
    return
  }
  if (style === 'disappointed') {
    px(lx - 1, ey - 1, 5, 1, color)
    px(rx, ey - 1, 5, 1, color)
  }
}

export function drawMouth(
  px: PixelPlotter,
  style: PixelMouthStyle,
  mx: number,
  my: number,
  outlineColor: string,
  openColor: string,
  pantExtended = false,
  species: PixelPetStyle = 'cat'
): void {
  if (style === 'cat-w') {
    px(mx - 3, my, 1, 2, outlineColor)
    px(mx - 2, my + 1, 2, 2, outlineColor)
    px(mx, my, 2, 2, outlineColor)
    px(mx + 2, my + 1, 2, 2, outlineColor)
    px(mx + 4, my, 1, 2, outlineColor)
    return
  }
  if (style === 'dog-smile') {
    px(mx - 3, my, 1, 2, outlineColor)
    px(mx + 4, my, 1, 2, outlineColor)
    px(mx - 2, my + 1, 1, 1, outlineColor)
    px(mx + 3, my + 1, 1, 1, outlineColor)
    px(mx - 2, my + 2, 6, 1, outlineColor)
    return
  }
  if (style === 'dog-pant') {
    px(mx - 3, my, 1, 1, outlineColor)
    px(mx + 4, my, 1, 1, outlineColor)
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 1, my + 1, 4, 2, openColor)
    px(mx, my + 3, 2, pantExtended ? 2 : 1, openColor)
    px(mx, my + 2, 1, 1, '#FFB5C2')
    return
  }
  if (style === 'dog-muzzle-o') {
    px(mx, my - 1, 2, 1, outlineColor)
    px(mx - 1, my, 4, 3, outlineColor)
    px(mx, my + 1, 2, 1, openColor)
    return
  }
  if (style === 'slime-o-jelly') {
    px(mx - 1, my, 4, 1, outlineColor)
    px(mx - 2, my + 1, 1, 2, outlineColor)
    px(mx + 3, my + 1, 1, 2, outlineColor)
    px(mx - 1, my + 3, 4, 1, outlineColor)
    px(mx - 1, my + 1, 4, 2, openColor)
    px(mx - 1, my + 1, 1, 1, '#FFFFFF')
    return
  }
  if (style === 'slime-wavy') {
    px(mx - 3, my + 1, 1, 1, outlineColor)
    px(mx - 2, my, 2, 1, outlineColor)
    px(mx, my + 1, 2, 1, outlineColor)
    px(mx + 2, my + 2, 2, 1, outlineColor)
    px(mx + 4, my + 1, 1, 1, outlineColor)
    return
  }
  if (style === 'slime-grin') {
    px(mx - 3, my, 8, 1, outlineColor)
    px(mx - 3, my + 1, 1, 1, outlineColor)
    px(mx + 4, my + 1, 1, 1, outlineColor)
    px(mx - 2, my + 2, 1, 1, outlineColor)
    px(mx + 3, my + 2, 1, 1, outlineColor)
    px(mx - 1, my + 3, 4, 1, outlineColor)
    px(mx - 2, my + 1, 6, 1, openColor)
    px(mx - 1, my + 2, 4, 1, openColor)
    px(mx - 1, my + 1, 1, 1, '#FFFFFF')
    return
  }
  if (style === 'smile-d') {
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 1, my + 2, 4, 2, openColor)
    return
  }
  if (style === 'tongue') {
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 1, my + 2, 4, 2, openColor)
    px(mx, my + 4, 2, 1, openColor)
    return
  }
  if (style === 'fang') {
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 2, my + 2, 6, 2, openColor)
    px(mx - 1, my + 2, 2, 2, '#FFFFFF')
    px(mx + 2, my + 2, 1, 1, '#FFFFFF')
    return
  }
  if (style === 'small-o' || style === 'talk-half') {
    px(mx - 1, my, 4, 3, outlineColor)
    px(mx, my + 1, 2, 1, openColor)
    if (species === 'slime' && style === 'talk-half') {
      px(mx, my + 1, 1, 1, '#FFFFFF')
    }
    return
  }
  if (style === 'talk-open') {
    px(mx - 2, my - 1, 6, 5, outlineColor)
    px(mx - 1, my, 4, 3, openColor)
    if (species === 'slime') {
      px(mx - 1, my, 1, 1, '#FFFFFF')
    } else if (species === 'dog' && pantExtended) {
      px(mx, my + 2, 2, 1, '#FFB5C2')
    }
    return
  }
  if (style === 'talk-angry-open') {
    px(mx - 2, my - 1, 6, 5, outlineColor)
    // Slime uses high-contrast emotion-overridden deep wine cavity instead of blending red-on-coral (OPT-SLIME-P2)
    px(mx - 1, my, 4, 3, species === 'slime' ? openColor : '#E04652')
    px(mx - 1, my, 1, 1, '#FFF1F0')
    px(mx + 2, my, 1, 1, '#FFF1F0')
    return
  }
  // flat or talk-closed
  px(mx - 2, my + 1, 6, 2, outlineColor)
}
