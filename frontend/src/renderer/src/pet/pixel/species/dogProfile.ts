import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'

import { resolvePixelPetFramePlan } from '../pixelPetAnimation'
import { drawSpeciesAnatomyLayer } from '../pixelPetExpressionPrimitives'
import { getSpeciesGestureProfile } from '../speciesGestureProfile'
import {
  clamp01,
  createNeutralSpeciesOverlay,
  easeInOut,
  type ActiveMicroAction,
  type DogIdleStateId,
  type IdleUtilityContext,
  type OverlayBuildContext,
  type SpeciesBehaviorOverlay,
  type SpeciesIdleStateId,
  type SpeciesProfile
} from './speciesProfile'

const DOG_STATES: readonly DogIdleStateId[] = [
  'base_eager',
  'look_full_head',
  'yawn',
  'mini_stretch',
  'dozing',
  'startled_wake',
  'drag_paddle',
  'drop_bounce',
  'physics_fall',
  'physics_bounce',
  'physics_land',
  'gravity_preview',
  'headpat_lean_in',
  'poke_play_bow',
  'poke_flustered',
  'micro_reaction',
  'dog_head_tilt_curious',
  'dog_happy_panting',
  'dog_attention_beg',
  'dog_dream_run',
  'dog_spin_zoomies'
]

const DOG_EXCLUSIVE_STATES: readonly DogIdleStateId[] = [
  'dog_head_tilt_curious',
  'dog_happy_panting',
  'dog_attention_beg',
  'dog_dream_run',
  'dog_spin_zoomies'
]

const DOG_DURATIONS_MS: Readonly<Partial<Record<SpeciesIdleStateId, number>>> = {
  look_full_head: 2200,
  yawn: 2000,
  mini_stretch: 1650,
  dog_head_tilt_curious: 2400,
  dog_happy_panting: 2400,
  dog_attention_beg: 2200,
  dog_spin_zoomies: 1800,
  startled_wake: 440,
  headpat_lean_in: 1400,
  poke_play_bow: 620,
  poke_flustered: 1450,
  drop_bounce: 340,
  physics_bounce: 190,
  physics_land: 380
}

function buildDogBaseOverlay(ctx: OverlayBuildContext): SpeciesBehaviorOverlay {
  const cycleMs = ctx.emotion === 'happy' ? 1100 : 1550
  const t = ctx.breathElapsedMs % cycleMs
  const inhaleEnd = cycleMs * 0.35
  const holdEnd = cycleMs * 0.45

  let breathPhase = 0
  if (t < inhaleEnd) {
    breathPhase = easeInOut(t / inhaleEnd)
  } else if (t < holdEnd) {
    breathPhase = 1
  } else {
    breathPhase = 1 - easeInOut((t - holdEnd) / (cycleMs - holdEnd))
  }

  // Subtle lively double-beat pulse on the exhale
  const secondaryBounce = Math.max(0, Math.sin((t / cycleMs) * Math.PI * 2)) * 0.2
  const effectiveBreath = Math.min(1, breathPhase + secondaryBounce * 0.3)

  const scaleAmp = 0.03
  const applyBreathScale = ctx.emotion === 'calm' || ctx.emotion === 'happy'
  const scaleY = applyBreathScale ? 1 + effectiveBreath * scaleAmp : 1
  const scaleX = applyBreathScale ? 1 - effectiveBreath * (scaleAmp * 0.65) : 1
  const bodyFrameOverride =
    ctx.emotion === 'calm' ? (breathPhase > 0.52 ? 'normal_1' : 'normal_0') : null

  const perchedOnTop = ctx.perchSurface === 'window-top'
  const lookX = ctx.hasCursorLook && !ctx.isBlinking ? ctx.cursorLookX : 0
  const lookY =
    ctx.hasCursorLook && !ctx.isBlinking ? ctx.cursorLookY : perchedOnTop && !ctx.isBlinking ? 1 : 0

  return {
    ...createNeutralSpeciesOverlay('base_eager'),
    bodyFrameOverride,
    eyeStyleOverride: ctx.isBlinking ? 'blink' : null,
    pupilOffsetX: lookX,
    pupilOffsetY: lookY,
    // Whole-head eager tracking: Shiba leans & turns ears toward user cursor!
    extraOffsetX: lookX,
    scaleX,
    scaleY,
    ...(ctx.emotion === 'calm' && lookX !== 0
      ? { anatomyStateOverride: 'shiba-ears-tilt:beans-lift:nose-sniff' }
      : {})
  }
}

function buildDogOverlay(
  state: SpeciesIdleStateId,
  elapsedMs: number,
  ctx: OverlayBuildContext
): SpeciesBehaviorOverlay {
  const neutral = createNeutralSpeciesOverlay(state)

  if (state === 'base_eager') {
    return buildDogBaseOverlay(ctx)
  }

  if (state === 'look_full_head') {
    const first = ctx.lookAroundFirstDir
    const second = (first * -1) as -1 | 1
    let dir = 0
    if (elapsedMs >= 160 && elapsedMs < 950) dir = first
    else if (elapsedMs >= 1150 && elapsedMs < 1950) dir = second
    return {
      ...neutral,
      bodyFrameOverride: dir !== 0 ? 'special_0' : 'normal_0',
      eyeStyleOverride: ctx.isBlinking ? 'blink' : 'normal',
      mouthStyleOverride: 'dog-smile',
      pupilOffsetX: dir,
      extraOffsetX: dir,
      anatomyStateOverride:
        dir !== 0
          ? 'shiba-ears-tilt:beans-tilt:nose-sniff'
          : 'shiba-ears-up:beans-neutral:nose-gloss'
    }
  }

  if (state === 'yawn') {
    // Dog yawn (2000ms): head back wide talk-open + 1px tremor -> tear at (18, 27) -> playful head shake!
    if (elapsedMs >= 700) {
      ctx.spawnOnce('yawn_tear', { kind: 'tear', x: 18, y: 27 })
    }
    if (elapsedMs < 320) {
      return {
        ...neutral,
        bodyFrameOverride: 'normal_0',
        eyeStyleOverride: ctx.emotion === 'angry' ? 'angry' : 'disappointed',
        mouthStyleOverride: 'dog-muzzle-o',
        scaleX: 0.98,
        scaleY: 1.03,
        overrideBaseOffset: true
      }
    }
    if (elapsedMs < 1300) {
      const peak = Math.sin(((elapsedMs - 320) / 980) * Math.PI)
      const tremor =
        elapsedMs > 560 && elapsedMs < 1120 ? (Math.floor(elapsedMs / 75) % 2 === 0 ? -1 : 1) : 0
      return {
        ...neutral,
        bodyFrameOverride: 'normal_1',
        eyeStyleOverride: ctx.emotion === 'angry' ? 'disappointed' : 'happy',
        mouthStyleOverride: 'talk-open',
        extraOffsetX: tremor,
        scaleX: 1 - peak * 0.05,
        scaleY: 1 + peak * 0.08,
        overrideBaseOffset: true
      }
    }
    if (elapsedMs < 1720) {
      const shake = Math.floor(elapsedMs / 90) % 2 === 0 ? -1 : 1
      return {
        ...neutral,
        bodyFrameOverride: 'normal_0',
        eyeStyleOverride: 'blink',
        mouthStyleOverride: 'dog-muzzle-o',
        extraOffsetX: shake,
        scaleX: 1.04,
        scaleY: 0.96,
        overrideBaseOffset: true
      }
    }
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: ctx.emotion === 'sad' ? 'sad' : 'normal',
      mouthStyleOverride: ctx.emotion === 'angry' ? 'flat' : 'dog-smile',
      overrideBaseOffset: true
    }
  }

  if (state === 'mini_stretch') {
    // Dog play-bow stretch -> energetic hop (-2px) with dog-smile and tail wag!
    const isSad = ctx.emotion === 'sad'
    const isAngry = ctx.emotion === 'angry'
    if (elapsedMs < 600) {
      const p = easeInOut(elapsedMs / 600)
      return {
        ...neutral,
        bodyFrameOverride: 'action_0',
        eyeStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : 'happy',
        browStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : null,
        mouthStyleOverride: isAngry ? 'flat' : 'dog-smile',
        scaleX: 1 + p * 0.08,
        scaleY: 1 - p * 0.08,
        overrideBaseOffset: true,
        anatomyStateOverride: isAngry
          ? 'shiba-ears-pin:beans-angry:nose-gloss'
          : 'shiba-ears-perk:beans-high:nose-wag'
      }
    }
    if (elapsedMs < 1260) {
      const hop = Math.sin(((elapsedMs - 600) / 660) * Math.PI)
      const wag = Math.floor(elapsedMs / 130) % 2 === 0
      return {
        ...neutral,
        bodyFrameOverride: wag ? 'happy_0' : 'special_1',
        eyeStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : 'happy',
        browStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : null,
        mouthStyleOverride: isAngry ? 'flat' : 'dog-smile',
        showCheeksOverride: !isAngry,
        extraOffsetY: -Math.round(hop * 2),
        scaleX: 1 - hop * 0.06,
        scaleY: 1 + hop * 0.09,
        overrideBaseOffset: true,
        anatomyStateOverride: isAngry
          ? 'shiba-ears-pin:beans-angry:nose-gloss'
          : 'shiba-ears-perk:beans-high:nose-wag'
      }
    }
    const settle = 1 - Math.min(1, (elapsedMs - 1260) / 390)
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      mouthStyleOverride: 'dog-smile',
      scaleX: 1 + settle * 0.04,
      scaleY: 1 - settle * 0.04,
      overrideBaseOffset: true
    }
  }

  if (state === 'dog_head_tilt_curious') {
    if (elapsedMs >= 260) {
      ctx.spawnOnce('curious_q', { kind: 'question', x: 48, y: 10 })
    }
    return {
      ...neutral,
      bodyFrameOverride: 'special_0',
      eyeStyleOverride: ctx.emotion === 'angry' ? 'angry' : 'normal',
      mouthStyleOverride: 'dog-muzzle-o',
      pupilOffsetX: 1,
      scaleX: 0.99,
      scaleY: 1.02,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'shiba-ears-tilt:beans-tilt:nose-sniff'
    }
  }

  if (state === 'dog_happy_panting') {
    if (elapsedMs >= 400) {
      ctx.spawnOnce('pant_sparkle', { kind: 'sparkle', x: 48, y: 12 })
    }
    // Route A Phase A2: Restored lively 140ms upbeat bounce (-1/0) cleanly distinct from headpat_lean_in (+1 + headpat-bliss)
    const wag = Math.floor(elapsedMs / 140) % 2 === 0
    return {
      ...neutral,
      bodyFrameOverride: wag ? 'happy_0' : 'normal_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'dog-pant',
      showCheeksOverride: true,
      extraOffsetY: wag ? -1 : 0,
      scaleX: wag ? 0.97 : 1.03,
      scaleY: wag ? 1.03 : 0.97,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'shiba-ears-perk:beans-high:nose-wag'
    }
  }

  if (state === 'dog_attention_beg') {
    // Active daytime attention beg: two eager hops looking right at user!
    if (elapsedMs >= 220) {
      ctx.spawnOnce('beg_sparkle', { kind: 'sparkle', x: 46, y: 10 })
    }
    const hop1 = elapsedMs < 700 ? Math.sin((elapsedMs / 700) * Math.PI) : 0
    const hop2 =
      elapsedMs >= 850 && elapsedMs < 1550 ? Math.sin(((elapsedMs - 850) / 700) * Math.PI) : 0
    const hop = Math.max(hop1, hop2)
    return {
      ...neutral,
      bodyFrameOverride: hop > 0.3 ? 'happy_1' : 'happy_0',
      eyeStyleOverride: hop > 0.25 ? 'happy' : 'normal',
      mouthStyleOverride: hop > 0.25 ? 'dog-pant' : 'dog-smile',
      showCheeksOverride: true,
      extraOffsetY: -Math.round(hop * 2),
      scaleX: 1 - hop * 0.06,
      scaleY: 1 + hop * 0.08,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'shiba-ears-perk:beans-high:nose-wag'
    }
  }

  if (state === 'dog_spin_zoomies') {
    if (elapsedMs >= 160) {
      ctx.spawnOnce('zoomies_sparkle', { kind: 'sparkle', x: 14, y: 14 })
    }
    const step = Math.floor(elapsedMs / 150) % 4
    const offsetX = step === 0 ? -2 : step === 1 ? 0 : step === 2 ? 2 : 0
    const frame = step % 2 === 0 ? 'special_1' : 'happy_1'
    return {
      ...neutral,
      bodyFrameOverride: frame,
      eyeStyleOverride: 'happy',
      mouthStyleOverride: step % 2 === 0 ? 'tongue' : 'dog-pant',
      showCheeksOverride: true,
      extraOffsetX: offsetX,
      extraOffsetY: step % 2 === 1 ? -2 : 0,
      scaleX: step % 2 === 0 ? 1.05 : 0.95,
      scaleY: step % 2 === 0 ? 0.95 : 1.06,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'shiba-ears-perk:beans-high:nose-wag'
    }
  }

  if (state === 'headpat_lean_in') {
    // OPT-DOG-P4: Blissful faster-wag lean-in with extra rosy cheeks & soft ear fold (distinct from happy_panting)
    const wag = Math.floor(elapsedMs / 105) % 2 === 0
    const wobble = Math.sin(elapsedMs / 115)
    return {
      ...neutral,
      bodyFrameOverride: wag ? 'happy_0' : 'special_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: wag ? 'dog-pant' : 'tongue',
      showCheeksOverride: true,
      extraOffsetX: ctx.hasCursorLook ? ctx.cursorLookX : 0,
      extraOffsetY: 1,
      scaleX: 1.08 + wobble * 0.025,
      scaleY: 0.92 - wobble * 0.025,
      suppressAmbientVfx: true,
      anatomyStateOverride: wag
        ? 'shiba-ears-twitch:beans-high:nose-wag:headpat-bliss'
        : 'shiba-ears-perk:beans-high:nose-wag:headpat-bliss'
    }
  }

  if (state === 'poke_play_bow') {
    // Positive playful bow (native action_0 Shiba play-bow) -> bouncy invitation to play (combos 1..3)!
    const p = Math.min(1, elapsedMs / 620)
    if (p < 0.48) {
      const sq = easeInOut(p / 0.48)
      return {
        ...neutral,
        bodyFrameOverride: 'action_0',
        eyeStyleOverride: 'happy',
        mouthStyleOverride: 'dog-smile',
        showCheeksOverride: true,
        scaleX: 1 + sq * 0.06,
        scaleY: 1 - sq * 0.06,
        suppressAmbientVfx: true,
        anatomyStateOverride: 'shiba-ears-perk:beans-high:nose-wag'
      }
    }
    const hop = Math.sin(((p - 0.48) / 0.52) * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'special_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'dog-pant',
      showCheeksOverride: true,
      extraOffsetY: -Math.round(hop * 2),
      scaleX: 1 - hop * 0.06,
      scaleY: 1 + hop * 0.08,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'shiba-ears-perk:beans-high:nose-wag'
    }
  }

  if (state === 'poke_flustered') {
    // High tolerance reached (combo >= 4): sheepish ear-fold wobble
    const p = Math.min(1, elapsedMs / 1450)
    const shake = Math.floor(elapsedMs / 90) % 2 === 0 ? -1 : 1
    return {
      ...neutral,
      bodyFrameOverride: p < 0.7 ? 'sad' : 'disappointed',
      eyeStyleOverride: p < 0.5 ? 'error-wide' : 'sad',
      browStyleOverride: 'sad',
      mouthStyleOverride: 'dog-muzzle-o',
      extraOffsetX: p < 0.6 ? shake : 0,
      scaleX: 1.05,
      scaleY: 0.95,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'shiba-ears-droop:beans-sad:nose-gloss'
    }
  }

  if (state === 'drag_paddle') {
    // OPT-DOG-P4: Real airborne front-paw paddling overlay on airborne happy_1 base (zero double paws!)
    const paddleA = Math.floor(elapsedMs / 150) % 2 === 0
    const swing = Math.sin(elapsedMs / 140) * 0.75
    return {
      ...neutral,
      bodyFrameOverride: 'happy_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'tongue',
      showCheeksOverride: true,
      extraOffsetX: Math.round(ctx.dragSwayX + swing),
      extraOffsetY: paddleA ? -2 : -1,
      scaleX: 0.95,
      scaleY: 1.06,
      suppressAmbientVfx: true,
      suppressReactionVfx: true,
      anatomyStateOverride: paddleA
        ? 'shiba-ears-perk:beans-high:nose-wag:paws-paddle-a'
        : 'shiba-ears-twitch:beans-high:nose-wag:paws-paddle-b'
    }
  }

  if (state === 'drop_bounce') {
    // Sturdy little bounce (native action_1 brace) + ear shake (340ms)
    const p = Math.min(1, elapsedMs / 340)
    if (p < 0.42) {
      const impact = Math.sin((p / 0.42) * Math.PI)
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'blink',
        mouthStyleOverride: 'dog-muzzle-o',
        scaleX: 1 + impact * 0.13,
        scaleY: 1 - impact * 0.13,
        suppressAmbientVfx: true,
        anatomyStateOverride: 'shiba-ears-twitch:beans-high:nose-gloss'
      }
    }
    const hop = Math.sin(((p - 0.42) / 0.58) * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'dog-smile',
      extraOffsetY: -Math.round(hop),
      scaleX: 1 - hop * 0.06,
      scaleY: 1 + hop * 0.07,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'shiba-ears-perk:beans-high:nose-wag'
    }
  }

  if (state === 'physics_fall') {
    if (ctx.physicsOnFloorSlide) {
      const skidDir = ctx.physicsVx > 0 ? 1 : ctx.physicsVx < 0 ? -1 : 0
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'dog-muzzle-o',
        pupilOffsetX: skidDir,
        extraOffsetX: skidDir,
        scaleX: 1.06,
        scaleY: 0.94,
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'shiba-ears-pin:beans-high:nose-gloss'
      }
    }
    const speedRatio = Math.min(1, Math.abs(ctx.physicsVy) / 1100)
    const stretch = 0.05 + speedRatio * 0.07
    return {
      ...neutral,
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: 'error-wide',
      mouthStyleOverride: 'dog-muzzle-o',
      pupilOffsetX: Math.abs(ctx.physicsVx) < 90 ? 0 : ctx.physicsVx > 0 ? 1 : -1,
      pupilOffsetY: ctx.physicsVy < -140 ? -1 : 1,
      extraOffsetX: Math.max(-2, Math.min(2, Math.round(ctx.physicsVx / 480))),
      scaleX: 1 - stretch * 0.72,
      scaleY: 1 + stretch,
      suppressAmbientVfx: true,
      suppressReactionVfx: true
    }
  }

  if (state === 'physics_bounce') {
    const p = Math.min(1, elapsedMs / 190)
    const pulse = Math.sin(p * Math.PI)
    const strength = Math.min(1, Math.max(0.35, ctx.physicsImpactSpeed / 920))
    if (ctx.physicsImpactKind === 'ceiling') {
      const amp = strength * 0.13
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'dog-muzzle-o',
        extraOffsetY: -1,
        scaleX: 1 + pulse * amp,
        scaleY: 1 - pulse * amp,
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'shiba-ears-droop:beans-high:nose-gloss'
      }
    }
    if (ctx.physicsImpactKind === 'wall') {
      const amp = strength * 0.14
      const wallPush =
        ctx.physicsWallSide !== 0 ? ctx.physicsWallSide * 2 : ctx.physicsVx >= 0 ? -2 : 2
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'dog-muzzle-o',
        extraOffsetX: wallPush,
        scaleX: 1 - pulse * amp,
        scaleY: 1 + pulse * (amp * 0.85),
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'shiba-ears-pin:beans-high:nose-gloss'
      }
    }
    const amp = strength * 0.17
    return {
      ...neutral,
      bodyFrameOverride: 'action_1',
      eyeStyleOverride: strength > 0.68 ? 'blink' : 'happy',
      mouthStyleOverride: 'dog-muzzle-o',
      scaleX: 1 + pulse * amp,
      scaleY: 1 - pulse * amp,
      suppressAmbientVfx: true,
      suppressReactionVfx: true
    }
  }

  if (state === 'physics_land') {
    // Sturdy Shiba brace landing (action_1) + impulse-scaled cheerful mini hop & ear shake (380ms)
    const p = Math.min(1, elapsedMs / 380)
    const impulse = ctx.physicsImpulseNormalized
    const wave = Math.sin(p * Math.PI * 2) * Math.exp(-p * 3.4)
    const miniHop = p > 0.4 && p < 0.75 ? (impulse > 0.55 ? -2 : -1) : 0
    const amp = 0.08 + impulse * 0.08
    return {
      ...neutral,
      bodyFrameOverride: p < 0.36 ? 'action_1' : 'happy_0',
      eyeStyleOverride: p < 0.32 ? 'blink' : 'happy',
      mouthStyleOverride: p < 0.32 && impulse > 0.5 ? 'dog-muzzle-o' : 'dog-smile',
      showCheeksOverride: p < 0.75 ? true : null,
      extraOffsetY: miniHop,
      scaleX: 1 + wave * amp,
      scaleY: 1 - wave * amp,
      suppressAmbientVfx: true,
      anatomyStateOverride:
        p < 0.36 ? 'shiba-ears-twitch:beans-high:nose-gloss' : 'shiba-ears-perk:beans-high:nose-wag'
    }
  }

  if (state === 'dozing') {
    const slowBreath = 0.5 + 0.5 * Math.sin(elapsedMs / 500)
    const isHeavyBlink = elapsedMs % 2600 > 1750
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: isHeavyBlink ? 'blink' : 'disappointed',
      mouthStyleOverride: ctx.emotion === 'happy' ? 'dog-smile' : 'flat',
      scaleX: 1 + slowBreath * 0.03,
      scaleY: 1 - slowBreath * 0.03,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'shiba-ears-droop:beans-low:nose-gloss'
    }
  }

  if (state === 'dog_dream_run') {
    const deepBreath = 0.5 + 0.5 * Math.sin(elapsedMs / 640)
    // OPT-DOG-P4: Local alternating paw micro-twitch + dreamy bone particle instead of sliding whole body horizontally!
    const dreamBurst = elapsedMs % 3600 > 2900
    const pawPhaseA = Math.floor(elapsedMs / 110) % 2 === 0
    const isHappy = ctx.emotion === 'happy'
    const isSad = ctx.emotion === 'sad'
    const isAngry = ctx.emotion === 'angry'
    if (isSad) {
      ctx.spawnOnce('sad_nap_tear', { kind: 'tear', x: 18, y: 31 })
    }
    if (dreamBurst) {
      ctx.spawnOnce(`dream_bone_${Math.floor(elapsedMs / 3600)}`, { kind: 'bone', x: 10, y: 16 })
    }
    return {
      ...neutral,
      bodyFrameOverride: 'sleep',
      eyeStyleOverride: 'blink',
      browStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : null,
      mouthStyleOverride: isHappy ? 'dog-smile' : deepBreath > 0.65 ? 'dog-muzzle-o' : 'flat',
      showCheeksOverride: isHappy ? true : null,
      extraOffsetX: 0,
      scaleX: 1 + deepBreath * 0.042,
      scaleY: 1 - deepBreath * 0.042,
      suppressAmbientVfx: true,
      anatomyStateOverride: dreamBurst
        ? pawPhaseA
          ? 'shiba-ears-droop-twitch:beans-low:nose-gloss:dream-paw-a'
          : 'shiba-ears-droop:beans-low:nose-gloss:dream-paw-b'
        : 'shiba-ears-droop:beans-low:nose-gloss'
    }
  }

  if (state === 'startled_wake') {
    const p = Math.min(1, elapsedMs / 440)
    const hop = Math.sin(p * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: p < 0.6 ? 'error-wide' : 'happy',
      mouthStyleOverride: 'dog-muzzle-o',
      extraOffsetY: -Math.round(hop * 3),
      scaleX: 1 - hop * 0.07,
      scaleY: 1 + hop * 0.09,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'shiba-ears-perk:beans-high:nose-gloss'
    }
  }

  return neutral
}

function buildDogSleepMicroAction(
  sleepState: SpeciesIdleStateId,
  microAction: ActiveMicroAction,
  elapsedMs: number
): SpeciesBehaviorOverlay {
  const base = createNeutralSpeciesOverlay(sleepState)
  const isNap = sleepState === 'dog_dream_run'
  const beat = Math.floor(elapsedMs / 280) % 2 === 0

  if (microAction === 'nod') {
    return {
      ...base,
      bodyFrameOverride: isNap ? 'sleep' : 'normal_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'dog-smile',
      showCheeksOverride: true,
      extraOffsetY: beat ? 1 : 0,
      scaleX: 1.02,
      scaleY: 0.98,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'shiba-ears-twitch:beans-lift:nose-gloss'
    }
  }

  // 'peek'
  return {
    ...base,
    bodyFrameOverride: isNap ? 'sleep' : 'normal_0',
    eyeStyleOverride: 'glance-up',
    mouthStyleOverride: 'dog-smile',
    pupilOffsetX: beat ? 1 : -1,
    suppressAmbientVfx: true,
    overrideBaseOffset: true,
    anatomyStateOverride: 'shiba-ears-tilt:beans-tilt:nose-sniff'
  }
}

function buildDogMicroReaction(
  microAction: ActiveMicroAction,
  elapsedMs: number,
  ctx: OverlayBuildContext
): SpeciesBehaviorOverlay {
  const base = createNeutralSpeciesOverlay('micro_reaction')
  const beat = Math.floor(elapsedMs / 220) % 2 === 0

  if (microAction === 'cheer') {
    ctx.spawnOnce('react_cheer', { kind: 'sparkle', x: 46, y: 10 })
    return {
      ...base,
      bodyFrameOverride: beat ? 'happy_1' : 'special_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: beat ? 'tongue' : 'dog-pant',
      showCheeksOverride: true,
      extraOffsetY: beat ? -3 : 0,
      scaleX: beat ? 0.94 : 1.05,
      scaleY: beat ? 1.07 : 0.95,
      overrideBaseOffset: true,
      anatomyStateOverride: 'shiba-ears-perk:beans-high:nose-wag'
    }
  }

  if (microAction === 'nod') {
    return {
      ...base,
      bodyFrameOverride: beat ? 'happy_0' : 'normal_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'dog-smile',
      showCheeksOverride: true,
      extraOffsetY: beat ? 1 : -1,
      overrideBaseOffset: true,
      anatomyStateOverride: 'shiba-ears-perk:beans-lift:nose-gloss'
    }
  }

  if (microAction === 'peek') {
    return {
      ...base,
      bodyFrameOverride: 'special_0',
      eyeStyleOverride: 'glance-up',
      mouthStyleOverride: 'dog-muzzle-o',
      extraOffsetX: beat ? 1 : -1,
      pupilOffsetX: beat ? 1 : -1,
      overrideBaseOffset: true,
      anatomyStateOverride: 'shiba-ears-tilt:beans-tilt:nose-sniff'
    }
  }

  // 'sigh'
  return {
    ...base,
    bodyFrameOverride: 'disappointed',
    eyeStyleOverride: 'disappointed',
    browStyleOverride: 'sad',
    mouthStyleOverride: 'flat',
    extraOffsetY: 1,
    scaleX: 1.04,
    scaleY: 0.96,
    overrideBaseOffset: true,
    anatomyStateOverride: 'shiba-ears-droop:beans-low:nose-gloss'
  }
}

export const dogProfile: SpeciesProfile = {
  style: 'dog',
  manifest: getPixelPetManifest('dog'),
  gesture: getSpeciesGestureProfile('dog'),
  motion: {
    breathCycleMs: 1550,
    happyBreathCycleMs: 1100,
    inhaleRatio: 0.35,
    holdRatio: 0.1,
    breathAmp: 0.03,
    volumeConservingBreath: false,
    blinkIntervalRangeMs: [2000, 4800],
    blinkDurationMs: 100,
    doubleBlinkProbability: 0.32,
    gazeDeadzoneX: 0.18,
    gazeDeadzoneY: 0.24,
    gazeFilterTauMs: 0,
    fullHeadGazeFollow: true,
    headpatHeartIntervalMs: 220,
    yawnDurationMs: 2000,
    miniStretchDurationMs: 1650,
    circadian: {
      morningMultiplier: 1.6,
      afternoonMultiplier: 1.0,
      lateNightMultiplier: 0.55,
      deepNightMultiplier: 0.55
    },
    boltzmannTemperature: 0.45,
    boltzmannCutoffDelta: 0.55,
    dragDangleSwayBlendMs: 90,
    dragDangleMaxSwayPx: 2.5,
    floorRestitution: 0.52,
    wallRestitution: 0.62,
    ceilingRestitution: 0.4,
    gravityPreviewAccel: 220,
    landSettleDurationMs: 380,
    landOscillationHalfCycles: 2.0
  },
  roles: {
    base: 'base_eager',
    look: 'look_full_head',
    drag: 'drag_paddle',
    headpat: 'headpat_lean_in',
    poke: 'poke_play_bow',
    pokeAngry: 'poke_flustered',
    doze: 'dozing',
    nap: 'dog_dream_run',
    specialA: 'dog_head_tilt_curious',
    specialB: 'dog_happy_panting',
    postAngryCooldown: null,
    postImpactSettle: null,
    powerWakeAction: 'yawn'
  },
  stateSet: new Set(DOG_STATES),
  exclusiveStates: new Set(DOG_EXCLUSIVE_STATES),
  stateDurationsMs: DOG_DURATIONS_MS,
  computeIdleUtilities(context: IdleUtilityContext) {
    const h = ((Math.floor(context.hour) % 24) + 24) % 24
    const isMorning = h >= 6 && h <= 10
    const isLateNight = h >= 23 || h <= 5
    const rhythm = context.workRhythm?.enabled ? context.workRhythm.state : null
    const sedentaryDue = Boolean(
      context.workRhythm?.enabled && context.workRhythm.sedentaryReminderDue
    )
    const suppressBegForFocus = rhythm === 'focused' && !sedentaryDue
    const canBeg =
      !isLateNight &&
      !suppressBegForFocus &&
      context.inactivityMs >= 45_000 &&
      context.attentionBegCooldownMs <= 0
    const canZoomies = !isLateNight && context.emotion === 'happy'
    const activePepBoost = rhythm === 'active' ? 0.1 : 0
    const focusedCuriousBoost = rhythm === 'focused' ? 0.24 : 0
    const idleSleepBoost = rhythm === 'idle' ? 0.24 : 0
    const stretchReminderBoost = sedentaryDue ? 0.36 : 0

    return [
      {
        state: 'dog_happy_panting',
        utility: clamp01(
          (isLateNight ? 0.26 : isMorning ? 0.98 : 0.96) +
            activePepBoost -
            (rhythm === 'idle' ? 0.16 : 0)
        )
      },
      {
        state: 'dog_attention_beg',
        utility: canBeg ? 0.96 : 0
      },
      {
        state: 'dog_spin_zoomies',
        utility: canZoomies ? clamp01(0.72 + context.affinity * 0.2) : 0
      },
      {
        state: 'dog_head_tilt_curious',
        utility: clamp01((isLateNight ? 0.44 : isMorning ? 0.58 : 0.62) + focusedCuriousBoost)
      },
      {
        state: 'look_full_head',
        utility: clamp01((isLateNight ? 0.26 : 0.48) + activePepBoost)
      },
      {
        state: 'mini_stretch',
        utility: clamp01(
          (isMorning ? 0.78 : isLateNight ? 0.56 : 0.46) +
            idleSleepBoost * 0.6 +
            stretchReminderBoost
        )
      },
      {
        state: 'yawn',
        utility: clamp01((isLateNight ? 0.96 : isMorning ? 0.22 : 0.28) + idleSleepBoost)
      }
    ]
  },
  buildStateOverlay: buildDogOverlay,
  buildSleepMicroActionOverlay: buildDogSleepMicroAction,
  buildMicroReactionOverlay: buildDogMicroReaction,
  spawnHeadpatParticles({ rng }, spawn) {
    const jitterX = Math.round((rng() - 0.5) * 22)
    spawn({
      kind: 'heart',
      x: 28 + jitterX,
      y: 8,
      phase: rng() * Math.PI * 2
    })
    spawn({
      kind: 'heart',
      x: 34 - Math.round(jitterX * 0.5),
      y: 12,
      phase: rng() * Math.PI * 2
    })
  },
  spawnPokeParticles(isAngry, spawn) {
    spawn({
      kind: 'sparkle',
      x: isAngry ? 46 : 44,
      y: isAngry ? 14 : 12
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
        spawn({ kind: 'sparkle', x: wallX, y: 38 })
      }
      return
    }
    spawn({ kind: 'sparkle', x: 14, y: 50 })
    spawn({ kind: 'sparkle', x: 46, y: 50 })
  },
  spawnNapExtraParticle(_rng, spawn) {
    spawn({ kind: 'bone', x: 10, y: 16 })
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
