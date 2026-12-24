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

export type CatEarPose =
  | 'ears-upright'
  | 'ears-twitch'
  | 'ears-perked'
  | 'ears-airplane'
  | 'ears-droop'

export type CatWhiskerPose =
  | 'whiskers-level'
  | 'whiskers-up'
  | 'whiskers-bounce'
  | 'whiskers-droop'
  | 'whiskers-bristle'

export type CatPupilPose = 'pupil-slit' | 'pupil-dilated' | 'pupil-sharp'

export type DogEarPose =
  | 'shiba-ears-up'
  | 'shiba-ears-twitch'
  | 'shiba-ears-tilt'
  | 'shiba-ears-perk'
  | 'shiba-ears-droop'
  | 'shiba-ears-pin'

export type DogBeanBrowPose =
  | 'beans-neutral'
  | 'beans-lift'
  | 'beans-high'
  | 'beans-tilt'
  | 'beans-sad'
  | 'beans-angry'
  | 'beans-low'

export type DogNosePose = 'nose-gloss' | 'nose-sniff' | 'nose-wag'

export type SlimeCrownPose =
  | 'crown-seated'
  | 'crown-bob'
  | 'crown-tilt'
  | 'crown-pop'
  | 'crown-slip'
  | 'crown-low'

export type SlimeCorePose =
  | 'core-float'
  | 'core-spark'
  | 'core-droplets'
  | 'core-sink'
  | 'core-pulse'
  | 'core-jitter'

export interface PixelPetAnimationInput {
  style: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  elapsedMs: number
  lipSyncRemainingMs: number
  microAction?: string | null
  /** Keep lip-sync continuously cycling during talking (e.g. workbench preview mode) */
  continuousLipSync?: boolean
}

export interface PixelPetFramePlan {
  style: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  bodyFrame: PixelPetBodyFrameKey
  bodyOffsetX: number
  bodyOffsetY: number
  /** Optional species-driven squash/stretch multiplier composed with idle overlay scale */
  bodyScaleX?: number
  bodyScaleY?: number
  shadowScaleX: number
  eyeStyle: PixelEyeStyle
  browStyle: PixelBrowStyle
  mouthStyle: PixelMouthStyle
  showCheeks: boolean
  dangerTint: boolean
  primaryVfx: PixelVfxCellKey | null
  /** True when primaryVfx was explicitly requested by an active pet_reaction microAction */
  primaryVfxIsReaction?: boolean
  secondaryVfx: PixelVfxCellKey | null
  vfxBobY: number
  /** Species anatomical expression tokens driving dynamic ears, whiskers, bean brows, nose, crown, and core */
  anatomyState: string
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
> & {
  anatomyState?: string
}

export interface SpeciesAnatomyContext {
  style: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  bodyFrame: PixelPetBodyFrameKey
  eyeStyle: PixelEyeStyle
  mouthStyle: PixelMouthStyle
  overlayState?: string
}

export function resolveSpeciesAnatomyState(ctx: SpeciesAnatomyContext): string {
  const { style, emotion, activity, bodyFrame, eyeStyle, mouthStyle, overlayState } = ctx

  if (style === 'cat') {
    const isAngryOrError =
      activity === 'error' ||
      bodyFrame === 'angry' ||
      bodyFrame === 'action_0' ||
      eyeStyle === 'angry' ||
      overlayState === 'poke_hiss' ||
      overlayState === 'drag_scruff_freeze'
    const isDroopy =
      bodyFrame === 'sad' ||
      bodyFrame === 'disappointed' ||
      bodyFrame === 'sleep' ||
      overlayState === 'dozing' ||
      overlayState === 'cat_loaf_nap' ||
      overlayState === 'cat_ignore_turnaway'
    const isHappyExpr =
      !isAngryOrError &&
      (eyeStyle === 'happy' ||
        eyeStyle === 'glance-happy' ||
        bodyFrame === 'happy_0' ||
        bodyFrame === 'happy_1' ||
        overlayState === 'headpat_purr' ||
        overlayState === 'cat_grooming')

    const ear: CatEarPose =
      bodyFrame === 'action_0'
        ? 'ears-airplane'
        : isDroopy
          ? 'ears-droop'
          : isAngryOrError
            ? 'ears-airplane'
            : isHappyExpr || overlayState === 'cat_stalk_butterfly' || bodyFrame === 'action_1'
              ? 'ears-perked'
              : activity === 'thinking' ||
                  bodyFrame === 'normal_1' ||
                  bodyFrame === 'thinking' ||
                  bodyFrame === 'special_0' ||
                  bodyFrame === 'special_1' ||
                  overlayState === 'cat_ear_twitch_alert'
                ? 'ears-twitch'
                : 'ears-upright'

    const whisker: CatWhiskerPose = isAngryOrError
      ? 'whiskers-bristle'
      : bodyFrame === 'sad' ||
          bodyFrame === 'disappointed' ||
          overlayState === 'cat_ignore_turnaway'
        ? 'whiskers-droop'
        : isHappyExpr && (eyeStyle === 'happy' || eyeStyle === 'glance-happy')
          ? 'whiskers-up'
          : activity === 'talking' && (mouthStyle === 'talk-open' || mouthStyle === 'talk-half')
            ? 'whiskers-bounce'
            : 'whiskers-level'

    const pupil: CatPupilPose =
      bodyFrame === 'angry' ||
      eyeStyle === 'angry' ||
      eyeStyle === 'glance-glare' ||
      overlayState === 'poke_hiss' ||
      overlayState === 'drag_scruff_freeze'
        ? 'pupil-sharp'
        : activity === 'error' ||
            eyeStyle === 'error-wide' ||
            isHappyExpr ||
            (activity === 'talking' &&
              (mouthStyle === 'talk-open' || mouthStyle === 'talk-angry-open')) ||
            overlayState === 'poke_annoyed' ||
            overlayState === 'cat_stalk_butterfly' ||
            overlayState === 'startled_wake'
          ? 'pupil-dilated'
          : 'pupil-slit'

    return `${ear}:${whisker}:${pupil}`
  }

  if (style === 'dog') {
    const isAngryOrError = activity === 'error' || bodyFrame === 'angry' || eyeStyle === 'angry'
    const isDroopy =
      bodyFrame === 'sad' ||
      bodyFrame === 'disappointed' ||
      bodyFrame === 'sleep' ||
      overlayState === 'dozing' ||
      overlayState === 'dog_dream_run' ||
      overlayState === 'poke_flustered'
    const isHappyExpr =
      !isAngryOrError &&
      !isDroopy &&
      (eyeStyle === 'happy' ||
        eyeStyle === 'glance-happy' ||
        bodyFrame === 'happy_0' ||
        bodyFrame === 'happy_1' ||
        bodyFrame === 'special_1' ||
        bodyFrame === 'action_0' ||
        overlayState === 'headpat_lean_in' ||
        overlayState === 'poke_play_bow' ||
        overlayState === 'dog_happy_panting' ||
        overlayState === 'dog_attention_beg' ||
        overlayState === 'dog_spin_zoomies' ||
        overlayState === 'drag_paddle')

    const ear: DogEarPose = isDroopy
      ? 'shiba-ears-droop'
      : isAngryOrError
        ? 'shiba-ears-pin'
        : activity === 'thinking' ||
            bodyFrame === 'special_0' ||
            bodyFrame === 'thinking' ||
            overlayState === 'dog_head_tilt_curious'
          ? 'shiba-ears-tilt'
          : isHappyExpr
            ? 'shiba-ears-perk'
            : bodyFrame === 'normal_1'
              ? 'shiba-ears-twitch'
              : 'shiba-ears-up'

    const beanBrow: DogBeanBrowPose =
      bodyFrame === 'angry' || eyeStyle === 'angry' || eyeStyle === 'glance-glare'
        ? 'beans-angry'
        : bodyFrame === 'sad' ||
            eyeStyle === 'sad' ||
            eyeStyle === 'glance-down' ||
            overlayState === 'poke_flustered' ||
            (activity === 'error' && emotion === 'sad')
          ? 'beans-sad'
          : bodyFrame === 'disappointed' ||
              eyeStyle === 'disappointed' ||
              eyeStyle === 'glance-flat' ||
              overlayState === 'dog_dream_run'
            ? 'beans-low'
            : eyeStyle === 'happy' ||
                eyeStyle === 'glance-happy' ||
                activity === 'error' ||
                overlayState === 'headpat_lean_in' ||
                overlayState === 'poke_play_bow' ||
                overlayState === 'startled_wake'
              ? 'beans-high'
              : activity === 'thinking' || overlayState === 'dog_head_tilt_curious'
                ? 'beans-tilt'
                : activity === 'talking' &&
                    (mouthStyle === 'talk-open' || mouthStyle === 'talk-half')
                  ? 'beans-lift'
                  : 'beans-neutral'

    const isWagging =
      activity !== 'error' &&
      overlayState !== 'poke_flustered' &&
      (eyeStyle === 'happy' || eyeStyle === 'glance-happy') &&
      (bodyFrame === 'happy_0' ||
        bodyFrame === 'happy_1' ||
        bodyFrame === 'special_1' ||
        bodyFrame === 'action_0')
    const nose: DogNosePose = isWagging
      ? 'nose-wag'
      : activity === 'thinking' ||
          overlayState === 'dog_head_tilt_curious' ||
          (activity === 'talking' && (mouthStyle === 'talk-open' || mouthStyle === 'talk-half'))
        ? 'nose-sniff'
        : 'nose-gloss'

    return `${ear}:${beanBrow}:${nose}`
  }

  // Slime
  const crown: SlimeCrownPose =
    bodyFrame === 'special_0' ||
    bodyFrame === 'action_1' ||
    overlayState === 'slime_crown_slip_recover' ||
    overlayState === 'drag_teardrop_stretch'
      ? 'crown-slip'
      : activity === 'error'
        ? 'crown-pop'
        : bodyFrame === 'sad' ||
            bodyFrame === 'sleep' ||
            bodyFrame === 'action_0' ||
            overlayState === 'dozing' ||
            overlayState === 'slime_doze_puddle' ||
            overlayState === 'slime_nap_puddle'
          ? 'crown-low'
          : activity === 'thinking' || bodyFrame === 'disappointed'
            ? 'crown-tilt'
            : eyeStyle === 'happy' ||
                eyeStyle === 'glance-happy' ||
                bodyFrame === 'happy_0' ||
                bodyFrame === 'happy_1' ||
                overlayState === 'headpat_ripple' ||
                overlayState === 'slime_belly_star_pop' ||
                overlayState === 'slime_bubble_split_preview'
              ? 'crown-bob'
              : 'crown-seated'

  const core: SlimeCorePose =
    activity === 'error'
      ? 'core-jitter'
      : bodyFrame === 'angry' ||
          bodyFrame === 'action_0' ||
          eyeStyle === 'angry' ||
          overlayState === 'poke_pancake_burst'
        ? 'core-pulse'
        : bodyFrame === 'sad' ||
            bodyFrame === 'disappointed' ||
            bodyFrame === 'sleep' ||
            overlayState === 'dozing' ||
            overlayState === 'slime_doze_puddle' ||
            overlayState === 'slime_nap_puddle'
          ? 'core-sink'
          : activity === 'thinking'
            ? 'core-spark'
            : eyeStyle === 'happy' ||
                eyeStyle === 'glance-happy' ||
                bodyFrame === 'happy_0' ||
                bodyFrame === 'happy_1' ||
                overlayState === 'headpat_ripple' ||
                overlayState === 'slime_belly_star_pop' ||
                overlayState === 'slime_bubble_split_preview'
              ? 'core-droplets'
              : 'core-float'

  return `${crown}:${core}`
}

export function computeVisualSignature(plan: PixelPetVisualSignatureFields): string {
  const base = `${plan.style}|${plan.bodyFrame}|${plan.eyeStyle}|${plan.browStyle}|${plan.mouthStyle}|${plan.primaryVfx ?? 'none'}|${plan.secondaryVfx ?? 'none'}|${plan.showCheeks ? 'cheeks' : 'plain'}|${plan.dangerTint ? 'danger' : 'normal'}`
  return plan.anatomyState ? `${base}|${plan.anatomyState}` : base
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
  const {
    style,
    emotion,
    activity,
    elapsedMs,
    lipSyncRemainingMs,
    microAction,
    continuousLipSync
  } = input
  const safeElapsed = Math.max(0, elapsedMs)

  const bodyFrame = resolveBodyFrame(style, emotion, activity, safeElapsed)
  const browStyle = resolveBrowStyle(emotion)
  const showCheeks = emotion === 'happy' || (emotion === 'calm' && activity !== 'error')

  // Precedence: error > talking > thinking > idle
  if (activity === 'error') {
    const glitchPhase =
      style === 'slime' ? Math.floor(safeElapsed / 80) % 6 : Math.floor(safeElapsed / 100) % 6
    const isJitterBurst = glitchPhase === 0 || glitchPhase === 1
    let bodyOffsetX = 0
    let bodyScaleX = 1
    let bodyScaleY = 1
    if (style === 'cat') {
      // Cat bristles and recoils -2px then freezes in a wary stance
      bodyOffsetX = isJitterBurst ? -2 : -1
      bodyScaleX = 0.96
      bodyScaleY = 1.04
    } else if (style === 'dog') {
      // Dog frantically glances left/right in place (glitchPhase=1 -> +2px)
      const dogJitter = [-2, 2, -1, 1, 0, 0] as const
      bodyOffsetX = dogJitter[glitchPhase]
    } else {
      // Slime jiggles horizontally with jelly ripple squash/stretch
      const slimeJitter = [-2, 2, -1, 1, -1, 0] as const
      bodyOffsetX = slimeJitter[glitchPhase]
      bodyScaleX = glitchPhase % 2 === 0 ? 1.07 : 0.94
      bodyScaleY = glitchPhase % 2 === 0 ? 0.94 : 1.06
    }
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
      bodyScaleX,
      bodyScaleY,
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
    // When lipSyncRemainingMs > 0 (active SSE chunk) or continuous preview talking is active, animate mouth with emotion-differentiated cadence.
    const lipActive = lipSyncRemainingMs > 0 || Boolean(continuousLipSync)
    const mouthStyle = resolveTalkingMouthStyle(emotion, safeElapsed, lipActive)

    let bodyOffsetX = 0
    let bodyOffsetY = 0
    let bodyScaleX = 1
    let bodyScaleY = 1

    if (style === 'cat') {
      // Cat stays composed with subtle chin-nod every 2 syllables
      bodyOffsetY =
        emotion === 'disappointed'
          ? 1
          : emotion === 'happy'
            ? talkTick % 2 === 0
              ? -1
              : 0
            : talkTick % 4 === 2
              ? -1
              : 0
    } else if (style === 'dog') {
      // Dog steps eagerly on each 110ms beat (higher -2px hop when happy, forward bark when angry)
      bodyOffsetY =
        emotion === 'happy'
          ? talkTick % 2 === 0
            ? -2
            : 0
          : emotion === 'disappointed'
            ? 1
            : talkTick % 2 === 0
              ? -1
              : 0
      if (emotion === 'angry' && mouthStyle === 'talk-angry-open') {
        bodyOffsetX = 1
      }
    } else {
      // Slime couples full-body jelly squash/stretch directly to mouth aperture
      bodyOffsetY =
        emotion === 'happy'
          ? talkTick % 2 === 0
            ? -2
            : 0
          : emotion === 'disappointed'
            ? 1
            : talkTick % 2 === 0
              ? -1
              : 0
      if (mouthStyle === 'talk-open' || mouthStyle === 'talk-angry-open') {
        bodyScaleX = 1.04
        bodyScaleY = 0.96
      } else if (mouthStyle === 'talk-half') {
        bodyScaleX = 1.02
        bodyScaleY = 0.98
      } else {
        bodyScaleX = 0.98
        bodyScaleY = 1.02
      }
    }

    const eyeStyle = resolveBaseEyeStyle(emotion, false)
    const primaryVfx = resolveEmotionAmbientVfx(emotion)

    return buildPlan({
      style,
      emotion,
      activity,
      bodyFrame,
      bodyOffsetX,
      bodyOffsetY,
      bodyScaleX,
      bodyScaleY,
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
    let bodyOffsetX = 0
    let bodyOffsetY = 0
    let bodyScaleX = 1
    let bodyScaleY = 1

    if (style === 'cat') {
      // Cat stays poised with minimal thoughtful shift
      bodyOffsetX = thinkStep % 4 === 1 ? 1 : 0
    } else if (style === 'dog') {
      // Dog tilts head curiously in special_0 posture with subtle lean
      bodyOffsetX = thinkStep % 2 === 0 ? 1 : 0
    } else {
      // Slime floats gently up and down with subtle gel breath elasticity
      bodyOffsetY = thinkStep % 2 === 0 ? -1 : 0
      bodyScaleX = thinkStep % 2 === 0 ? 0.97 : 1.03
      bodyScaleY = thinkStep % 2 === 0 ? 1.03 : 0.97
    }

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
      bodyScaleX,
      bodyScaleY,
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
  let primaryVfxIsReaction = false

  if (microAction && microAction !== 'none') {
    if (microAction === 'cheer') {
      bodyOffsetY = idleTick % 2 === 0 ? -3 : 0
      primaryVfx = 'happy_sparkle'
      primaryVfxIsReaction = true
    } else if (microAction === 'nod') {
      bodyOffsetY = idleTick % 2 === 0 ? 1 : -1
      if (primaryVfx === null) {
        primaryVfx = 'happy_sparkle'
        primaryVfxIsReaction = true
      } else if (primaryVfx === 'happy_sparkle') {
        primaryVfxIsReaction = true
      }
    } else if (microAction === 'peek') {
      bodyOffsetX = idleTick % 2 === 0 ? 1 : -1
      eyeStyle = resolveThinkingEyeStyle(emotion)
    } else if (microAction === 'sigh') {
      bodyOffsetY = 1
      if (primaryVfx === null) {
        primaryVfx = 'disappointed_sweat'
        primaryVfxIsReaction = true
      } else if (primaryVfx === 'disappointed_sweat') {
        primaryVfxIsReaction = true
      }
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
    ...(primaryVfxIsReaction ? { primaryVfxIsReaction: true } : {}),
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
    return style === 'dog' ? 'special_0' : 'thinking'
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

const TALKING_MOUTH_CADENCE: Readonly<
  Record<PetEmotion, { stepMs: number; pattern: readonly PixelMouthStyle[] }>
> = {
  calm: {
    stepMs: 120,
    pattern: ['talk-closed', 'talk-half', 'talk-open', 'talk-half']
  },
  happy: {
    stepMs: 110,
    pattern: ['talk-closed', 'talk-half', 'talk-open', 'talk-open']
  },
  angry: {
    stepMs: 100,
    pattern: ['talk-closed', 'talk-angry-open', 'talk-angry-open', 'talk-half']
  },
  sad: {
    stepMs: 160,
    pattern: ['talk-closed', 'talk-half', 'talk-half']
  },
  disappointed: {
    stepMs: 170,
    pattern: ['talk-half', 'talk-closed', 'talk-half']
  }
}

export function resolveTalkingMouthStyle(
  emotion: PetEmotion,
  elapsedMs: number,
  lipActive: boolean
): PixelMouthStyle {
  const safeElapsed = Math.max(0, elapsedMs)
  if (!lipActive) {
    const idleTalkTick = Math.floor(safeElapsed / 110)
    return idleTalkTick % 6 === 0 ? 'talk-half' : 'talk-closed'
  }
  const cadence = TALKING_MOUTH_CADENCE[emotion]
  const stepIndex = Math.floor(safeElapsed / cadence.stepMs) % cadence.pattern.length
  return cadence.pattern[stepIndex]
}

function buildPlan(
  plan: Omit<PixelPetFramePlan, 'visualSignature' | 'anatomyState'> & { anatomyState?: string }
): PixelPetFramePlan {
  const anatomyState =
    plan.anatomyState ??
    resolveSpeciesAnatomyState({
      style: plan.style,
      emotion: plan.emotion,
      activity: plan.activity,
      bodyFrame: plan.bodyFrame,
      eyeStyle: plan.eyeStyle,
      mouthStyle: plan.mouthStyle
    })
  const complete = {
    ...plan,
    anatomyState
  }
  return {
    ...complete,
    visualSignature: computeVisualSignature(complete)
  }
}
