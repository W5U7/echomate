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
  const gx = anchors.rx + 2 // Tucked safely inside action_0 cream cheek (x=40..43, clear of brown patch & right outline)
  const gy = anchors.ey + 1 // y=31..33
  // Single narrow aloof side-glance eye peeking back
  px(gx, gy, 4, 1, palette.eye)
  px(gx + 1, gy + 1, 3, 2, '#4A3342')
  px(gx + 2, gy + 1, 2, 2, palette.eye)
  px(gx + 1, gy + 1, 1, 1, '#FFFFFF')
  // Short 2px peeking outer whisker strictly inside cheek boundary (x=45..46, y=35; outline at x=50..51)
  px(gx + 5, gy + 4, 2, 1, '#C99A8E')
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
    const isAngry = plan.bodyFrame === 'angry'
    // Translucent wet blush glint adapted strictly to angry coral body frame vs cool blue gel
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

  // Delicate 3x1 retro cheek whiskers placed strictly below blush (ey+5..6) in verified white cheeks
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

  // Feline air-righting reflex wind-rush balance streaks during airborne physics_fall (OPT-CAT-P4)
  if (tokens.has('air-righting')) {
    px(10, 46, 1, 3, '#FFF0D6')
    px(11, 49, 1, 2, '#FFE3B3')
    px(53, 46, 1, 3, '#FFF0D6')
    px(52, 49, 1, 2, '#FFE3B3')
    px(55, 36, 1, 2, '#F6AC63')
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
    // Retro 2x2 swept-back flattened airplane ears seamlessly bridged into crown outline
    // Left airplane ear (x=8..19, y=headTop-2..headTop+5)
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
    // Right airplane ear (x=44..55, y=headTop-2..headTop+5)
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
    // Retro 2x2 soft folded drooping calico ears (left x=6..15, right x=48..57)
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

  // Retro 2x2 plump pointed calico ears (upright / perked / twitch)
  const leftLift = pose === 'ears-perked' ? 2 : 0
  const rightLift = pose === 'ears-perked' || pose === 'ears-twitch' ? 2 : 0
  const ly = Math.max(4, headTop - 6 - leftLift)
  const ry = Math.max(4, headTop - 6 - rightLift)

  // Left upright/perked pointed ear (x=14..23)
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

  // Right upright/twitch/perked pointed ear (x=40..49)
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
      px(53, 21, 1, 1, '#F4A950')
    } else {
      const wagY = plan.bodyFrame === 'happy_1' ? 29 : 33
      px(60, wagY, 2, 1, '#FFE3A8')
      px(61, wagY + 2, 1, 1, '#F4A950')
    }
  }

  // OPT-DOG-P4: Alternating airborne front-paw paddling overlay on 08761ee happy_1 (0 double paws, bandana & hind paws untouched!)
  if (tokens.has('paws-paddle-a') || tokens.has('paws-paddle-b')) {
    const phaseA = tokens.has('paws-paddle-a')
    // Wide 08761ee matcha bandana ends cleanly at y=45; mask ONLY static tucked front paws at y=48..51
    // onto the exact 08761ee cream belly (#FFF7EA, x=18..45) for seamless zero-patch integration
    px(18, 48, 28, 4, '#FFF7EA')

    const leftY = phaseA ? 46 : 50
    const rightY = phaseA ? 50 : 46
    const drawPaddlePaw = (x: number, y: number): void => {
      // Soft retro 08761ee-styled paddling paw (6x4px) staying cleanly above hind paws (y=54..55)
      px(x, y, 6, 1, '#ECDBC4')
      px(x, y + 1, 6, 2, '#FFF7EA')
      px(x + 1, y + 1, 4, 2, '#BA8250')
      px(x, y + 3, 6, 1, '#3D261C')
    }
    drawPaddlePaw(20, leftY)
    drawPaddlePaw(38, rightY)
    // Subtle motion tick arcs beside alternating paddling paws
    px(18, phaseA ? leftY : leftY + 2, 2, 1, '#FFE3A8')
    px(44, phaseA ? rightY + 2 : rightY, 2, 1, '#FFE3A8')
  }

  // OPT-DOG-P4: Local paw & ear-tip micro-twitch during dog_dream_run (replaces static sleep paws cleanly)
  if (tokens.has('dream-paw-a') || tokens.has('dream-paw-b')) {
    const phaseA = tokens.has('dream-paw-a')
    // Mask static dog:sleep front paw pads (x=26..27 and x=36..37, y=54..57) so paws twitch cleanly with 0 ghost pads
    px(24, 54, 4, 4, '#FFF7EA')
    px(36, 54, 4, 4, '#FFF7EA')
    // Keep lowered paw outline at y=58 (leaving 1px #ECDBC4 shadow separation above y=60..61 bottom outline)
    const leftPawY = phaseA ? 53 : 55
    const rightPawY = phaseA ? 55 : 53
    px(24, leftPawY, 4, 2, '#FFF7EA')
    px(26, leftPawY + 1, 2, 2, '#BA8250')
    px(24, leftPawY + 3, 4, 1, '#3D261C')
    px(36, rightPawY, 4, 2, '#FFF7EA')
    px(36, rightPawY + 1, 2, 2, '#BA8250')
    px(36, rightPawY + 3, 4, 1, '#3D261C')
    // Subtle dream running motion spark beside active raised paw
    px(phaseA ? 22 : 40, 53, 2, 1, '#FFE3A8')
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
    // Retro 2x2 alert pinned-back Shiba ears seamlessly bridged into rounded head outline (x=8..55)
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

  if (pose === 'shiba-ears-droop' || pose === 'shiba-ears-droop-twitch') {
    const rightTwitch = pose === 'shiba-ears-droop-twitch' ? -1 : 0
    // Retro 2x2 wide floppy drooped Shiba ears (left x=6..15, right x=48..57; subtle dream twitch on right ear)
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

    px(48 + xShift, headTop + 2 + rightTwitch, 6, 2, outline)
    px(48 + xShift, headTop + 4 + rightTwitch, 2, 2, shade)
    px(50 + xShift, headTop + 4 + rightTwitch, 4, 2, fur)
    px(54 + xShift, headTop + 4 + rightTwitch, 2, 2, outline)
    px(50 + xShift, headTop + 6 + rightTwitch, 4, 2, innerPink)
    px(54 + xShift, headTop + 6 + rightTwitch, 2, 2, fur)
    px(56 + xShift, headTop + 6 + rightTwitch, 2, 2, outline)
    px(50 + xShift, headTop + 8 + rightTwitch, 2, 2, shade)
    px(52 + xShift, headTop + 8 + rightTwitch, 4, 2, fur)
    px(56 + xShift, headTop + 8 + rightTwitch, 2, 2, outline)
    px(52 + xShift, headTop + 10 + rightTwitch, 4, 2, outline)
    return
  }

  // Retro 2x2 plump rounded-triangle Shiba Inu ears (up / perk / twitch / tilt)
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
              : tokens.has('core-glow')
                ? 'core-glow'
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
          : '#163973'
  const gold = '#FFE066'
  const shade = '#E39A28'
  const gem = bodyFrame === 'angry' ? '#4CE0FF' : '#FF4A78'
  const gemGlint = '#FFD0DC'

  // Compact 14px x 8px retro 2x2 crown on narrow teardrop action_1 (x=25..38 / 26..39 / 27..40) -> zero floating overhang
  if (bodyFrame === 'action_1') {
    const cx = pose === 'crown-slip' ? 27 : pose === 'crown-tilt' ? 26 : 25
    const cy =
      pose === 'crown-pop'
        ? Math.max(4, baseCrownY)
        : pose === 'crown-bob'
          ? Math.max(4, baseCrownY + 1)
          : pose === 'crown-low'
            ? baseCrownY + 3
            : baseCrownY + 2
    // Match standard crown: crown-slip slides cleanly right with intact 2x2 prongs; only crown-tilt tilts 1px
    const tilt = pose === 'crown-tilt' ? 1 : 0

    // Row 0: 3 chunky 2x2 prong tips (all preserve full 2px vertical outline thickness)
    px(cx + 2, cy - tilt, 2, 2, outline)
    px(cx + 6, cy, 2, 2, outline)
    px(cx + 10, cy + tilt, 2, 2, outline)
    // Row 1: prong shine & outline valleys (never overwrite tilted right prong outline)
    px(cx, cy + 2, 2, 2, outline)
    px(cx + 2, cy + 2 - tilt, 2, 2 + tilt, '#FFFFFF')
    px(cx + 4, cy + 2, 2, 2, outline)
    px(cx + 6, cy + 2, 2, 2, '#FFFFFF')
    px(cx + 8, cy + 2, 2, 2, outline)
    px(cx + 10, cy + 2 + tilt, 2, 2 - tilt, gold)
    px(cx + 12, cy + 2, 2, 2, outline)
    // Row 2: mid bright gold band
    px(cx, cy + 4, 2, 2, outline)
    px(cx + 2, cy + 4, 8, 2, gold)
    px(cx + 10, cy + 4, 2, 2, shade)
    px(cx + 12, cy + 4, 2, 2, outline)
    // Row 3: gem band & shaded base trim resting flush on teardrop dome
    px(cx, cy + 6, 2, 2, outline)
    px(cx + 2, cy + 6, 2, 2, shade)
    px(cx + 4, cy + 6, 2, 2, gold)
    px(cx + 6, cy + 6, 2, 2, gem)
    px(cx + 8, cy + 6, 2, 2, gold)
    px(cx + 10, cy + 6, 2, 2, shade)
    px(cx + 12, cy + 6, 2, 2, outline)
    return
  }

  // Standard retro 2x2 royal miniature crown (20px wide: x=cx..cx+19, height 10px: y=cy..cy+9)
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
    cx = 26
    cy = baseCrownY + 2
  } else if (pose === 'crown-low') {
    cy = baseCrownY + 2
  }

  // Row 0 (top 3 prongs, tilted cleanly when pose === 'crown-tilt' with intact 2px outlines)
  px(cx + 2, cy - tilt, 2, 2, outline)
  px(cx + 8, cy, 4, 2, outline)
  px(cx + 16, cy + tilt, 2, 2, outline)

  // Row 1 (prong shine + outline valleys)
  px(cx, cy + 2, 2, 2, outline)
  px(cx + 2, cy + 2 - tilt, 2, 2 + tilt, '#FFFFFF')
  px(cx + 4, cy + 2, 4, 2, outline)
  px(cx + 8, cy + 2, 2, 2, '#FFFFFF')
  px(cx + 10, cy + 2, 2, 2, gold)
  px(cx + 12, cy + 2, 4, 2, outline)
  px(cx + 16, cy + 2 + tilt, 2, 2 - tilt, gold)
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
  pupilOffsetY: number,
  bodyFrame: PixelPetBodyFrameKey
): void {
  const gx = Math.max(-1, Math.min(1, Math.round(pupilOffsetX)))
  const gy = Math.max(-1, Math.min(1, Math.round(pupilOffsetY)))
  const coreX = anchors.coreX - 1 + gx
  const sinkOffset = pose === 'core-sink' ? 2 : 0
  // Keep sleep core strictly below the #163973 top dome outline (y=40..41) even under upward gaze or core-spark
  const minCoreY = bodyFrame === 'sleep' ? (pose === 'core-spark' ? 43 : 42) : 0
  const coreY = Math.max(minCoreY, anchors.coreY + Math.min(0, gy) + sinkOffset)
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
    // Horizontally mirrored budding mini-droplet gel pearls strictly inside outer gel membrane (clear of eyes & outline!)
    px(anchors.lx - budOut, anchors.ey - 2, 3, 2, mid)
    px(anchors.lx - budOut, anchors.ey - 2, 1, 1, '#FFFFFF')
    px(anchors.rx + 1 + budOut, anchors.ey - 2, 3, 2, mid)
    px(anchors.rx + 1 + budOut, anchors.ey - 2, 1, 1, '#FFFFFF')
    return
  }

  if (pose === 'core-spark') {
    // Pure crystal water-bubble refraction cross centered safely above eyes (zero yellow pigment)
    const sparkHalo = isAngry ? 'rgba(255, 226, 234, 0.78)' : 'rgba(216, 248, 255, 0.78)'
    px(coreX - 1, coreY, 4, 2, sparkHalo)
    px(coreX, coreY - 1, 2, 4, sparkHalo)
    px(coreX, coreY, 2, 2, '#FFFFFF')
    return
  }

  if (pose === 'core-glow') {
    // Pure luminous ice-blue crystal water core for window side-cling (zero yellow, clear of eyes)
    const glowOuter = isAngry ? 'rgba(255, 218, 228, 0.62)' : 'rgba(182, 242, 255, 0.65)'
    const glowInner = isAngry ? 'rgba(255, 238, 242, 0.84)' : 'rgba(224, 250, 255, 0.86)'
    px(coreX - 1, coreY, 4, 2, glowOuter)
    px(coreX, coreY, 2, 2, glowInner)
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
