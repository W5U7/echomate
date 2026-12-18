import type {
  PixelPetBodyFrameKey,
  PixelVfxCellKey
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

export const PIXEL_PET_LIP_SYNC_WINDOW_MS = 420
export const PIXEL_PET_BLINK_CYCLE_MS = 3400
export const PIXEL_PET_BLINK_DURATION_MS = 120

export type PixelEyeStyle =
  | 'normal'
  | 'blink'
  | 'happy'
  | 'sad'
  | 'angry'
  | 'disappointed'
  | 'glance-up'
  | 'glance-happy'
  | 'glance-down'
  | 'glance-glare'
  | 'glance-flat'
  | 'error-x'
  | 'error-wide'
  | 'error-dizzy'
  | 'error-at'
  | 'error-wave'
  | 'error-half-wave'

export type PixelBrowStyle = 'none' | 'angry' | 'sad' | 'disappointed'

export type PixelMouthStyle =
  | 'cat-w'
  | 'dog-smile'
  | 'dog-pant'
  | 'dog-muzzle-o'
  | 'slime-o-jelly'
  | 'slime-wavy'
  | 'slime-grin'
  | 'smile-d'
  | 'small-o'
  | 'flat'
  | 'tongue'
  | 'fang'
  | 'talk-closed'
  | 'talk-half'
  | 'talk-open'
  | 'talk-angry-open'

export interface PixelPetAnimationInput {
  style: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  elapsedMs: number
  lipSyncRemainingMs: number
  microAction?: string | null
}

export interface PixelPetFramePlan {
  style: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  bodyFrame: PixelPetBodyFrameKey
  bodyOffsetX: number
  bodyOffsetY: number
  shadowScaleX: number
  eyeStyle: PixelEyeStyle
  browStyle: PixelBrowStyle
  mouthStyle: PixelMouthStyle
  showCheeks: boolean
  dangerTint: boolean
  primaryVfx: PixelVfxCellKey | null
  secondaryVfx: PixelVfxCellKey | null
  vfxBobY: number
  /** Deterministic visual fingerprint used by tests to verify all 60 states */
  visualSignature: string
}

export type PixelPetVisualSignatureFields = Pick<
  PixelPetFramePlan,
  | 'style'
  | 'bodyFrame'
  | 'eyeStyle'
  | 'browStyle'
  | 'mouthStyle'
  | 'primaryVfx'
  | 'secondaryVfx'
  | 'showCheeks'
  | 'dangerTint'
>

export function computeVisualSignature(plan: PixelPetVisualSignatureFields): string {
  return `${plan.style}|${plan.bodyFrame}|${plan.eyeStyle}|${plan.browStyle}|${plan.mouthStyle}|${plan.primaryVfx ?? 'none'}|${plan.secondaryVfx ?? 'none'}|${plan.showCheeks ? 'cheeks' : 'plain'}|${plan.dangerTint ? 'danger' : 'normal'}`
}

const THOUGHT_CELLS: readonly PixelVfxCellKey[] = ['thought_1', 'thought_2', 'thought_3']

export function advanceLipSyncWindow(
  previousSequence: number,
  nextSequence: number,
  currentRemainingMs: number,
  dtMs: number,
  activity: PetActivity
): { sequence: number; remainingMs: number } {
  const clampedDt = Math.max(0, dtMs)
  if (nextSequence !== previousSequence) {
    return {
      sequence: nextSequence,
      remainingMs: activity === 'talking' ? PIXEL_PET_LIP_SYNC_WINDOW_MS : 0
    }
  }
  if (activity !== 'talking') {
    return { sequence: nextSequence, remainingMs: 0 }
  }
  return {
    sequence: nextSequence,
    remainingMs: Math.max(0, currentRemainingMs - clampedDt)
  }
}

export function resolvePixelPetFramePlan(input: PixelPetAnimationInput): PixelPetFramePlan {
  const { style, emotion, activity, elapsedMs, lipSyncRemainingMs, microAction } = input
  const safeElapsed = Math.max(0, elapsedMs)

  const bodyFrame = resolveBodyFrame(style, emotion, activity, safeElapsed)
  const browStyle = resolveBrowStyle(emotion)
  const showCheeks = emotion === 'happy' || (emotion === 'calm' && activity !== 'error')

  // Precedence: error > talking > thinking > idle
  if (activity === 'error') {
    const glitchPhase = Math.floor(safeElapsed / 100) % 6
    const isJitterBurst = glitchPhase === 0 || glitchPhase === 1
    const bodyOffsetX = glitchPhase === 0 ? -2 : glitchPhase === 1 ? 2 : 0
    const bodyOffsetY = emotion === 'disappointed' ? 1 : 0
    const eyeStyle = resolveErrorEyeStyle(style, emotion)
    const mouthStyle = resolveErrorMouthStyle(style, emotion)
    const secondaryVfx = resolveErrorSecondaryVfx(emotion)

    return buildPlan({
      style,
      emotion,
      activity,
      bodyFrame,
      bodyOffsetX,
      bodyOffsetY,
      shadowScaleX: emotion === 'sad' || emotion === 'disappointed' ? 1.08 : 1.0,
      eyeStyle,
      browStyle,
      mouthStyle,
      showCheeks: emotion === 'happy',
      dangerTint: isJitterBurst,
      primaryVfx: 'error_bang',
      secondaryVfx,
      vfxBobY: glitchPhase % 2 === 0 ? -1 : 0
    })
  }

  if (activity === 'talking') {
    const talkTick = Math.floor(safeElapsed / 110)
    // When lipSyncRemainingMs > 0 (active SSE chunk) or in continuous preview talking, animate mouth.
    const lipActive = lipSyncRemainingMs > 0
    const mouthCycle = lipActive ? talkTick % 4 : talkTick % 6 === 0 ? 1 : 0
    const mouthStyle = resolveTalkingMouthStyle(emotion, mouthCycle)
    const bodyOffsetY =
      emotion === 'happy'
        ? talkTick % 2 === 0
          ? -2
          : 0
        : emotion === 'disappointed'
          ? 1
          : talkTick % 2 === 0
            ? -1
            : 0
    const eyeStyle = resolveBaseEyeStyle(emotion, false)
    const primaryVfx = resolveEmotionAmbientVfx(emotion)

    return buildPlan({
      style,
      emotion,
      activity,
      bodyFrame,
      bodyOffsetX: 0,
      bodyOffsetY,
      shadowScaleX: bodyOffsetY < 0 ? 0.9 : 1.04,
      eyeStyle,
      browStyle,
      mouthStyle,
      showCheeks,
      dangerTint: false,
      primaryVfx,
      secondaryVfx: null,
      vfxBobY: talkTick % 2 === 0 ? -1 : 0
    })
  }

  if (activity === 'thinking') {
    const thinkStep = Math.floor(safeElapsed / 400)
    const bodyOffsetX = thinkStep % 2 === 0 ? 1 : -1
    const bodyOffsetY = style === 'slime' && thinkStep % 2 === 0 ? -1 : 0
    const thoughtCell = THOUGHT_CELLS[thinkStep % THOUGHT_CELLS.length]
    const eyeStyle = resolveThinkingEyeStyle(emotion)
    const mouthStyle = resolveThinkingMouthStyle(style, emotion)
    const secondaryVfx =
      emotion === 'angry'
        ? 'angry_vein'
        : emotion === 'happy'
          ? 'happy_sparkle'
          : emotion === 'sad'
            ? 'sad_tear'
            : emotion === 'disappointed'
              ? 'disappointed_sweat'
              : null

    return buildPlan({
      style,
      emotion,
      activity,
      bodyFrame,
      bodyOffsetX,
      bodyOffsetY,
      shadowScaleX: 0.96,
      eyeStyle,
      browStyle,
      mouthStyle,
      showCheeks: emotion === 'happy',
      dangerTint: false,
      primaryVfx: thoughtCell,
      secondaryVfx,
      vfxBobY: thinkStep % 2 === 0 ? -1 : 0
    })
  }

  // Idle activity (with lightweight pet_reaction micro-action overlays)
  const idleTick = Math.floor(safeElapsed / 300)
  const blinkPhase = safeElapsed % PIXEL_PET_BLINK_CYCLE_MS
  const isBlinking =
    emotion !== 'happy' && blinkPhase >= PIXEL_PET_BLINK_CYCLE_MS - PIXEL_PET_BLINK_DURATION_MS
  let eyeStyle = resolveBaseEyeStyle(emotion, isBlinking)
  const mouthStyle = resolveIdleMouthStyle(style, emotion)
  let bodyOffsetX = 0
  let bodyOffsetY =
    emotion === 'happy'
      ? idleTick % 2 === 0
        ? -2
        : 0
      : emotion === 'disappointed'
        ? 1
        : idleTick % 4 === 1
          ? -1
          : 0
  let primaryVfx = resolveEmotionAmbientVfx(emotion)

  if (microAction && microAction !== 'none') {
    if (microAction === 'cheer') {
      bodyOffsetY = idleTick % 2 === 0 ? -3 : 0
      primaryVfx = 'happy_sparkle'
    } else if (microAction === 'nod') {
      bodyOffsetY = idleTick % 2 === 0 ? 1 : -1
      primaryVfx = primaryVfx ?? 'happy_sparkle'
    } else if (microAction === 'peek') {
      bodyOffsetX = idleTick % 2 === 0 ? 1 : -1
      eyeStyle = resolveThinkingEyeStyle(emotion)
    } else if (microAction === 'sigh') {
      bodyOffsetY = 1
      primaryVfx = primaryVfx ?? 'disappointed_sweat'
    }
  }

  const shadowScaleX =
    bodyOffsetY < -1
      ? 0.88
      : emotion === 'sad' || emotion === 'disappointed'
        ? 1.08
        : idleTick % 2 === 1
          ? 1.03
          : 1.0

  return buildPlan({
    style,
    emotion,
    activity,
    bodyFrame,
    bodyOffsetX,
    bodyOffsetY,
    shadowScaleX,
    eyeStyle,
    browStyle,
    mouthStyle,
    showCheeks,
    dangerTint: false,
    primaryVfx,
    secondaryVfx: null,
    vfxBobY: idleTick % 2 === 0 ? -1 : 0
  })
}

function resolveBodyFrame(
  style: PixelPetStyle,
  emotion: PetEmotion,
  activity: PetActivity,
  elapsedMs: number
): PixelPetBodyFrameKey {
  if (emotion === 'sad') return 'sad'
  if (emotion === 'angry') return 'angry'
  if (emotion === 'disappointed') return 'disappointed'

  if (activity === 'thinking' && emotion === 'calm') {
    return 'thinking'
  }

  if (emotion === 'happy') {
    const cadenceMs = activity === 'talking' ? 180 : style === 'dog' ? 220 : 280
    return Math.floor(elapsedMs / cadenceMs) % 2 === 0 ? 'happy_0' : 'happy_1'
  }

  const idleCadenceMs = activity === 'talking' ? 200 : style === 'slime' ? 320 : 480
  return Math.floor(elapsedMs / idleCadenceMs) % 2 === 0 ? 'normal_0' : 'normal_1'
}

function resolveBrowStyle(emotion: PetEmotion): PixelBrowStyle {
  if (emotion === 'angry') return 'angry'
  if (emotion === 'sad') return 'sad'
  if (emotion === 'disappointed') return 'disappointed'
  return 'none'
}

function resolveBaseEyeStyle(emotion: PetEmotion, isBlinking: boolean): PixelEyeStyle {
  if (isBlinking) return 'blink'
  if (emotion === 'happy') return 'happy'
  if (emotion === 'sad') return 'sad'
  if (emotion === 'angry') return 'angry'
  if (emotion === 'disappointed') return 'disappointed'
  return 'normal'
}

function resolveThinkingEyeStyle(emotion: PetEmotion): PixelEyeStyle {
  if (emotion === 'happy') return 'glance-happy'
  if (emotion === 'sad') return 'glance-down'
  if (emotion === 'angry') return 'glance-glare'
  if (emotion === 'disappointed') return 'glance-flat'
  return 'glance-up'
}

function resolveErrorEyeStyle(style: PixelPetStyle, emotion: PetEmotion): PixelEyeStyle {
  if (emotion === 'sad') return 'error-dizzy'
  if (emotion === 'angry') return 'error-x'
  if (emotion === 'disappointed') {
    return style === 'cat' ? 'error-half-wave' : 'error-wave'
  }
  if (emotion === 'happy') {
    return style === 'dog' ? 'error-at' : 'error-wide'
  }
  if (style === 'dog') return 'error-wide'
  if (style === 'slime') return 'error-wave'
  return 'error-x'
}

function resolveErrorSecondaryVfx(emotion: PetEmotion): PixelVfxCellKey | null {
  if (emotion === 'angry') return 'angry_vein'
  if (emotion === 'sad') return 'sad_tear'
  if (emotion === 'disappointed') return 'disappointed_sweat'
  return null
}

function resolveEmotionAmbientVfx(emotion: PetEmotion): PixelVfxCellKey | null {
  if (emotion === 'happy') return 'happy_sparkle'
  if (emotion === 'angry') return 'angry_vein'
  if (emotion === 'sad') return 'sad_tear'
  if (emotion === 'disappointed') return 'disappointed_sweat'
  return null
}

function resolveErrorMouthStyle(style: PixelPetStyle, emotion: PetEmotion): PixelMouthStyle {
  if (style === 'dog') {
    if (emotion === 'angry') return 'fang'
    if (emotion === 'happy') return 'dog-pant'
    if (emotion === 'disappointed') return 'flat'
    return 'dog-muzzle-o'
  }
  if (style === 'slime') {
    return emotion === 'happy' ? 'slime-o-jelly' : 'slime-wavy'
  }
  if (emotion === 'angry') return 'fang'
  if (emotion === 'sad' || emotion === 'happy') return 'small-o'
  return 'flat'
}

function resolveThinkingMouthStyle(style: PixelPetStyle, emotion: PetEmotion): PixelMouthStyle {
  if (style === 'dog') {
    if (emotion === 'happy') return 'dog-pant'
    if (emotion === 'calm') return 'dog-muzzle-o'
    return 'flat'
  }
  if (style === 'slime') {
    if (emotion === 'happy') return 'slime-grin'
    if (emotion === 'sad') return 'slime-wavy'
    if (emotion === 'calm') return 'slime-o-jelly'
    return 'flat'
  }
  if (emotion === 'disappointed' || emotion === 'angry' || emotion === 'sad') return 'flat'
  return 'small-o'
}

function resolveIdleMouthStyle(style: PixelPetStyle, emotion: PetEmotion): PixelMouthStyle {
  if (style === 'dog') {
    if (emotion === 'happy') return 'dog-pant'
    if (emotion === 'angry') return 'fang'
    if (emotion === 'sad') return 'dog-muzzle-o'
    if (emotion === 'disappointed') return 'flat'
    return 'dog-smile'
  }
  if (style === 'slime') {
    if (emotion === 'happy') return 'slime-grin'
    if (emotion === 'angry' || emotion === 'sad' || emotion === 'disappointed') {
      return 'slime-wavy'
    }
    return 'slime-o-jelly'
  }
  if (emotion === 'happy') return 'smile-d'
  if (emotion === 'angry') return 'fang'
  if (emotion === 'sad') return 'small-o'
  if (emotion === 'disappointed') return 'flat'
  return 'cat-w'
}

function resolveTalkingMouthStyle(emotion: PetEmotion, step: number): PixelMouthStyle {
  if (step === 0) return 'talk-closed'
  if (step === 1 || step === 3) return 'talk-half'
  return emotion === 'angry' ? 'talk-angry-open' : 'talk-open'
}

function buildPlan(plan: Omit<PixelPetFramePlan, 'visualSignature'>): PixelPetFramePlan {
  return {
    ...plan,
    visualSignature: computeVisualSignature(plan)
  }
}
