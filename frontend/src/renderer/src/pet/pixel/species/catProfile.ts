import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'

import { resolvePixelPetFramePlan } from '../pixelPetAnimation'
import { drawSpeciesAnatomyLayer } from '../pixelPetExpressionPrimitives'
import { getSpeciesGestureProfile } from '../speciesGestureProfile'
import {
  clamp01,
  createNeutralSpeciesOverlay,
  easeInOut,
  type ActiveMicroAction,
  type CatIdleStateId,
  type IdleUtilityContext,
  type OverlayBuildContext,
  type SpeciesBehaviorOverlay,
  type SpeciesIdleStateId,
  type SpeciesProfile
} from './speciesProfile'

const CAT_STATES: readonly CatIdleStateId[] = [
  'base_aloof',
  'look_side_eye',
  'yawn',
  'mini_stretch',
  'dozing',
  'startled_wake',
  'drag_scruff_freeze',
  'drop_bounce',
  'physics_fall',
  'physics_bounce',
  'physics_land',
  'gravity_preview',
  'headpat_purr',
  'poke_annoyed',
  'poke_hiss',
  'micro_reaction',
  'cat_grooming',
  'cat_stalk_butterfly',
  'cat_loaf_nap',
  'cat_ear_twitch_alert',
  'cat_ignore_turnaway'
]

const CAT_EXCLUSIVE_STATES: readonly CatIdleStateId[] = [
  'cat_grooming',
  'cat_stalk_butterfly',
  'cat_loaf_nap',
  'cat_ear_twitch_alert',
  'cat_ignore_turnaway'
]

const CAT_DURATIONS_MS: Readonly<Partial<Record<SpeciesIdleStateId, number>>> = {
  look_side_eye: 2200,
  yawn: 2600,
  mini_stretch: 1900,
  cat_grooming: 2400,
  cat_stalk_butterfly: 2900,
  cat_ear_twitch_alert: 1400,
  cat_ignore_turnaway: 2200,
  startled_wake: 460,
  headpat_purr: 1350,
  poke_annoyed: 540,
  poke_hiss: 1400,
  drop_bounce: 280,
  physics_bounce: 180,
  physics_land: 280
}

function buildCatBaseOverlay(ctx: OverlayBuildContext): SpeciesBehaviorOverlay {
  const cycleMs = ctx.emotion === 'happy' ? 2100 : 2400
  const t = ctx.breathElapsedMs % cycleMs
  const inhaleEnd = cycleMs * 0.25
  const holdEnd = cycleMs * 0.4
  let breathPhase = 0
  if (t < inhaleEnd) {
    breathPhase = easeInOut(t / inhaleEnd)
  } else if (t < holdEnd) {
    breathPhase = 1
  } else {
    breathPhase = 1 - easeInOut((t - holdEnd) / (cycleMs - holdEnd))
  }

  const scaleAmp = 0.018
  const applyBreathScale = ctx.emotion === 'calm' || ctx.emotion === 'happy'
  const scaleY = applyBreathScale ? 1 + breathPhase * scaleAmp : 1
  const scaleX = applyBreathScale ? 1 - breathPhase * (scaleAmp * 0.55) : 1
  const bodyFrameOverride =
    ctx.emotion === 'calm' ? (breathPhase > 0.62 ? 'normal_1' : 'normal_0') : null

  const perchedOnTop = ctx.perchSurface === 'window-top'
  return {
    ...createNeutralSpeciesOverlay('base_aloof'),
    bodyFrameOverride,
    eyeStyleOverride: ctx.isBlinking ? 'blink' : null,
    // Aloof feline gaze: eyes track subtly, body stays poised (extraOffsetX = 0); glances down when perched on a window top bar
    pupilOffsetX: ctx.hasCursorLook && !ctx.isBlinking ? ctx.cursorLookX : 0,
    pupilOffsetY:
      ctx.hasCursorLook && !ctx.isBlinking
        ? ctx.cursorLookY
        : perchedOnTop && !ctx.isBlinking
          ? 1
          : 0,
    scaleX,
    scaleY
  }
}

function buildCatOverlay(
  state: SpeciesIdleStateId,
  elapsedMs: number,
  ctx: OverlayBuildContext
): SpeciesBehaviorOverlay {
  const neutral = createNeutralSpeciesOverlay(state)

  if (state === 'base_aloof') {
    return buildCatBaseOverlay(ctx)
  }

  if (state === 'look_side_eye') {
    const first = ctx.lookAroundFirstDir
    const second = (first * -1) as -1 | 1
    let pupilOffsetX = 0
    if (elapsedMs >= 200 && elapsedMs < 950) pupilOffsetX = first
    else if (elapsedMs >= 1200 && elapsedMs < 1950) pupilOffsetX = second
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: ctx.isBlinking ? 'blink' : 'normal',
      pupilOffsetX,
      anatomyStateOverride:
        pupilOffsetX !== 0
          ? 'ears-twitch:whiskers-level:pupil-slit'
          : 'ears-upright:whiskers-level:pupil-slit'
    }
  }

  if (state === 'cat_ear_twitch_alert') {
    const twitchBeat = Math.floor(elapsedMs / 240) % 2 === 0
    return {
      ...neutral,
      bodyFrameOverride: twitchBeat ? 'normal_1' : 'normal_0',
      eyeStyleOverride: ctx.emotion === 'angry' ? 'angry' : 'normal',
      pupilOffsetX: elapsedMs < 700 ? 1 : -1,
      scaleX: 0.99,
      scaleY: 1.02,
      anatomyStateOverride: twitchBeat
        ? 'ears-twitch:whiskers-level:pupil-dilated'
        : 'ears-perked:whiskers-level:pupil-slit'
    }
  }

  if (state === 'cat_ignore_turnaway') {
    // OPT-CAT-P2: 3-stage aloof sulk -> over-the-shoulder side-glance peek -> reluctant front turnback
    if (elapsedMs < 1150) {
      // Pure back-turned sulk: zero dead front-face overrides!
      return {
        ...neutral,
        bodyFrameOverride: 'action_0',
        eyeStyleOverride: null,
        browStyleOverride: null,
        mouthStyleOverride: null,
        pupilOffsetX: 0,
        extraOffsetX: 0,
        scaleX: 1.01,
        scaleY: 0.99,
        suppressAmbientVfx: true,
        anatomyStateOverride: 'ears-airplane:whiskers-droop:pupil-sharp'
      }
    }
    if (elapsedMs < 1600) {
      // Half-turned over-the-shoulder side-glance peek transition
      return {
        ...neutral,
        bodyFrameOverride: 'action_0',
        eyeStyleOverride: null,
        browStyleOverride: null,
        mouthStyleOverride: null,
        pupilOffsetX: -1,
        extraOffsetX: 0,
        scaleX: 1.0,
        scaleY: 1.0,
        suppressAmbientVfx: true,
        anatomyStateOverride: 'ears-twitch:whiskers-droop:pupil-sharp:side-glance'
      }
    }
    return {
      ...neutral,
      bodyFrameOverride: 'disappointed',
      eyeStyleOverride: 'glance-flat',
      browStyleOverride: ctx.affinity.annoyance > 0.35 ? 'angry' : 'disappointed',
      mouthStyleOverride: 'flat',
      pupilOffsetX: -1,
      extraOffsetX: -1,
      scaleX: 1.01,
      scaleY: 0.99,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'ears-droop:whiskers-droop:pupil-sharp'
    }
  }

  if (state === 'yawn') {
    // Graceful feline yawn (2600ms): neck stretch -> wide yawn -> sparkle (NO tear!) -> quick lip lick
    if (elapsedMs >= 1150) {
      ctx.spawnOnce('yawn_fx', { kind: 'sparkle', x: 46, y: 15 })
    }
    if (elapsedMs < 420) {
      return {
        ...neutral,
        bodyFrameOverride: 'normal_0',
        eyeStyleOverride: ctx.emotion === 'angry' ? 'angry' : 'disappointed',
        mouthStyleOverride: 'small-o',
        scaleX: 0.98,
        scaleY: 1.03,
        overrideBaseOffset: true
      }
    }
    if (elapsedMs < 1650) {
      const peak = Math.sin(((elapsedMs - 420) / 1230) * Math.PI)
      return {
        ...neutral,
        bodyFrameOverride: 'normal_1',
        eyeStyleOverride: ctx.emotion === 'angry' ? 'disappointed' : 'happy',
        mouthStyleOverride: 'talk-open',
        scaleX: 1 - peak * 0.05,
        scaleY: 1 + peak * 0.07,
        overrideBaseOffset: true,
        anatomyStateOverride: 'ears-droop:whiskers-level:pupil-slit'
      }
    }
    if (elapsedMs < 2150) {
      return {
        ...neutral,
        bodyFrameOverride: 'normal_0',
        eyeStyleOverride: 'blink',
        mouthStyleOverride: 'small-o',
        scaleX: 1.02,
        scaleY: 0.98,
        overrideBaseOffset: true
      }
    }
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: ctx.emotion === 'angry' ? 'angry' : 'normal',
      mouthStyleOverride: ctx.emotion === 'angry' ? 'flat' : 'cat-w',
      overrideBaseOffset: true
    }
  }

  if (state === 'mini_stretch') {
    // Classic feline front-bow stretch -> arched back -> content eyes-closed recovery
    const isAngry = ctx.emotion === 'angry'
    const isSad = ctx.emotion === 'sad'
    if (elapsedMs < 620) {
      const p = easeInOut(elapsedMs / 620)
      return {
        ...neutral,
        bodyFrameOverride: isAngry ? 'angry' : 'action_1',
        eyeStyleOverride: isAngry ? 'angry' : 'blink',
        browStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : null,
        mouthStyleOverride: isAngry ? 'flat' : 'cat-w',
        scaleX: 1 + p * (isAngry ? 0.09 : 0.14),
        scaleY: 1 - p * (isAngry ? 0.09 : 0.14),
        overrideBaseOffset: true
      }
    }
    if (elapsedMs < 1420) {
      const p = Math.sin(((elapsedMs - 620) / 800) * Math.PI)
      return {
        ...neutral,
        bodyFrameOverride: isAngry ? 'normal_1' : 'happy_0',
        eyeStyleOverride: isAngry ? 'disappointed' : isSad ? 'sad' : 'happy',
        browStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : null,
        mouthStyleOverride: isAngry ? 'flat' : isSad ? 'small-o' : 'cat-w',
        scaleX: 1 - p * (isAngry ? 0.05 : 0.1),
        scaleY: 1 + p * (isAngry ? 0.06 : 0.12),
        overrideBaseOffset: true,
        anatomyStateOverride: isAngry
          ? 'ears-airplane:whiskers-bristle:pupil-sharp'
          : 'ears-perked:whiskers-up:pupil-slit'
      }
    }
    const settle = 1 - Math.min(1, (elapsedMs - 1420) / 480)
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: isAngry ? 'angry' : 'blink',
      mouthStyleOverride: isAngry ? 'flat' : 'cat-w',
      scaleX: 1 + settle * 0.03,
      scaleY: 1 - settle * 0.03,
      overrideBaseOffset: true
    }
  }

  if (state === 'cat_grooming') {
    const rubCycle = Math.floor(elapsedMs / 320) % 2 === 0
    if (elapsedMs >= 900) {
      ctx.spawnOnce('groom_fx', { kind: 'paw_note', x: 48, y: 15 })
    }
    const isAngry = ctx.emotion === 'angry'
    return {
      ...neutral,
      bodyFrameOverride: rubCycle ? 'special_0' : 'normal_0',
      eyeStyleOverride: isAngry ? 'disappointed' : 'happy',
      mouthStyleOverride: isAngry ? 'flat' : 'cat-w',
      showCheeksOverride: !isAngry,
      scaleX: rubCycle ? 1.03 : 0.99,
      scaleY: rubCycle ? 0.97 : 1.01,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'ears-perked:whiskers-up:pupil-slit'
    }
  }

  if (state === 'cat_stalk_butterfly') {
    // Nintendo-inspired 3-stage feline hunting chain:
    // Stage 1 (0..850ms): Stop & stare -> Stage 2 (850..1800ms): Crouch stalk -> Stage 3 (1800..2900ms): Pounce!
    // OPT-CAT-P3: Spawn high in safe sky (y=3) so butterfly arcs cleanly above perked cat ear tips!
    ctx.spawnOnce('butterfly_fx', {
      kind: 'butterfly',
      x: 6,
      y: 3,
      vx: 17,
      vy: 0.15,
      maxAgeMs: 2500
    })

    if (elapsedMs < 850) {
      return {
        ...neutral,
        bodyFrameOverride: 'normal_0',
        eyeStyleOverride: 'normal',
        mouthStyleOverride: 'cat-w',
        pupilOffsetX: -1,
        pupilOffsetY: -1,
        scaleX: 0.99,
        scaleY: 1.01,
        suppressAmbientVfx: true,
        overrideBaseOffset: true,
        anatomyStateOverride: 'ears-perked:whiskers-level:pupil-dilated'
      }
    }
    if (elapsedMs < 1800) {
      const crouch = easeInOut((elapsedMs - 850) / 950)
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'normal',
        mouthStyleOverride: 'flat',
        pupilOffsetX: elapsedMs < 1350 ? 0 : 1,
        pupilOffsetY: -1,
        extraOffsetY: 1,
        scaleX: 1 + crouch * 0.12,
        scaleY: 1 - crouch * 0.13,
        suppressAmbientVfx: true,
        overrideBaseOffset: true,
        anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-dilated'
      }
    }
    const pounceP = Math.min(1, (elapsedMs - 1800) / 700)
    const hop = elapsedMs < 2500 ? Math.sin(pounceP * Math.PI) : 0
    return {
      ...neutral,
      bodyFrameOverride: elapsedMs < 2500 ? 'special_1' : 'normal_0',
      eyeStyleOverride: elapsedMs < 2500 ? 'happy' : 'normal',
      mouthStyleOverride: elapsedMs < 2500 ? 'small-o' : 'cat-w',
      pupilOffsetX: 1,
      pupilOffsetY: -1,
      extraOffsetY: -Math.round(hop * 3),
      scaleX: 1 - hop * 0.07,
      scaleY: 1 + hop * 0.09,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'ears-perked:whiskers-up:pupil-dilated'
    }
  }

  if (state === 'headpat_purr') {
    const wobble = Math.sin(elapsedMs / 160)
    const deepened = ctx.headpatSustainedMs >= 800
    const isChinScratch = ctx.lastHeadpatZone === 'head_cheek'
    return {
      ...neutral,
      bodyFrameOverride: deepened ? 'happy_0' : 'normal_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'cat-w',
      showCheeksOverride: true,
      // OPT-CAT-P4: Chin/cheek scratch lifts chin proudly (-1px, soft relaxed ears) vs crown pat (+1px purr squish)
      extraOffsetY: isChinScratch ? -1 : 1,
      scaleX: isChinScratch ? 0.98 + wobble * 0.012 : (deepened ? 1.09 : 1.06) + wobble * 0.015,
      scaleY: isChinScratch ? 1.03 - wobble * 0.012 : (deepened ? 0.91 : 0.94) - wobble * 0.015,
      suppressAmbientVfx: true,
      anatomyStateOverride: isChinScratch
        ? 'ears-droop:whiskers-up:pupil-slit'
        : deepened
          ? 'ears-perked:whiskers-up:pupil-dilated'
          : 'ears-perked:whiskers-up:pupil-slit'
    }
  }

  if (state === 'poke_annoyed') {
    const p = Math.min(1, elapsedMs / 540)
    if (p < 0.4) {
      const sq = easeInOut(p / 0.4)
      return {
        ...neutral,
        bodyFrameOverride: 'normal_0',
        eyeStyleOverride: 'disappointed',
        browStyleOverride: 'disappointed',
        mouthStyleOverride: 'flat',
        scaleX: 1 + sq * 0.07,
        scaleY: 1 - sq * 0.07,
        suppressAmbientVfx: true,
        anatomyStateOverride: 'ears-twitch:whiskers-bristle:pupil-dilated'
      }
    }
    const rebound = Math.sin(((p - 0.4) / 0.6) * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'normal_1',
      eyeStyleOverride: 'disappointed',
      mouthStyleOverride: 'flat',
      extraOffsetX: p < 0.7 ? -1 : 0,
      extraOffsetY: -Math.round(rebound),
      scaleX: 1 - rebound * 0.04,
      scaleY: 1 + rebound * 0.05,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'ears-airplane:whiskers-level:pupil-sharp'
    }
  }

  if (state === 'poke_hiss') {
    const p = Math.min(1, elapsedMs / 1400)
    const jitter = p < 0.55 ? (Math.floor(elapsedMs / 80) % 2 === 0 ? -1 : 1) : 0
    return {
      ...neutral,
      bodyFrameOverride: 'angry',
      eyeStyleOverride: 'angry',
      browStyleOverride: 'angry',
      mouthStyleOverride: 'fang',
      extraOffsetX: jitter,
      scaleX: 1.05,
      scaleY: 1.04,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-sharp'
    }
  }

  if (state === 'drag_scruff_freeze') {
    const swing = Math.sin(elapsedMs / 190) * 0.4
    const isInitialFreeze = elapsedMs < 550
    return {
      ...neutral,
      bodyFrameOverride: isInitialFreeze ? 'angry' : 'normal_0',
      eyeStyleOverride: isInitialFreeze ? 'angry' : 'disappointed',
      browStyleOverride: 'angry',
      mouthStyleOverride: isInitialFreeze ? 'fang' : 'flat',
      extraOffsetX: Math.round(ctx.dragSwayX * 0.55 + swing),
      extraOffsetY: -1,
      scaleX: 0.96,
      scaleY: 1.05,
      suppressAmbientVfx: true,
      suppressReactionVfx: true,
      anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-sharp'
    }
  }

  if (state === 'drop_bounce') {
    // Agile 4-paw feline crouch landing (280ms) using native 4-paw crouch frame (action_1)
    const p = Math.min(1, elapsedMs / 280)
    if (p < 0.48) {
      const impact = Math.sin((p / 0.48) * Math.PI)
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'blink',
        mouthStyleOverride: 'flat',
        scaleX: 1 + impact * 0.11,
        scaleY: 1 - impact * 0.11,
        suppressAmbientVfx: true,
        anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-dilated'
      }
    }
    const recover = Math.sin(((p - 0.48) / 0.52) * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: 'normal',
      mouthStyleOverride: 'cat-w',
      scaleX: 1 - recover * 0.04,
      scaleY: 1 + recover * 0.04,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'ears-upright:whiskers-level:pupil-slit'
    }
  }

  if (state === 'physics_fall') {
    if (ctx.physicsOnFloorSlide) {
      const skidDir = ctx.physicsVx > 0 ? 1 : ctx.physicsVx < 0 ? -1 : 0
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'disappointed',
        mouthStyleOverride: 'flat',
        pupilOffsetX: skidDir,
        extraOffsetX: skidDir,
        scaleX: 1.06,
        scaleY: 0.94,
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-dilated'
      }
    }
    const speedRatio = Math.min(1, Math.abs(ctx.physicsVy) / 1100)
    const stretch = 0.04 + speedRatio * 0.06
    // OPT-CAT-P4: Feline Air-Righting Reflex uses outstretched 4-paw action_1 + airborne lift + airplane ears
    return {
      ...neutral,
      bodyFrameOverride: 'action_1',
      eyeStyleOverride: 'error-wide',
      mouthStyleOverride: 'small-o',
      pupilOffsetX: Math.abs(ctx.physicsVx) < 90 ? 0 : ctx.physicsVx > 0 ? 1 : -1,
      pupilOffsetY: ctx.physicsVy < -140 ? -1 : 1,
      extraOffsetX: Math.max(-2, Math.min(2, Math.round(ctx.physicsVx / 480))),
      extraOffsetY: -2,
      scaleX: 1 - stretch * 0.7,
      scaleY: 1 + stretch,
      suppressAmbientVfx: true,
      suppressReactionVfx: true,
      anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-dilated:air-righting'
    }
  }

  if (state === 'physics_bounce') {
    const p = Math.min(1, elapsedMs / 180)
    const pulse = Math.sin(p * Math.PI)
    const strength = Math.min(1, Math.max(0.35, ctx.physicsImpactSpeed / 920))
    if (ctx.physicsImpactKind === 'ceiling') {
      const amp = strength * 0.12
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'small-o',
        extraOffsetY: -1,
        scaleX: 1 + pulse * amp,
        scaleY: 1 - pulse * amp,
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-dilated'
      }
    }
    if (ctx.physicsImpactKind === 'wall') {
      const amp = strength * 0.13
      const wallPush =
        ctx.physicsWallSide !== 0 ? ctx.physicsWallSide * 2 : ctx.physicsVx >= 0 ? -2 : 2
      return {
        ...neutral,
        bodyFrameOverride: ctx.physicsImpactSpeed >= 450 ? 'action_1' : 'normal_1',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: ctx.physicsImpactSpeed >= 650 ? 'flat' : 'small-o',
        extraOffsetX: wallPush,
        scaleX: 1 - pulse * amp,
        scaleY: 1 + pulse * (amp * 0.85),
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-dilated'
      }
    }
    const amp = strength * 0.15
    return {
      ...neutral,
      bodyFrameOverride: 'action_1',
      eyeStyleOverride: 'blink',
      mouthStyleOverride: 'small-o',
      scaleX: 1 + pulse * amp,
      scaleY: 1 - pulse * amp,
      suppressAmbientVfx: true,
      suppressReactionVfx: true,
      anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-dilated'
    }
  }

  if (state === 'physics_land') {
    // Feline 4-paw shock-absorbing landing closed-loop scaled by flight & wall impulse (280ms)
    const p = Math.min(1, elapsedMs / 280)
    const impulse = ctx.physicsImpulseNormalized
    const hasWallRecoil = ctx.physicsWallSide !== 0 && ctx.physicsWallImpulseSpeed >= 200
    if (p < 0.45) {
      const crouch = Math.sin((p / 0.45) * Math.PI)
      const amp = 0.06 + impulse * 0.1
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: impulse > 0.35 ? 'blink' : 'normal',
        mouthStyleOverride: impulse > 0.45 ? 'flat' : 'cat-w',
        extraOffsetX: hasWallRecoil && p < 0.3 ? -ctx.physicsWallSide : 0,
        scaleX: 1 + crouch * amp,
        scaleY: 1 - crouch * amp,
        suppressAmbientVfx: true,
        anatomyStateOverride:
          impulse > 0.4
            ? 'ears-airplane:whiskers-bristle:pupil-dilated'
            : 'ears-perked:whiskers-level:pupil-slit'
      }
    }
    const settleP = (p - 0.45) / 0.55
    const wave = Math.sin(settleP * Math.PI) * Math.exp(-settleP * 2.8)
    const settleAmp = 0.03 + impulse * 0.04
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: 'normal',
      mouthStyleOverride: 'cat-w',
      scaleX: 1 - wave * settleAmp,
      scaleY: 1 + wave * settleAmp,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'ears-upright:whiskers-level:pupil-slit'
    }
  }

  if (state === 'dozing') {
    const slowBreath = 0.5 + 0.5 * Math.sin(elapsedMs / 560)
    const isHeavyBlink = elapsedMs % 2800 > 1850
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: isHeavyBlink ? 'blink' : 'disappointed',
      mouthStyleOverride: ctx.emotion === 'happy' ? 'cat-w' : 'flat',
      scaleX: 1 + slowBreath * 0.025,
      scaleY: 1 - slowBreath * 0.025,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'ears-droop:whiskers-droop:pupil-slit'
    }
  }

  if (state === 'cat_loaf_nap') {
    const deepBreath = 0.5 + 0.5 * Math.sin(elapsedMs / 760)
    const isHappy = ctx.emotion === 'happy'
    const isSad = ctx.emotion === 'sad'
    const isAngry = ctx.emotion === 'angry'
    if (isSad) {
      ctx.spawnOnce('sad_nap_tear', { kind: 'tear', x: 18, y: 31 })
    }
    return {
      ...neutral,
      bodyFrameOverride: 'sleep',
      eyeStyleOverride: 'blink',
      browStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : null,
      mouthStyleOverride: isHappy ? 'cat-w' : deepBreath > 0.72 ? 'small-o' : 'flat',
      showCheeksOverride: isHappy ? true : null,
      scaleX: 1 + deepBreath * 0.036,
      scaleY: 1 - deepBreath * 0.036,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'ears-droop:whiskers-droop:pupil-slit'
    }
  }

  if (state === 'startled_wake') {
    const p = Math.min(1, elapsedMs / 460)
    const hop = Math.sin(p * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: p < 0.6 ? 'error-wide' : 'normal',
      mouthStyleOverride: 'small-o',
      extraOffsetY: -Math.round(hop * 3),
      scaleX: 1 - hop * 0.06,
      scaleY: 1 + hop * 0.08,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'ears-perked:whiskers-bristle:pupil-dilated'
    }
  }

  return neutral
}

function buildCatSleepMicroAction(
  sleepState: SpeciesIdleStateId,
  microAction: ActiveMicroAction,
  elapsedMs: number
): SpeciesBehaviorOverlay {
  const base = createNeutralSpeciesOverlay(sleepState)
  const isNap = sleepState === 'cat_loaf_nap'
  if (microAction === 'peek') {
    return {
      ...base,
      bodyFrameOverride: isNap ? 'sleep' : 'normal_0',
      eyeStyleOverride: 'glance-up',
      mouthStyleOverride: 'cat-w',
      pupilOffsetX: Math.floor(elapsedMs / 360) % 2 === 0 ? 1 : -1,
      scaleX: 1.01,
      scaleY: 0.99,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'ears-twitch:whiskers-level:pupil-dilated'
    }
  }
  // 'nod' in sleep
  const nodDown = Math.floor(elapsedMs / 320) % 2 === 0
  return {
    ...base,
    bodyFrameOverride: isNap ? 'sleep' : 'normal_0',
    eyeStyleOverride: 'happy',
    mouthStyleOverride: 'cat-w',
    extraOffsetY: nodDown ? 1 : 0,
    scaleX: 1.02,
    scaleY: 0.98,
    suppressAmbientVfx: true,
    overrideBaseOffset: true,
    anatomyStateOverride: 'ears-twitch:whiskers-up:pupil-slit'
  }
}

function buildCatMicroReaction(
  microAction: ActiveMicroAction,
  elapsedMs: number,
  ctx: OverlayBuildContext
): SpeciesBehaviorOverlay {
  const base = createNeutralSpeciesOverlay('micro_reaction')
  const beat = Math.floor(elapsedMs / 280) % 2 === 0

  if (microAction === 'cheer') {
    ctx.spawnOnce('react_cheer', { kind: 'sparkle', x: 46, y: 12 })
    return {
      ...base,
      bodyFrameOverride: beat ? 'happy_0' : 'happy_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'cat-w',
      showCheeksOverride: true,
      extraOffsetY: beat ? -2 : 0,
      scaleX: beat ? 0.97 : 1.03,
      scaleY: beat ? 1.04 : 0.97,
      overrideBaseOffset: true,
      anatomyStateOverride: 'ears-perked:whiskers-up:pupil-dilated'
    }
  }

  if (microAction === 'nod') {
    return {
      ...base,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: beat ? 'happy' : 'normal',
      mouthStyleOverride: 'cat-w',
      extraOffsetY: beat ? 1 : 0,
      overrideBaseOffset: true,
      anatomyStateOverride: 'ears-perked:whiskers-up:pupil-slit'
    }
  }

  if (microAction === 'peek') {
    return {
      ...base,
      bodyFrameOverride: 'normal_1',
      eyeStyleOverride: 'glance-up',
      mouthStyleOverride: 'cat-w',
      pupilOffsetX: beat ? 1 : -1,
      overrideBaseOffset: true,
      anatomyStateOverride: 'ears-twitch:whiskers-level:pupil-dilated'
    }
  }

  // 'sigh'
  return {
    ...base,
    bodyFrameOverride: 'disappointed',
    eyeStyleOverride: 'disappointed',
    browStyleOverride: 'disappointed',
    mouthStyleOverride: 'flat',
    extraOffsetY: 1,
    scaleX: 1.03,
    scaleY: 0.97,
    overrideBaseOffset: true,
    anatomyStateOverride: 'ears-droop:whiskers-droop:pupil-slit'
  }
}

export const catProfile: SpeciesProfile = {
  style: 'cat',
  manifest: getPixelPetManifest('cat'),
  gesture: getSpeciesGestureProfile('cat'),
  motion: {
    breathCycleMs: 2400,
    happyBreathCycleMs: 2100,
    inhaleRatio: 0.25,
    holdRatio: 0.15,
    breathAmp: 0.018,
    volumeConservingBreath: false,
    blinkIntervalRangeMs: [3200, 7000],
    blinkDurationMs: 180,
    doubleBlinkProbability: 0.15,
    gazeDeadzoneX: 0.25,
    gazeDeadzoneY: 0.28,
    gazeFilterTauMs: 0,
    fullHeadGazeFollow: false,
    headpatHeartIntervalMs: 340,
    yawnDurationMs: 2600,
    miniStretchDurationMs: 1900,
    circadian: {
      morningMultiplier: 1.0,
      afternoonMultiplier: 0.72,
      lateNightMultiplier: 1.25,
      deepNightMultiplier: 0.7
    },
    boltzmannTemperature: 0.35,
    boltzmannCutoffDelta: 0.55,
    dragDangleSwayBlendMs: 65,
    dragDangleMaxSwayPx: 1.5,
    floorRestitution: 0.46,
    wallRestitution: 0.54,
    ceilingRestitution: 0.35,
    gravityPreviewAccel: 220,
    landSettleDurationMs: 280,
    landOscillationHalfCycles: 1.0
  },
  roles: {
    base: 'base_aloof',
    look: 'look_side_eye',
    drag: 'drag_scruff_freeze',
    headpat: 'headpat_purr',
    poke: 'poke_annoyed',
    pokeAngry: 'poke_hiss',
    doze: 'dozing',
    nap: 'cat_loaf_nap',
    specialA: 'cat_grooming',
    specialB: 'cat_stalk_butterfly',
    postAngryCooldown: 'cat_ignore_turnaway',
    postImpactSettle: null,
    powerWakeAction: 'mini_stretch'
  },
  stateSet: new Set(CAT_STATES),
  exclusiveStates: new Set(CAT_EXCLUSIVE_STATES),
  stateDurationsMs: CAT_DURATIONS_MS,
  computeIdleUtilities(context: IdleUtilityContext) {
    const h = ((Math.floor(context.hour) % 24) + 24) % 24
    const isAfternoon = h >= 13 && h <= 16
    const isNocturnalPeak = h >= 23 || h <= 2
    const isDeepNight = h >= 3 && h <= 5
    const isMorning = h >= 6 && h <= 10
    const affinityBoost = context.affinity * 0.24
    const annoyed =
      context.annoyance > 0.25 || context.emotion === 'angry' || context.emotion === 'disappointed'
    const rhythm = context.workRhythm?.enabled ? context.workRhythm.state : null
    const perchedOnTop = context.perchSurface === 'window-top'
    const idleSleepBoost = rhythm === 'idle' ? 0.22 : 0
    const activeAlertBoost = rhythm === 'active' ? 0.16 : 0
    const focusedCalmBoost = rhythm === 'focused' ? 0.14 : 0
    const focusedButterflyDamp = rhythm === 'focused' ? -0.18 : 0
    const perchPoiseBoost = perchedOnTop ? 0.1 : 0

    return [
      {
        state: 'yawn',
        utility: clamp01(
          (isAfternoon ? 0.96 : isDeepNight ? 0.92 : isNocturnalPeak ? 0.32 : 0.54) + idleSleepBoost
        )
      },
      {
        state: 'mini_stretch',
        utility: clamp01(
          (isAfternoon ? 0.72 : isMorning ? 0.64 : isNocturnalPeak ? 0.38 : 0.46) +
            idleSleepBoost * 0.7
        )
      },
      {
        state: 'cat_grooming',
        utility: clamp01(
          (isAfternoon ? 0.66 : isNocturnalPeak ? 0.62 : 0.68) +
            affinityBoost +
            focusedCalmBoost +
            perchPoiseBoost
        )
      },
      {
        state: 'cat_stalk_butterfly',
        utility: clamp01(
          (isNocturnalPeak ? 0.86 : isAfternoon ? 0.42 : 0.54) + focusedButterflyDamp
        )
      },
      {
        state: 'cat_ear_twitch_alert',
        utility: clamp01(
          (isNocturnalPeak ? 0.94 : isAfternoon ? 0.42 : 0.52) + activeAlertBoost + perchPoiseBoost
        )
      },
      {
        state: 'look_side_eye',
        utility: clamp01(
          (isNocturnalPeak ? 0.88 : isAfternoon ? 0.45 : 0.56) +
            activeAlertBoost +
            focusedCalmBoost * 0.8
        )
      },
      {
        state: 'cat_ignore_turnaway',
        utility: clamp01(annoyed ? 0.96 : 0.1)
      }
    ]
  },
  buildStateOverlay: buildCatOverlay,
  buildSleepMicroActionOverlay: buildCatSleepMicroAction,
  buildMicroReactionOverlay: buildCatMicroReaction,
  spawnHeadpatParticles({ rng, sustainedMs }, spawn) {
    const jitterX = Math.round((rng() - 0.5) * 18)
    spawn({
      kind: 'heart',
      x: 29 + jitterX,
      y: 8,
      phase: rng() * Math.PI * 2
    })
    if (sustainedMs >= 800) {
      spawn({
        kind: 'paw_note',
        x: 42,
        y: 12,
        phase: rng() * Math.PI * 2
      })
    }
  },
  spawnPokeParticles(isAngry, spawn) {
    spawn({
      kind: 'sparkle',
      x: isAngry ? 46 : 44,
      y: isAngry ? 12 : 14
    })
  },
  spawnImpactParticles(kind, vxAfterImpact, spawn, impactSpeed = 0) {
    if (kind === 'ceiling') {
      spawn({ kind: 'sparkle', x: 30, y: 8 })
      return
    }
    if (kind === 'wall') {
      const wallX = vxAfterImpact >= 0 ? 10 : 50
      spawn({ kind: 'sparkle', x: wallX, y: 24 })
      if (impactSpeed >= 650) {
        spawn({ kind: 'sparkle', x: wallX, y: 40 })
      }
      return
    }
    spawn({ kind: 'sparkle', x: 16, y: 50 })
    spawn({ kind: 'sparkle', x: 44, y: 50 })
  },
  spawnNapExtraParticle() {
    // Cat loaf nap stays serene with Zzz only (no cluttered extra particles)
  },
  expressions: {
    resolveFacePlan(input) {
      return resolvePixelPetFramePlan(input)
    },
    drawSpeciesAnatomyLayer(px, manifest, plan, anchors, overlay) {
      drawSpeciesAnatomyLayer(
        px,
        manifest,
        plan,
        anchors,
        overlay?.pupilOffsetX ?? 0,
        overlay?.pupilOffsetY ?? 0
      )
    }
  }
}
