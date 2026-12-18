import {
  PIXEL_PET_GRID_SIZE,
  type PixelPetBodyFrameKey,
  type PixelPetStyleManifest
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
    if (bodyFrame === 'sleep') return 6
    return 0
  }
  if (bodyFrame === 'happy_1' || bodyFrame === 'special_1') return -2
  if (bodyFrame === 'disappointed') return 2
  if (bodyFrame === 'action_0') return style === 'dog' ? 4 : 2
  if (bodyFrame === 'action_1') return style === 'cat' ? 4 : 2
  if (bodyFrame === 'sleep') return 4
  return 0
}

export function resolveFaceXShift(style: PixelPetStyle, bodyFrame: PixelPetBodyFrameKey): number {
  if (bodyFrame === 'thinking' && style === 'cat') return 2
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

export function drawSpeciesCheeks(
  px: PixelPlotter,
  manifest: PixelPetStyleManifest,
  plan: PixelPetFramePlan,
  anchors: ResolvedFaceAnchors
): void {
  if (!plan.showCheeks) return
  const { lx, rx, ey } = anchors
  const cheek = manifest.palette.cheek

  if (manifest.style === 'dog') {
    // Slightly tucked cheek blush matching wider dog eye spacing (leftEyeX=21, rightEyeX=39)
    px(lx - 3, ey + 5, 4, 2, cheek)
    px(rx + 3, ey + 5, 4, 2, cheek)
    return
  }

  px(lx - 4, ey + 5, 4, 2, cheek)
  px(rx + 4, ey + 5, 4, 2, cheek)
  if (manifest.style === 'slime') {
    // Subtle wet translucent blush glint
    px(lx - 3, ey + 5, 1, 1, '#FFD0E6')
    px(rx + 5, ey + 5, 1, 1, '#FFD0E6')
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

  // Delicate 3x1 cheek whiskers placed strictly below blush (ey+5..6) in verified white cheeks
  const { lx, rx, ey } = anchors
  const whiskerColor = '#C99A8E'
  const isUpturned = tokens.has('whiskers-up')
  const isBouncing = tokens.has('whiskers-bounce')
  const isDrooping = tokens.has('whiskers-droop')
  const isBristling = tokens.has('whiskers-bristle')

  px(lx - 5, ey + 7, 3, 1, whiskerColor)
  px(rx + 6, ey + 7, 3, 1, whiskerColor)

  if (isUpturned) {
    // Upturned outer whisker tips strictly outside blush bounds (x=lx-5 and x=rx+8)
    px(lx - 5, ey + 6, 1, 1, whiskerColor)
    px(rx + 8, ey + 6, 1, 1, whiskerColor)
  } else if (isBouncing) {
    px(lx - 4, ey + 8, 2, 1, '#D8B0A4')
    px(rx + 6, ey + 8, 2, 1, '#D8B0A4')
  } else if (isDrooping) {
    px(lx - 5, ey + 8, 1, 1, '#B3887D')
    px(rx + 8, ey + 8, 1, 1, '#B3887D')
  } else if (isBristling) {
    // Stiff flared bristle tips in deeper feline brown (strictly outside blush & keeping base #C99A8E count=2)
    px(lx - 6, ey + 6, 1, 1, '#9B6E60')
    px(rx + 9, ey + 6, 1, 1, '#9B6E60')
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
  const outline = '#3B2830'
  const brown = '#7A5348'
  const brownMid = '#9B6E60'
  const orange = '#F6AC63'
  const orangeShade = '#DF8540'
  // When facing away, mirror calico colors (orange on left-back, brown on right-back) and replace pink ear canals with fur
  const leftFur = backFacing ? orange : brown
  const leftAccent = backFacing ? orangeShade : creamColor(bodyFrame)
  const leftInnerLight = backFacing ? orangeShade : '#FFA5BB'
  const leftInnerPink = backFacing ? orange : '#F07F9B'
  const rightFur = backFacing ? brown : orange
  const rightShade = backFacing ? brownMid : orangeShade
  const rightInnerLight = backFacing ? brownMid : '#FFA5BB'
  const rightInnerPink = backFacing ? brown : '#F07F9B'

  if (pose === 'ears-airplane') {
    const lx = xShift
    // Swept-back flattened airplane ears seamlessly bridged into the crown outline (matches angry silhouette)
    // Left airplane ear
    px(10 + lx, headTop - 2, 4, 2, outline)
    px(8 + lx, headTop, 2, 2, outline)
    px(10 + lx, headTop, 4, 2, leftFur)
    px(14 + lx, headTop, 6, 2, outline)
    px(10 + lx, headTop + 2, 2, 2, outline)
    px(12 + lx, headTop + 2, 4, 2, leftFur)
    px(16 + lx, headTop + 2, 4, 2, leftAccent)
    px(12 + lx, headTop + 4, 2, 2, outline)
    px(14 + lx, headTop + 4, 2, 2, leftFur)
    px(16 + lx, headTop + 4, 2, 2, leftInnerLight)
    // Right airplane ear
    px(50 + lx, headTop - 2, 4, 2, outline)
    px(44 + lx, headTop, 6, 2, outline)
    px(50 + lx, headTop, 4, 2, rightFur)
    px(54 + lx, headTop, 2, 2, outline)
    px(44 + lx, headTop + 2, 4, 2, rightFur)
    px(48 + lx, headTop + 2, 4, 2, rightShade)
    px(52 + lx, headTop + 2, 2, 2, outline)
    px(46 + lx, headTop + 4, 2, 2, rightInnerPink)
    px(48 + lx, headTop + 4, 2, 2, rightFur)
    px(50 + lx, headTop + 4, 2, 2, outline)
    return
  }

  if (pose === 'ears-droop') {
    const lx = xShift
    // Left drooped soft calico ear
    px(12 + lx, headTop + 2, 4, 2, outline)
    px(8 + lx, headTop + 4, 4, 2, outline)
    px(12 + lx, headTop + 4, 4, 2, leftFur)
    px(6 + lx, headTop + 6, 2, 2, outline)
    px(8 + lx, headTop + 6, 4, 2, leftFur)
    px(12 + lx, headTop + 6, 2, 2, leftInnerLight)
    px(6 + lx, headTop + 8, 2, 2, outline)
    px(8 + lx, headTop + 8, 4, 2, leftFur)
    px(12 + lx, headTop + 8, 2, 2, leftInnerPink)
    px(8 + lx, headTop + 10, 4, 2, outline)
    // Right drooped soft calico ear
    px(48 + lx, headTop + 2, 4, 2, outline)
    px(48 + lx, headTop + 4, 4, 2, rightFur)
    px(52 + lx, headTop + 4, 4, 2, outline)
    px(50 + lx, headTop + 6, 2, 2, rightInnerLight)
    px(52 + lx, headTop + 6, 4, 2, rightFur)
    px(56 + lx, headTop + 6, 2, 2, outline)
    px(50 + lx, headTop + 8, 2, 2, rightInnerPink)
    px(52 + lx, headTop + 8, 4, 2, rightShade)
    px(56 + lx, headTop + 8, 2, 2, outline)
    px(52 + lx, headTop + 10, 4, 2, outline)
    return
  }

  const leftLift = pose === 'ears-perked' ? 2 : 0
  const rightLift = pose === 'ears-perked' || pose === 'ears-twitch' ? 2 : 0
  const ly = Math.max(4, headTop - 6 - leftLift)
  const ry = Math.max(4, headTop - 6 - rightLift)

  // Left upright/perked pointed ear
  px(18 + xShift, ly, 2, 2, outline)
  px(16 + xShift, ly + 2, 2, 2, outline)
  px(18 + xShift, ly + 2, 2, 2, leftFur)
  px(20 + xShift, ly + 2, 2, 2, outline)
  px(14 + xShift, ly + 4, 2, 2, outline)
  px(16 + xShift, ly + 4, 4, 2, leftFur)
  px(20 + xShift, ly + 4, 2, 2, leftAccent)
  px(22 + xShift, ly + 4, 2, 2, outline)
  px(14 + xShift, headTop, 2, 2, outline)
  px(16 + xShift, headTop, 2, 2, leftFur)
  px(18 + xShift, headTop, 2, 2, leftInnerLight)
  px(20 + xShift, headTop, 4, 2, leftAccent)
  px(14 + xShift, headTop + 2, 2, 2, outline)
  px(16 + xShift, headTop + 2, 2, 2, leftAccent)
  px(18 + xShift, headTop + 2, 2, 2, leftInnerPink)
  if (leftLift > 0) {
    // Extend lower ear base seamlessly into crown with closed inner outline
    px(14 + xShift, headTop - 2, 2, 2, outline)
    px(16 + xShift, headTop - 2, 2, 2, leftFur)
    px(18 + xShift, headTop - 2, 2, 2, leftInnerLight)
    px(20 + xShift, headTop - 2, 2, 2, leftAccent)
    px(22 + xShift, headTop - 2, 2, 2, outline)
  }

  // Right upright/twitch/perked pointed ear
  px(44 + xShift, ry, 2, 2, outline)
  px(42 + xShift, ry + 2, 2, 2, outline)
  px(44 + xShift, ry + 2, 2, 2, rightFur)
  px(46 + xShift, ry + 2, 2, 2, outline)
  px(40 + xShift, ry + 4, 2, 2, outline)
  px(42 + xShift, ry + 4, 4, 2, rightFur)
  px(46 + xShift, ry + 4, 2, 2, rightShade)
  px(48 + xShift, ry + 4, 2, 2, outline)
  px(40 + xShift, headTop, 4, 2, rightFur)
  px(44 + xShift, headTop, 2, 2, rightInnerPink)
  px(46 + xShift, headTop, 2, 2, rightFur)
  px(48 + xShift, headTop, 2, 2, outline)
  px(44 + xShift, headTop + 2, 2, 2, rightInnerPink)
  px(46 + xShift, headTop + 2, 2, 2, rightFur)
  px(48 + xShift, headTop + 2, 2, 2, outline)
  if (rightLift > 0) {
    px(40 + xShift, headTop - 2, 2, 2, outline)
    px(42 + xShift, headTop - 2, 2, 2, rightFur)
    px(44 + xShift, headTop - 2, 2, 2, rightInnerLight)
    px(46 + xShift, headTop - 2, 2, 2, rightFur)
    px(48 + xShift, headTop - 2, 2, 2, outline)
  }
}

function creamColor(bodyFrame: PixelPetBodyFrameKey): string {
  return bodyFrame === 'angry' ? '#FFF1F4' : '#FFF9F0'
}

function drawDogAnatomyLayer(
  px: PixelPlotter,
  plan: PixelPetFramePlan,
  anchors: ResolvedFaceAnchors,
  tokens: Set<string>
): void {
  const earPose = tokens.has('shiba-ears-pin')
    ? 'shiba-ears-pin'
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

  // Subtle wag motion accents strictly in outer transparent area beyond curled tail
  if (
    nosePose === 'nose-wag' &&
    plan.activity !== 'error' &&
    plan.bodyOffsetX + 62 <= PIXEL_PET_GRID_SIZE
  ) {
    if (plan.bodyFrame === 'action_0') {
      // Raised Shiba play-bow tail motion glint cleanly above tucked tail arch (inside silhouette bounds)
      px(50, 22, 2, 1, '#FFE3A8')
      px(53, 21, 1, 1, '#F4A950')
    } else {
      const wagY = plan.bodyFrame === 'happy_1' ? 29 : 33
      px(60, wagY, 2, 1, '#FFE3A8')
      px(61, wagY + 2, 1, 1, '#F4A950')
    }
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
  const outline = '#3D261C'
  const fur = bodyFrame === 'angry' ? '#F29446' : '#F4A950'
  const shade = '#DA7F35'
  const innerPink = '#F7A89E'
  const innerCream = '#FFF7EA'

  if (pose === 'shiba-ears-pin') {
    // Alert pinned-back Shiba ears seamlessly bridged into the rounded head outline
    px(10 + xShift, headTop, 4, 2, outline)
    px(8 + xShift, headTop + 2, 2, 2, outline)
    px(10 + xShift, headTop + 2, 4, 2, fur)
    px(14 + xShift, headTop + 2, 6, 2, outline)
    px(10 + xShift, headTop + 4, 2, 2, outline)
    px(12 + xShift, headTop + 4, 2, 2, fur)
    px(14 + xShift, headTop + 4, 2, 2, shade)
    px(16 + xShift, headTop + 4, 4, 2, fur)

    px(50 + xShift, headTop, 4, 2, outline)
    px(44 + xShift, headTop + 2, 6, 2, outline)
    px(50 + xShift, headTop + 2, 4, 2, fur)
    px(54 + xShift, headTop + 2, 2, 2, outline)
    px(44 + xShift, headTop + 4, 4, 2, fur)
    px(48 + xShift, headTop + 4, 2, 2, shade)
    px(50 + xShift, headTop + 4, 2, 2, fur)
    px(52 + xShift, headTop + 4, 2, 2, outline)
    return
  }

  if (pose === 'shiba-ears-droop') {
    // Wide floppy drooped Shiba ears
    px(10 + xShift, headTop + 2, 6, 2, outline)
    px(8 + xShift, headTop + 4, 2, 2, outline)
    px(10 + xShift, headTop + 4, 4, 2, fur)
    px(14 + xShift, headTop + 4, 2, 2, shade)
    px(6 + xShift, headTop + 6, 2, 2, outline)
    px(8 + xShift, headTop + 6, 2, 2, fur)
    px(10 + xShift, headTop + 6, 4, 2, innerPink)
    px(6 + xShift, headTop + 8, 2, 2, outline)
    px(8 + xShift, headTop + 8, 4, 2, fur)
    px(12 + xShift, headTop + 8, 2, 2, shade)
    px(8 + xShift, headTop + 10, 4, 2, outline)

    px(48 + xShift, headTop + 2, 6, 2, outline)
    px(48 + xShift, headTop + 4, 2, 2, shade)
    px(50 + xShift, headTop + 4, 4, 2, fur)
    px(54 + xShift, headTop + 4, 2, 2, outline)
    px(50 + xShift, headTop + 6, 4, 2, innerPink)
    px(54 + xShift, headTop + 6, 2, 2, fur)
    px(56 + xShift, headTop + 6, 2, 2, outline)
    px(50 + xShift, headTop + 8, 2, 2, shade)
    px(52 + xShift, headTop + 8, 4, 2, fur)
    px(56 + xShift, headTop + 8, 2, 2, outline)
    px(52 + xShift, headTop + 10, 4, 2, outline)
    return
  }

  const leftLift = pose === 'shiba-ears-perk' ? 2 : pose === 'shiba-ears-tilt' ? -2 : 0
  const rightLift =
    pose === 'shiba-ears-perk' || pose === 'shiba-ears-tilt' || pose === 'shiba-ears-twitch' ? 2 : 0
  const ly = Math.max(4, headTop - 4 - leftLift)
  const ry = Math.max(4, headTop - 4 - rightLift)
  const leftOut = pose === 'shiba-ears-tilt' ? -2 : 0

  // Left Shiba rounded ear
  px(14 + xShift + leftOut, ly, 4, 2, outline)
  px(12 + xShift + leftOut, ly + 2, 2, 2, outline)
  px(14 + xShift + leftOut, ly + 2, 4, 2, fur)
  px(18 + xShift + leftOut, ly + 2, 2, 2, outline)
  px(10 + xShift + leftOut, ly + 4, 2, 2, outline)
  px(12 + xShift + leftOut, ly + 4, 2, 2, fur)
  px(14 + xShift + leftOut, ly + 4, 2, 2, shade)
  px(16 + xShift + leftOut, ly + 4, 4, 2, fur)
  px(10 + xShift + leftOut, headTop + 2, 2, 2, outline)
  px(12 + xShift + leftOut, headTop + 2, 2, 2, fur)
  px(14 + xShift + leftOut, headTop + 2, 4, 2, innerPink)
  px(10 + xShift + leftOut, headTop + 4, 2, 2, outline)
  px(12 + xShift + leftOut, headTop + 4, 4, 2, fur)
  px(16 + xShift + leftOut, headTop + 4, 2, 2, innerCream)
  if (pose === 'shiba-ears-tilt') {
    // Seamlessly bridge tilted left ear into rounded forehead crown
    px(16 + xShift + leftOut, headTop + 2, 4, 2, fur)
    px(18 + xShift + leftOut, headTop + 4, 2, 2, fur)
  }
  if (leftLift > 0) {
    px(20 + xShift, headTop - 2, 2, 2, outline)
    px(10 + xShift, headTop, 2, 2, outline)
    px(12 + xShift, headTop, 2, 2, fur)
    px(14 + xShift, headTop, 4, 2, innerPink)
    px(18 + xShift, headTop, 2, 2, fur)
  }

  // Right Shiba rounded ear
  px(46 + xShift, ry, 4, 2, outline)
  px(44 + xShift, ry + 2, 2, 2, outline)
  px(46 + xShift, ry + 2, 4, 2, fur)
  px(50 + xShift, ry + 2, 2, 2, outline)
  px(44 + xShift, ry + 4, 4, 2, fur)
  px(48 + xShift, ry + 4, 2, 2, shade)
  px(50 + xShift, ry + 4, 2, 2, fur)
  px(52 + xShift, ry + 4, 2, 2, outline)
  px(46 + xShift, headTop + 2, 4, 2, innerPink)
  px(50 + xShift, headTop + 2, 2, 2, fur)
  px(52 + xShift, headTop + 2, 2, 2, outline)
  px(46 + xShift, headTop + 4, 2, 2, innerCream)
  px(48 + xShift, headTop + 4, 4, 2, fur)
  px(52 + xShift, headTop + 4, 2, 2, outline)
  if (rightLift > 0) {
    px(42 + xShift, headTop - 2, 2, 2, outline)
    px(44 + xShift, headTop, 2, 2, fur)
    px(46 + xShift, headTop, 4, 2, innerPink)
    px(50 + xShift, headTop, 2, 2, fur)
    px(52 + xShift, headTop, 2, 2, outline)
  }
}

function drawDogBeanBrows(px: PixelPlotter, pose: string, anchors: ResolvedFaceAnchors): void {
  const { lx, rx, browY } = anchors
  const beanColor = '#FFF7EA'
  const beanShade = '#DA7F35'

  if (pose === 'beans-high') {
    // High joyful Shiba cream bean brows with crisp warm under-shadow for high contrast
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
    // Curious Shiba asymmetric high-left / low-right bean brows
    px(lx + 1, browY - 1, 2, 2, beanColor)
    px(rx + 1, browY + 1, 2, 2, beanColor)
    return
  }
  if (pose === 'beans-sad') {
    // Inverted-V ('八字') drooping Shiba bean brows
    px(lx, browY + 1, 2, 2, beanColor)
    px(lx + 2, browY, 1, 1, beanColor)
    px(rx + 1, browY, 1, 1, beanColor)
    px(rx + 2, browY + 1, 2, 2, beanColor)
    return
  }
  if (pose === 'beans-angry') {
    // V-shaped ('倒八字') furrowed Shiba bean brows
    px(lx, browY, 1, 1, beanColor)
    px(lx + 1, browY + 1, 2, 2, beanColor)
    px(rx + 1, browY + 1, 2, 2, beanColor)
    px(rx + 3, browY, 1, 1, beanColor)
    return
  }
  if (pose === 'beans-low') {
    // Heavy lowered flat Shiba bean brows resting close above eyes
    px(lx, browY + 2, 3, 2, beanColor)
    px(rx + 1, browY + 2, 3, 2, beanColor)
    return
  }
  // beans-neutral: classic 2x2 centered Shiba cream bean brows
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
  px(anchors.mx - 1, ny, 4, 2, '#3D261C')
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

  const corePose = tokens.has('core-jitter')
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
  drawSlimeCore(px, corePose, anchors, pupilOffsetX, pupilOffsetY)
}

function drawSlimeCrown(
  px: PixelPlotter,
  pose: string,
  bodyFrame: PixelPetBodyFrameKey,
  baseCrownY: number
): void {
  const outline =
    bodyFrame === 'angry'
      ? '#5C1429'
      : bodyFrame === 'sad'
        ? '#182E5E'
        : bodyFrame === 'disappointed'
          ? '#24385E'
          : '#163973'
  const gold = '#FFE066'
  const shade = '#E39A28'
  const gem = bodyFrame === 'angry' ? '#4CE0FF' : '#FF4A78'
  const gemGlint = '#FFD0DC'

  let cx = 22
  let cy = baseCrownY
  let tilt = 0

  if (pose === 'crown-bob') {
    cy = bodyFrame === 'happy_0' ? Math.max(4, baseCrownY - 1) : baseCrownY
  } else if (pose === 'crown-pop') {
    cy = Math.max(4, baseCrownY - 2)
  } else if (pose === 'crown-tilt') {
    cx = 23
    tilt = 1
  } else if (pose === 'crown-slip') {
    if (bodyFrame === 'action_1') {
      // Narrow gravity teardrop tip: slip +2px with 1px tilt so crown stays perched on upper-right gel shoulder
      cx = 24
      cy = baseCrownY + 2
      tilt = 1
    } else {
      cx = 26
      cy = baseCrownY + 2
    }
  } else if (pose === 'crown-low') {
    cy = baseCrownY + 2
  }

  // Row 0 (top 3 prongs, tilted cleanly when pose === 'crown-tilt')
  px(cx + 2, cy - tilt, 2, 2 + tilt, outline)
  px(cx + 8, cy, 4, 2, outline)
  px(cx + 16, cy + tilt, 2, 2, outline)

  // Row 1 (prong shine + outline valleys)
  px(cx, cy + 2, 2, 2, outline)
  px(cx + 2, cy + 2, 2, 2, '#FFFFFF')
  px(cx + 4, cy + 2, 4, 2, outline)
  px(cx + 8, cy + 2, 2, 2, '#FFFFFF')
  px(cx + 10, cy + 2, 2, 2, gold)
  px(cx + 12, cy + 2, 4, 2, outline)
  px(cx + 16, cy + 2, 2, 2, gold)
  px(cx + 18, cy + 2, 2, 2, outline)

  // Row 2 (upper crown body)
  px(cx, cy + 4, 2, 2, outline)
  px(cx + 2, cy + 4, 2, 2, gold)
  px(cx + 4, cy + 4, 2, 2, outline)
  px(cx + 6, cy + 4, 8, 2, gold)
  px(cx + 14, cy + 4, 2, 2, outline)
  px(cx + 16, cy + 4, 2, 2, shade)
  px(cx + 18, cy + 4, 2, 2, outline)

  // Row 3 (mid gold band)
  px(cx, cy + 6, 2, 2, outline)
  px(cx + 2, cy + 6, 14, 2, gold)
  px(cx + 16, cy + 6, 2, 2, shade)
  px(cx + 18, cy + 6, 2, 2, outline)

  // Row 4 (gem band + shaded base trim, strictly inside cy..cy+9)
  px(cx, cy + 8, 2, 2, outline)
  px(cx + 2, cy + 8, 2, 2, shade)
  px(cx + 4, cy + 8, 2, 2, gold)
  px(cx + 6, cy + 8, 2, 2, shade)
  px(cx + 8, cy + 8, 2, 2, gem)
  px(cx + 10, cy + 8, 2, 2, gemGlint)
  px(cx + 12, cy + 8, 2, 2, shade)
  px(cx + 14, cy + 8, 2, 2, gold)
  px(cx + 16, cy + 8, 2, 2, shade)
  px(cx + 18, cy + 8, 2, 2, outline)
}

function drawSlimeCore(
  px: PixelPlotter,
  pose: string,
  anchors: ResolvedFaceAnchors,
  pupilOffsetX: number,
  pupilOffsetY: number
): void {
  const gx = Math.max(-1, Math.min(1, Math.round(pupilOffsetX)))
  const gy = Math.max(-1, Math.min(1, Math.round(pupilOffsetY)))
  const coreX = anchors.coreX - 1 + gx
  const sinkOffset = pose === 'core-sink' ? 2 : 0
  const coreY = anchors.coreY + Math.min(0, gy) + sinkOffset

  if (pose === 'core-spark') {
    // Glowing internal thinking star-core inside translucent gel
    px(coreX - 1, coreY, 4, 2, 'rgba(255, 244, 184, 0.55)')
    px(coreX, coreY - 1, 2, 4, 'rgba(255, 244, 184, 0.55)')
    px(coreX, coreY, 2, 2, '#FFFFFF')
    return
  }

  if (pose === 'core-droplets') {
    // Bright core + two floating internal water droplets (no particle throttle impact)
    px(coreX, coreY, 2, 2, 'rgba(216, 247, 255, 0.65)')
    px(coreX, coreY, 1, 1, '#FFFFFF')
    px(anchors.lx - 4, anchors.ey - 2, 2, 2, 'rgba(216, 247, 255, 0.65)')
    px(anchors.lx - 4, anchors.ey - 2, 1, 1, '#FFFFFF')
    px(anchors.rx + 6, anchors.ey - 1, 2, 2, 'rgba(216, 247, 255, 0.65)')
    px(anchors.rx + 6, anchors.ey - 1, 1, 1, '#FFFFFF')
    return
  }

  if (pose === 'core-jitter') {
    // Horizontal translucent gel shock ripple band across slime belly
    px(anchors.mx - 6, coreY + 1, 14, 1, 'rgba(255, 255, 255, 0.45)')
    px(coreX, coreY, 2, 2, 'rgba(216, 247, 255, 0.7)')
    px(coreX, coreY, 1, 1, '#FFFFFF')
    return
  }

  if (pose === 'core-pulse') {
    px(coreX, coreY, 3, 2, 'rgba(255, 214, 224, 0.6)')
    px(coreX + 1, coreY, 1, 1, '#FFFFFF')
    return
  }

  const halo = pose === 'core-sink' ? 'rgba(155, 205, 245, 0.45)' : 'rgba(216, 247, 255, 0.55)'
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
      // Translucent highlight dot tucked inside high crescent arch
      px(lx + 1, ey + 2 + lift, 1, 1, '#A8F0FF')
      px(rx + 1, ey + 2 + lift, 1, 1, '#A8F0FF')
    }
    return
  }

  if (style === 'sad' || style === 'glance-down') {
    const shiftX = style === 'glance-down' ? 1 : 0
    for (const ex of [lx, rx]) {
      if (species === 'cat') {
        // Watery feline vertical slit eye
        px(ex + shiftX, ey + 1, 4, 4, '#4A3342')
        px(ex + shiftX + 1, ey + 1, 2, 4, color)
        px(ex + shiftX, ey + 1, 1, 2, '#FFFFFF')
        px(ex + shiftX + 2, ey + 3, 2, 2, '#6CE0FF')
      } else if (species === 'slime') {
        // Drooping teardrop gel eye
        px(ex + shiftX + 1, ey + 1, 2, 1, color)
        px(ex + shiftX, ey + 2, 4, 3, color)
        px(ex + shiftX + 1, ey + 2, 1, 1, '#FFFFFF')
        px(ex + shiftX + 2, ey + 4, 2, 1, '#8CE8FF')
      } else {
        // Dog: big round watery puppy eye with 2px lower cyan tear sheen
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
      // Slanted triangular feline slit glare
      px(lx + shiftX, ey + 1, 4, 2, '#4A3342')
      px(lx + shiftX + 1, ey + 1, 2, 3, color)
      px(lx + shiftX, ey + 1, 1, 1, '#FFFFFF')
      px(rx + shiftX, ey + 1, 4, 2, '#4A3342')
      px(rx + shiftX + 1, ey + 1, 2, 3, color)
      px(rx + shiftX + 3, ey + 1, 1, 1, '#FFFFFF')
      return
    }
    if (species === 'slime') {
      // Sharp faceted gel eye
      px(lx + shiftX + 1, ey + 1, 3, 3, color)
      px(lx + shiftX, ey + 2, 1, 2, color)
      px(lx + shiftX + 2, ey + 1, 1, 1, '#FFD0DC')
      px(rx + shiftX, ey + 1, 3, 3, color)
      px(rx + shiftX + 3, ey + 2, 1, 2, color)
      px(rx + shiftX + 1, ey + 1, 1, 1, '#FFD0DC')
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
      // Cat thinking: subtle single-eye squint on left + poised vertical slit glance-up on right
      px(lx, ey + 1, 4, 2, '#4A3342')
      px(lx + 1, ey + 1, 2, 2, color)
      px(lx + 3, ey + 1, 1, 1, '#FFFFFF')
      px(rx + 1, ey - 1, 4, 4, '#4A3342')
      px(rx + 2, ey - 1, 2, 4, color)
      px(rx + 4, ey - 1, 1, 2, '#FFFFFF')
      return
    }
    if (species === 'slime') {
      // Floating gel droplet eyes drifting up
      for (const ex of [lx, rx]) {
        px(ex + 1, ey - 1, 3, 3, color)
        px(ex + 2, ey + 2, 1, 1, color)
        px(ex + 2, ey - 1, 1, 1, '#FFFFFF')
        px(ex + 1, ey + 1, 1, 1, '#8CE8FF')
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
    // >< eyes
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
    // x x eyes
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
    // @ @ spiral dizzy eyes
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

  // Normal species-differentiated eyes with subtle gaze shift (Look-Around / Cursor Look-At)
  const gx = Math.max(-1, Math.min(1, Math.round(pupilOffsetX)))
  const gy = Math.max(-1, Math.min(1, Math.round(pupilOffsetY)))
  const hiX = gx > 0 ? 2 : 0
  const hiY = gy > 0 ? 2 : 0

  if (species === 'cat') {
    if (tokens.has('pupil-dilated')) {
      // Excited/hunting/speaking dilated 4x4 feline round pupil
      for (const ex of [lx, rx]) {
        px(ex + gx, ey + gy, 4, 4, color)
        px(ex + gx + (gx > 0 ? 2 : 0), ey + gy + (gy > 0 ? 2 : 0), 2, 2, '#FFFFFF')
      }
      return
    }
    // Classic feline eye: warm dark iris rim + centered 2x4 vertical slit pupil + crisp 1x2 glint
    const slitHighlightX = gx > 0 ? 3 : 0
    for (const ex of [lx, rx]) {
      px(ex + gx, ey + gy, 4, 4, '#4A3342')
      px(ex + gx + 1, ey + gy, 2, 4, color)
      px(ex + gx + slitHighlightX, ey + gy + (gy > 0 ? 2 : 0), 1, 2, '#FFFFFF')
    }
    return
  }

  if (species === 'slime') {
    // Gel droplet eye: pure rounded translucent bead with white specular + cyan lower refraction
    for (const ex of [lx, rx]) {
      px(ex + gx, ey + gy, 4, 3, color)
      px(ex + gx + 1, ey + gy + 3, 2, 1, color)
      px(ex + gx + (gx > 0 ? 2 : 1), ey + gy, 1, 2, '#FFFFFF')
      px(ex + gx + (gx > 0 ? 0 : 3), ey + gy + 2, 1, 1, '#8CE8FF')
    }
    return
  }

  // Dog: round bright puppy eye with 2x2 catchlight and opposite lower cream twinkle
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
    // Slime has no eyebrows: draw subtle 1px translucent liquid surface refraction arcs inside the dome (y >= 30)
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
    // Dog's primary brows are dynamic 2x2 cream bean brows rendered in drawDogBeanBrows (at browY=21).
    // Here we add only subtle upper-eyelid expression creases strictly below the bean brows.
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

  // Cat: sleek flattened upper-lid creases + subtle forehead wrinkle (no thick chunky brows)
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
    // Symmetrical kawaii 'w' mouth centered around mx + 1 (= 32 on 64x64)
    px(mx - 3, my, 1, 2, outlineColor)
    px(mx - 2, my + 1, 2, 2, outlineColor)
    px(mx, my, 2, 2, outlineColor)
    px(mx + 2, my + 1, 2, 2, outlineColor)
    px(mx + 4, my, 1, 2, outlineColor)
    return
  }
  if (style === 'dog-smile') {
    // Cheerful Shiba upturned muzzle smile arc (distinct from cat 'w')
    px(mx - 3, my, 1, 2, outlineColor)
    px(mx + 4, my, 1, 2, outlineColor)
    px(mx - 2, my + 1, 1, 1, outlineColor)
    px(mx + 3, my + 1, 1, 1, outlineColor)
    px(mx - 2, my + 2, 6, 1, outlineColor)
    return
  }
  if (style === 'dog-pant') {
    // Happy Shiba panting smile with alternating 3px/4px protruding tongue
    px(mx - 3, my, 1, 1, outlineColor)
    px(mx + 4, my, 1, 1, outlineColor)
    px(mx - 2, my, 6, 2, outlineColor)
    px(mx - 1, my + 1, 4, 2, openColor)
    px(mx, my + 3, 2, pantExtended ? 2 : 1, openColor)
    px(mx, my + 2, 1, 1, '#FFB5C2')
    return
  }
  if (style === 'dog-muzzle-o') {
    // Short philtrum under Shiba nose + puffy rounded small 'o'
    px(mx, my - 1, 2, 1, outlineColor)
    px(mx - 1, my, 4, 3, outlineColor)
    px(mx, my + 1, 2, 1, openColor)
    return
  }
  if (style === 'slime-o-jelly') {
    // Rounded translucent pink gel 'o' with white specular glint
    px(mx - 1, my, 4, 1, outlineColor)
    px(mx - 2, my + 1, 1, 2, outlineColor)
    px(mx + 3, my + 1, 1, 2, outlineColor)
    px(mx - 1, my + 3, 4, 1, outlineColor)
    px(mx - 1, my + 1, 4, 2, openColor)
    px(mx - 1, my + 1, 1, 1, '#FFFFFF')
    return
  }
  if (style === 'slime-wavy') {
    // Undulating gel squiggle '~' for wobble/disappointed/poke reactions
    px(mx - 3, my + 1, 1, 1, outlineColor)
    px(mx - 2, my, 2, 1, outlineColor)
    px(mx, my + 1, 2, 1, outlineColor)
    px(mx + 2, my + 2, 2, 1, outlineColor)
    px(mx + 4, my + 1, 1, 1, outlineColor)
    return
  }
  if (style === 'slime-grin') {
    // Wide curved translucent crescent grin with glossy white highlight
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
      // Quick happy Shiba tongue-tip flash during upbeat talking
      px(mx, my + 2, 2, 1, '#FFB5C2')
    }
    return
  }
  if (style === 'talk-angry-open') {
    px(mx - 2, my - 1, 6, 5, outlineColor)
    px(mx - 1, my, 4, 3, '#E04652')
    px(mx - 1, my, 1, 1, '#FFFFFF')
    px(mx + 2, my, 1, 1, '#FFFFFF')
    return
  }
  // flat or talk-closed
  px(mx - 2, my + 1, 6, 2, outlineColor)
}
