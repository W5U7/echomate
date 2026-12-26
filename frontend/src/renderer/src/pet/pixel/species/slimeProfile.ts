import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'

import { resolvePixelPetFramePlan } from '../pixelPetAnimation'
import { drawSpeciesAnatomyLayer } from '../pixelPetExpressionPrimitives'
import { getSpeciesGestureProfile } from '../speciesGestureProfile'
import {
  clamp01,
  createNeutralSpeciesOverlay,
  easeInOut,
  type ActiveMicroAction,
  type IdleUtilityContext,
  type OverlayBuildContext,
  type SlimeIdleStateId,
  type SpeciesBehaviorOverlay,
  type SpeciesIdleStateId,
  type SpeciesProfile
} from './speciesProfile'

const SLIME_STATES: readonly SlimeIdleStateId[] = [
  'base_jiggle',
  'look_core_drift',
  'yawn',
  'mini_stretch',
  'startled_wake',
  'drag_teardrop_stretch',
  'drop_bounce',
  'physics_fall',
  'physics_bounce',
  'physics_land',
  'gravity_preview',
  'headpat_ripple',
  'poke_squish_boing',
  'poke_pancake_burst',
  'micro_reaction',
  'slime_crown_slip_recover',
  'slime_belly_star_pop',
  'slime_doze_puddle',
  'slime_nap_puddle',
  'slime_jiggle_settle',
  'slime_bubble_split_preview'
]

const SLIME_EXCLUSIVE_STATES: readonly SlimeIdleStateId[] = [
  'slime_crown_slip_recover',
  'slime_belly_star_pop',
  'slime_doze_puddle',
  'slime_nap_puddle',
  'slime_jiggle_settle',
  'slime_bubble_split_preview'
]

const SLIME_DURATIONS_MS: Readonly<Partial<Record<SpeciesIdleStateId, number>>> = {
  look_core_drift: 2300,
  yawn: 1900,
  mini_stretch: 1800,
  slime_crown_slip_recover: 2400,
  slime_belly_star_pop: 2500,
  slime_bubble_split_preview: 2200,
  slime_jiggle_settle: 480,
  startled_wake: 440,
  headpat_ripple: 1350,
  poke_squish_boing: 600,
  poke_pancake_burst: 1350,
  drop_bounce: 380,
  physics_bounce: 200,
  physics_land: 520
}

function buildSlimeBaseOverlay(ctx: OverlayBuildContext): SpeciesBehaviorOverlay {
  const cycleMs = ctx.emotion === 'happy' ? 1350 : 1650
  const theta = ((ctx.breathElapsedMs % cycleMs) / cycleMs) * Math.PI * 2
  // Volume-conserving fundamental + 2nd harmonic jelly standing wave
  const wave = Math.sin(theta) * 0.78 + Math.sin(theta * 2) * 0.22
  const scaleAmp = 0.052
  const applyBreathScale = ctx.emotion === 'calm' || ctx.emotion === 'happy'
  const scaleY = applyBreathScale ? 1 + wave * scaleAmp : 1
  const scaleX = applyBreathScale ? 1 / scaleY : 1
  const bodyFrameOverride = ctx.emotion === 'calm' ? (wave > 0.2 ? 'normal_1' : 'normal_0') : null

  const sideCling =
    ctx.perchSurface === 'window-side-left' || ctx.perchSurface === 'window-side-right'
  const clingOffsetX =
    ctx.perchSurface === 'window-side-left' ? 2 : ctx.perchSurface === 'window-side-right' ? -2 : 0
  const effectiveScaleX = sideCling ? scaleX * 0.92 : scaleX
  const effectiveScaleY = sideCling ? scaleY * 1.06 : scaleY

  const sideClingAnatomyState = !sideCling
    ? null
    : ctx.emotion === 'angry'
      ? 'crown-bob:core-pulse'
      : ctx.emotion === 'sad'
        ? 'crown-low:core-sink'
        : ctx.emotion === 'disappointed'
          ? 'crown-tilt:core-sink'
          : 'crown-bob:core-glow'

  return {
    ...createNeutralSpeciesOverlay('base_jiggle'),
    bodyFrameOverride,
    eyeStyleOverride: ctx.isBlinking ? 'blink' : null,
    // Viscous lag gaze is filtered in SpeciesStateMachine (tau = 120ms); hugs side edge when clinging
    pupilOffsetX: ctx.hasCursorLook && !ctx.isBlinking ? ctx.cursorLookX : 0,
    pupilOffsetY: ctx.hasCursorLook && !ctx.isBlinking ? ctx.cursorLookY : 0,
    extraOffsetX: clingOffsetX,
    scaleX: effectiveScaleX,
    scaleY: effectiveScaleY,
    ...(sideClingAnatomyState ? { anatomyStateOverride: sideClingAnatomyState } : {})
  }
}

function buildSlimeOverlay(
  state: SpeciesIdleStateId,
  elapsedMs: number,
  ctx: OverlayBuildContext
): SpeciesBehaviorOverlay {
  const neutral = createNeutralSpeciesOverlay(state)

  if (state === 'base_jiggle') {
    return buildSlimeBaseOverlay(ctx)
  }

  if (state === 'look_core_drift') {
    const first = ctx.lookAroundFirstDir
    const second = (first * -1) as -1 | 1
    let driftX = 0
    if (elapsedMs >= 240 && elapsedMs < 1050) driftX = first
    else if (elapsedMs >= 1300 && elapsedMs < 2050) driftX = second
    const ripple = Math.sin(elapsedMs / 240) * 0.03
    return {
      ...neutral,
      bodyFrameOverride: driftX !== 0 ? 'normal_1' : 'normal_0',
      eyeStyleOverride: ctx.isBlinking ? 'blink' : 'normal',
      mouthStyleOverride: 'slime-o-jelly',
      pupilOffsetX: driftX,
      scaleX: 1 + ripple,
      scaleY: 1 - ripple
    }
  }

  if (state === 'yawn') {
    // Slime yawn (1900ms): balloon-like vertical inhale (scaleY >= 1.14) -> pops a rising bubble (NO tear!) -> jiggle settle
    if (elapsedMs >= 900) {
      ctx.spawnOnce('yawn_bubble', { kind: 'bubble', x: 30, y: 24 })
    }
    if (elapsedMs < 950) {
      const inhale = easeInOut(elapsedMs / 950)
      const sy = 1 + inhale * 0.15
      return {
        ...neutral,
        bodyFrameOverride: elapsedMs < 450 ? 'normal_0' : 'action_1',
        eyeStyleOverride: ctx.emotion === 'angry' ? 'angry' : 'disappointed',
        mouthStyleOverride: 'slime-o-jelly',
        scaleX: 1 / sy,
        scaleY: sy,
        overrideBaseOffset: true,
        anatomyStateOverride: 'crown-bob:core-float'
      }
    }
    if (elapsedMs < 1400) {
      const pop = Math.sin(((elapsedMs - 950) / 450) * Math.PI)
      return {
        ...neutral,
        bodyFrameOverride: 'happy_1',
        eyeStyleOverride: 'happy',
        mouthStyleOverride: 'slime-o-jelly',
        scaleX: 1 + pop * 0.11,
        scaleY: 1 - pop * 0.1,
        overrideBaseOffset: true
      }
    }
    const settle =
      Math.sin(((elapsedMs - 1400) / 500) * Math.PI * 2) *
      Math.exp(-((elapsedMs - 1400) / 500) * 2.5)
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      eyeStyleOverride: ctx.emotion === 'sad' ? 'sad' : 'normal',
      mouthStyleOverride: ctx.emotion === 'angry' ? 'slime-wavy' : 'slime-o-jelly',
      scaleX: 1 + settle * 0.06,
      scaleY: 1 - settle * 0.06,
      overrideBaseOffset: true
    }
  }

  if (state === 'mini_stretch') {
    // Pure volume-preserving pancake stretch (1.20 / 0.82) -> tall column (0.85 / 1.18) -> gel wobble
    const isAngry = ctx.emotion === 'angry'
    const isSad = ctx.emotion === 'sad'
    if (elapsedMs < 620) {
      const p = easeInOut(elapsedMs / 620)
      return {
        ...neutral,
        bodyFrameOverride: 'happy_1',
        eyeStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : 'blink',
        mouthStyleOverride: isAngry || isSad ? 'slime-wavy' : 'slime-o-jelly',
        scaleX: 1 + p * 0.2,
        scaleY: 1 - p * 0.18,
        overrideBaseOffset: true
      }
    }
    if (elapsedMs < 1340) {
      const p = Math.sin(((elapsedMs - 620) / 720) * Math.PI)
      return {
        ...neutral,
        bodyFrameOverride: 'happy_0',
        eyeStyleOverride: isAngry ? 'angry' : isSad ? 'sad' : 'happy',
        mouthStyleOverride: isAngry || isSad ? 'slime-wavy' : 'slime-grin',
        showCheeksOverride: !isAngry,
        scaleX: 1 - p * 0.15,
        scaleY: 1 + p * 0.18,
        overrideBaseOffset: true
      }
    }
    const q = (elapsedMs - 1340) / 460
    const wobble = Math.sin(q * Math.PI * 2) * (1 - Math.min(1, q))
    return {
      ...neutral,
      bodyFrameOverride: 'normal_0',
      mouthStyleOverride: isAngry ? 'slime-wavy' : 'slime-o-jelly',
      scaleX: 1 + wobble * 0.07,
      scaleY: 1 - wobble * 0.07,
      overrideBaseOffset: true
    }
  }

  if (state === 'slime_crown_slip_recover') {
    if (elapsedMs < 1150) {
      return {
        ...neutral,
        bodyFrameOverride: 'special_0',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'slime-o-jelly',
        pupilOffsetX: 1,
        pupilOffsetY: -1,
        scaleX: 1.05,
        scaleY: 0.95,
        suppressAmbientVfx: true,
        overrideBaseOffset: true,
        anatomyStateOverride: 'crown-slip:core-float'
      }
    }
    if (elapsedMs < 1450) {
      return {
        ...neutral,
        bodyFrameOverride: 'happy_1',
        eyeStyleOverride: 'blink',
        mouthStyleOverride: 'slime-wavy',
        scaleX: 1.15,
        scaleY: 0.84,
        suppressAmbientVfx: true,
        overrideBaseOffset: true,
        anatomyStateOverride: 'crown-slip:core-pulse'
      }
    }
    ctx.spawnOnce('crown_pop_fx', { kind: 'sparkle', x: 29, y: 8 })
    ctx.spawnOnce('crown_pop_bubble', { kind: 'bubble', x: 42, y: 20 })
    const hop = elapsedMs < 2000 ? Math.sin(((elapsedMs - 1450) / 550) * Math.PI) : 0
    return {
      ...neutral,
      bodyFrameOverride: elapsedMs < 2000 ? 'happy_0' : 'normal_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'slime-grin',
      showCheeksOverride: true,
      extraOffsetY: -Math.round(hop * 3),
      scaleX: 1 - hop * 0.08,
      scaleY: 1 + hop * 0.12,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'crown-bob:core-droplets'
    }
  }

  if (state === 'slime_belly_star_pop') {
    const wobble = Math.sin(elapsedMs / 180)
    if (elapsedMs < 1550) {
      return {
        ...neutral,
        bodyFrameOverride: 'special_1',
        eyeStyleOverride: 'happy',
        mouthStyleOverride: 'slime-grin',
        showCheeksOverride: true,
        scaleX: 1 + wobble * 0.04,
        scaleY: 1 - wobble * 0.04,
        suppressAmbientVfx: true,
        overrideBaseOffset: true,
        anatomyStateOverride: 'crown-bob:core-spark'
      }
    }
    ctx.spawnOnce('belly_star', { kind: 'star', x: 38, y: 20 })
    ctx.spawnOnce('belly_bubble', { kind: 'bubble', x: 20, y: 22 })
    const pop = Math.sin(Math.min(1, (elapsedMs - 1550) / 950) * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: elapsedMs < 2050 ? 'happy_0' : 'normal_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'slime-o-jelly',
      showCheeksOverride: true,
      scaleX: 1 - pop * 0.06,
      scaleY: 1 + pop * 0.09,
      suppressAmbientVfx: true,
      overrideBaseOffset: true,
      anatomyStateOverride: 'crown-bob:core-droplets'
    }
  }

  if (state === 'slime_bubble_split_preview') {
    // OPT-SLIME-P4: True budding twin-core separation + orbiting mini gel sub-droplets (0 particles at t=0 entry!)
    const pulse = Math.sin(elapsedMs / 170)
    const beat = Math.floor(elapsedMs / 280) % 2 === 0
    if (elapsedMs >= 450) {
      ctx.spawnOnce('split_drop_l', {
        kind: 'gel_drop',
        x: 13,
        y: 36,
        vx: -4.2,
        vy: -9.5,
        maxAgeMs: 650
      })
      ctx.spawnOnce('split_drop_r', {
        kind: 'gel_drop',
        x: 49,
        y: 36,
        vx: 4.2,
        vy: -9.5,
        maxAgeMs: 650
      })
    }
    return {
      ...neutral,
      bodyFrameOverride: beat ? 'happy_0' : 'happy_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'slime-grin',
      showCheeksOverride: true,
      scaleX: 1.04 + pulse * 0.06,
      scaleY: 0.96 - pulse * 0.06,
      suppressAmbientVfx: false,
      overrideBaseOffset: true,
      anatomyStateOverride: beat ? 'crown-bob:core-split-a' : 'crown-bob:core-split-b'
    }
  }

  if (state === 'slime_jiggle_settle') {
    // Viscoelastic damped aftershock closed-loop driven by flight & wall-bonk collision impulse (480..620ms)
    const settleDur = Math.max(480, ctx.physicsSettleDurationMs)
    const p = Math.min(1, elapsedMs / settleDur)
    const impulse = ctx.physicsImpulseNormalized
    const wallRatio = clamp01(ctx.physicsWallImpulseSpeed / 950)
    const hasWallShear = ctx.physicsWallSide !== 0 && wallRatio > 0.15
    if (wallRatio >= 0.5 && p >= 0.12) {
      ctx.spawnOnce('wall_settle_gel', {
        kind: 'gel_drop',
        x: ctx.physicsWallSide < 0 ? 16 : 46,
        y: 34,
        vx: -ctx.physicsWallSide * 4,
        vy: -9
      })
    }
    const wave = Math.sin(p * Math.PI * 3.2) * Math.exp(-p * 3.0)
    const amp = 0.09 + impulse * 0.1
    const shearOffsetX = hasWallShear
      ? Math.round(
          Math.sin(p * Math.PI * 2.5) * Math.exp(-p * 3.2) * -ctx.physicsWallSide * (1 + wallRatio)
        )
      : 0
    return {
      ...neutral,
      bodyFrameOverride:
        p < 0.28 && impulse >= 0.55 ? 'action_0' : p < 0.48 ? 'normal_1' : 'normal_0',
      eyeStyleOverride: p < 0.25 ? 'blink' : 'normal',
      mouthStyleOverride: p < 0.45 + wallRatio * 0.15 ? 'slime-wavy' : 'slime-o-jelly',
      extraOffsetX: shearOffsetX,
      scaleX: 1 + wave * amp,
      scaleY: 1 - wave * (amp * 0.92),
      suppressAmbientVfx: true,
      anatomyStateOverride:
        wallRatio >= 0.45 && p < 0.45 ? 'crown-slip:core-jitter' : 'crown-bob:core-float'
    }
  }

  if (state === 'headpat_ripple') {
    const wobble = Math.sin(elapsedMs / 125)
    return {
      ...neutral,
      bodyFrameOverride: 'happy_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'slime-grin',
      showCheeksOverride: true,
      extraOffsetY: 1,
      scaleX: 1.09 + wobble * 0.04,
      scaleY: 0.91 - wobble * 0.04,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'crown-bob:core-droplets'
    }
  }

  if (state === 'poke_squish_boing') {
    const p = Math.min(1, elapsedMs / 600)
    if (p < 0.36) {
      const sq = easeInOut(p / 0.36)
      return {
        ...neutral,
        bodyFrameOverride: 'happy_1',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'slime-wavy',
        scaleX: 1 + sq * 0.18,
        scaleY: 1 - sq * 0.18,
        suppressAmbientVfx: true
      }
    }
    const rebound = Math.sin(((p - 0.36) / 0.64) * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: p < 0.7 ? 'normal' : 'happy',
      mouthStyleOverride: 'slime-grin',
      extraOffsetY: -Math.round(rebound * 2),
      scaleX: 1 - rebound * 0.09,
      scaleY: 1 + rebound * 0.11,
      suppressAmbientVfx: true
    }
  }

  if (state === 'poke_pancake_burst') {
    const p = Math.min(1, elapsedMs / 1350)
    if (p < 0.36) {
      return {
        ...neutral,
        bodyFrameOverride: 'action_0',
        eyeStyleOverride: 'error-x',
        mouthStyleOverride: 'slime-wavy',
        scaleX: 1.22,
        scaleY: 0.72,
        suppressAmbientVfx: true,
        anatomyStateOverride: 'crown-low:core-pulse'
      }
    }
    if (p < 0.75) {
      ctx.spawnOnce('burst_gel', { kind: 'gel_drop', x: 18, y: 26, vx: -5, vy: -14 })
      ctx.spawnOnce('burst_bubble', { kind: 'bubble', x: 44, y: 24 })
      const hop = Math.sin(((p - 0.36) / 0.39) * Math.PI)
      return {
        ...neutral,
        bodyFrameOverride: 'happy_0',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'talk-open',
        extraOffsetY: -Math.round(hop * 4),
        scaleX: 1 - hop * 0.12,
        scaleY: 1 + hop * 0.16,
        suppressAmbientVfx: true,
        anatomyStateOverride: 'crown-pop:core-pulse'
      }
    }
    const settle = Math.sin(((p - 0.75) / 0.25) * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'happy_1',
      eyeStyleOverride: 'angry',
      browStyleOverride: 'angry',
      mouthStyleOverride: 'slime-wavy',
      scaleX: 1 + settle * 0.09,
      scaleY: 1 - settle * 0.08,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'crown-slip:core-pulse'
    }
  }

  if (state === 'drag_teardrop_stretch') {
    // Gravity teardrop elongation (native action_1 teardrop + scaleY: 1.18+) with viscous lagging sway
    const swing = Math.sin(elapsedMs / 160) * 1.0
    const velocityBoost = Math.min(0.03, Math.abs(ctx.dragVelocityX) * 0.0008)
    return {
      ...neutral,
      bodyFrameOverride: 'action_1',
      eyeStyleOverride: 'error-wide',
      mouthStyleOverride: 'slime-o-jelly',
      extraOffsetX: Math.round(ctx.dragSwayX + swing),
      extraOffsetY: -2,
      scaleX: 0.84 - velocityBoost * 0.5,
      scaleY: 1.18 + velocityBoost,
      suppressAmbientVfx: true,
      suppressReactionVfx: true,
      anatomyStateOverride: 'crown-slip:core-float'
    }
  }

  if (state === 'drop_bounce') {
    const p = Math.min(1, elapsedMs / 380)
    const wave = Math.sin(p * Math.PI * 2.5) * Math.exp(-p * 2.8)
    return {
      ...neutral,
      bodyFrameOverride: p < 0.4 ? 'action_0' : 'normal_0',
      eyeStyleOverride: p < 0.35 ? 'blink' : 'happy',
      mouthStyleOverride: p < 0.4 ? 'slime-wavy' : 'slime-grin',
      scaleX: 1 + wave * 0.2,
      scaleY: 1 - wave * 0.18,
      suppressAmbientVfx: true
    }
  }

  if (state === 'physics_fall') {
    if (ctx.physicsOnFloorSlide) {
      const glideDir = ctx.physicsVx > 0 ? 1 : ctx.physicsVx < 0 ? -1 : 0
      const ripple = Math.sin(elapsedMs / 85) * 0.03
      return {
        ...neutral,
        bodyFrameOverride: 'normal_1',
        eyeStyleOverride: 'normal',
        mouthStyleOverride: 'slime-wavy',
        pupilOffsetX: glideDir,
        extraOffsetX: glideDir,
        scaleX: 1.09 + ripple,
        scaleY: 0.91 - ripple,
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'crown-slip:core-jitter'
      }
    }
    const speedRatio = Math.min(1, Math.abs(ctx.physicsVy) / 1100)
    const stretch = 0.07 + speedRatio * 0.12
    return {
      ...neutral,
      bodyFrameOverride: 'action_1',
      eyeStyleOverride: 'error-wide',
      mouthStyleOverride: 'slime-o-jelly',
      pupilOffsetX: Math.abs(ctx.physicsVx) < 90 ? 0 : ctx.physicsVx > 0 ? 1 : -1,
      pupilOffsetY: ctx.physicsVy < -140 ? -1 : 1,
      extraOffsetX: Math.max(-2, Math.min(2, Math.round(ctx.physicsVx / 480))),
      scaleX: 1 - stretch * 0.72,
      scaleY: 1 + stretch,
      suppressAmbientVfx: true,
      suppressReactionVfx: true,
      anatomyStateOverride: 'crown-slip:core-float'
    }
  }

  if (state === 'physics_bounce') {
    const p = Math.min(1, elapsedMs / 200)
    const pulse = Math.sin(p * Math.PI)
    const strength = Math.min(1, Math.max(0.35, ctx.physicsImpactSpeed / 920))
    if (ctx.physicsImpactKind === 'ceiling') {
      const amp = strength * 0.2
      return {
        ...neutral,
        bodyFrameOverride: 'action_0',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'slime-wavy',
        extraOffsetY: -1,
        scaleX: 1 + pulse * amp,
        scaleY: 1 - pulse * amp,
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'crown-low:core-jitter'
      }
    }
    if (ctx.physicsImpactKind === 'wall') {
      const amp = strength * 0.18
      const wallPush =
        ctx.physicsWallSide !== 0 ? ctx.physicsWallSide * 2 : ctx.physicsVx >= 0 ? -2 : 2
      return {
        ...neutral,
        bodyFrameOverride: 'action_1',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'slime-wavy',
        extraOffsetX: wallPush,
        scaleX: 1 - pulse * amp,
        scaleY: 1 + pulse * (amp * 0.45),
        suppressAmbientVfx: true,
        suppressReactionVfx: true,
        anatomyStateOverride: 'crown-slip:core-jitter'
      }
    }
    const amp = strength * 0.25
    return {
      ...neutral,
      bodyFrameOverride: 'action_0',
      eyeStyleOverride: strength > 0.68 ? 'blink' : 'happy',
      mouthStyleOverride: 'slime-wavy',
      scaleX: 1 + pulse * amp,
      scaleY: 1 - pulse * amp,
      suppressAmbientVfx: true,
      suppressReactionVfx: true,
      anatomyStateOverride: 'crown-low:core-pulse'
    }
  }

  if (state === 'physics_land') {
    // 3.2 half-cycle damped standing wave oscillation (520ms) coupled with wall & floor impact impulse
    const p = Math.min(1, elapsedMs / 520)
    const impulse = ctx.physicsImpulseNormalized
    const wallRatio = clamp01(ctx.physicsWallImpulseSpeed / 950)
    const wave = Math.sin(p * Math.PI * 3.2) * Math.exp(-p * 3.2)
    const amp = 0.11 + impulse * 0.11
    const shearX =
      ctx.physicsWallSide !== 0 && wallRatio > 0.15
        ? Math.round(Math.sin(p * Math.PI * 2.2) * Math.exp(-p * 3.0) * -ctx.physicsWallSide * 2)
        : 0
    return {
      ...neutral,
      bodyFrameOverride: p < 0.35 ? 'action_0' : 'normal_0',
      eyeStyleOverride: p < 0.3 ? 'blink' : p < 0.72 ? 'happy' : 'normal',
      mouthStyleOverride: p < 0.35 && impulse > 0.5 ? 'slime-wavy' : 'slime-grin',
      showCheeksOverride: p < 0.72 ? true : null,
      extraOffsetX: shearX,
      scaleX: 1 + wave * amp,
      scaleY: 1 - wave * (amp * 0.94),
      suppressAmbientVfx: true,
      anatomyStateOverride:
        p < 0.35 && wallRatio >= 0.4 ? 'crown-slip:core-jitter' : 'crown-bob:core-droplets'
    }
  }

  if (state === 'slime_doze_puddle') {
    // Shallow drowsy puddle (40ms calm pacing, distinct from awake disappointed & 65ms nap puddle)
    const slowOoze = 0.5 + 0.5 * Math.sin(elapsedMs / 580)
    const isHeavyBlink = elapsedMs % 2700 > 1800
    return {
      ...neutral,
      bodyFrameOverride: 'normal_1',
      eyeStyleOverride: isHeavyBlink ? 'blink' : 'disappointed',
      mouthStyleOverride: ctx.emotion === 'happy' ? 'slime-grin' : 'slime-o-jelly',
      scaleX: 1.1 + slowOoze * 0.04,
      scaleY: 0.88 - slowOoze * 0.03,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'crown-low:core-sink'
    }
  }

  if (state === 'slime_nap_puddle') {
    // Deep flat melted puddle (~30% reduced height, 65ms deep nap pacing)
    const deepOoze = 0.5 + 0.5 * Math.sin(elapsedMs / 720)
    const isHappy = ctx.emotion === 'happy'
    const isSad = ctx.emotion === 'sad'
    const isAngry = ctx.emotion === 'angry'
    if (isSad) {
      ctx.spawnOnce('sad_nap_bubble', { kind: 'bubble', x: 20, y: 34 })
    }
    return {
      ...neutral,
      bodyFrameOverride: 'sleep',
      eyeStyleOverride: 'blink',
      browStyleOverride: isAngry ? 'angry' : null,
      mouthStyleOverride: isHappy
        ? 'slime-grin'
        : isAngry || isSad
          ? 'slime-wavy'
          : deepOoze > 0.65
            ? 'slime-o-jelly'
            : 'flat',
      showCheeksOverride: isHappy ? true : null,
      scaleX: 1.2 + deepOoze * 0.04,
      scaleY: 0.72 - deepOoze * 0.02,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'crown-low:core-sink'
    }
  }

  if (state === 'startled_wake') {
    const p = Math.min(1, elapsedMs / 440)
    const hop = Math.sin(p * Math.PI)
    return {
      ...neutral,
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: p < 0.6 ? 'error-wide' : 'normal',
      mouthStyleOverride: 'slime-o-jelly',
      extraOffsetY: -Math.round(hop * 3),
      scaleX: 1 - hop * 0.1,
      scaleY: 1 + hop * 0.13,
      suppressAmbientVfx: true,
      anatomyStateOverride: 'crown-pop:core-pulse'
    }
  }

  return neutral
}

function buildSlimeSleepMicroAction(
  sleepState: SpeciesIdleStateId,
  microAction: ActiveMicroAction,
  elapsedMs: number,
  ctx: OverlayBuildContext
): SpeciesBehaviorOverlay {
  const base = createNeutralSpeciesOverlay(sleepState)
  const isNap = sleepState === 'slime_nap_puddle'
  ctx.spawnOnce(`sleep_react_${microAction}`, { kind: 'bubble', x: 34, y: 30 })
  const quiver = Math.sin(elapsedMs / 150) * 0.04
  return {
    ...base,
    bodyFrameOverride: isNap ? 'sleep' : 'normal_1',
    eyeStyleOverride: microAction === 'peek' ? 'glance-up' : 'happy',
    mouthStyleOverride: 'slime-o-jelly',
    scaleX: (isNap ? 1.18 : 1.1) + quiver,
    scaleY: (isNap ? 0.74 : 0.88) - quiver,
    suppressAmbientVfx: true,
    overrideBaseOffset: true,
    anatomyStateOverride: 'crown-tilt:core-float'
  }
}

function buildSlimeMicroReaction(
  microAction: ActiveMicroAction,
  elapsedMs: number,
  ctx: OverlayBuildContext
): SpeciesBehaviorOverlay {
  const base = createNeutralSpeciesOverlay('micro_reaction')
  const beat = Math.floor(elapsedMs / 240) % 2 === 0

  if (microAction === 'cheer') {
    ctx.spawnOnce('react_cheer_b', { kind: 'bubble', x: 42, y: 20 })
    ctx.spawnOnce('react_cheer_g', { kind: 'gel_drop', x: 20, y: 24, vx: -4, vy: -11 })
    return {
      ...base,
      bodyFrameOverride: beat ? 'happy_0' : 'happy_1',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'slime-grin',
      showCheeksOverride: true,
      extraOffsetY: beat ? -3 : 0,
      scaleX: beat ? 0.91 : 1.09,
      scaleY: beat ? 1.1 : 0.91,
      overrideBaseOffset: true,
      anatomyStateOverride: 'crown-bob:core-droplets'
    }
  }

  if (microAction === 'nod') {
    return {
      ...base,
      bodyFrameOverride: beat ? 'happy_1' : 'normal_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'slime-grin',
      scaleX: beat ? 1.07 : 0.96,
      scaleY: beat ? 0.93 : 1.05,
      overrideBaseOffset: true,
      anatomyStateOverride: 'crown-bob:core-float'
    }
  }

  if (microAction === 'peek') {
    return {
      ...base,
      bodyFrameOverride: 'normal_1',
      eyeStyleOverride: 'glance-up',
      mouthStyleOverride: 'slime-o-jelly',
      pupilOffsetX: beat ? 1 : -1,
      scaleX: 1.03,
      scaleY: 0.97,
      overrideBaseOffset: true,
      anatomyStateOverride: 'crown-tilt:core-spark'
    }
  }

  // 'sigh': slow deflating gel puddle
  return {
    ...base,
    bodyFrameOverride: 'disappointed',
    eyeStyleOverride: 'disappointed',
    mouthStyleOverride: 'slime-wavy',
    extraOffsetY: 1,
    scaleX: 1.12,
    scaleY: 0.86,
    overrideBaseOffset: true,
    anatomyStateOverride: 'crown-low:core-sink'
  }
}

export const slimeProfile: SpeciesProfile = {
  style: 'slime',
  manifest: getPixelPetManifest('slime'),
  gesture: getSpeciesGestureProfile('slime'),
  motion: {
    breathCycleMs: 1650,
    happyBreathCycleMs: 1350,
    inhaleRatio: 0.36,
    holdRatio: 0.14,
    breathAmp: 0.052,
    volumeConservingBreath: true,
    blinkIntervalRangeMs: [2800, 6500],
    blinkDurationMs: 90,
    doubleBlinkProbability: 0.1,
    gazeDeadzoneX: 0.22,
    gazeDeadzoneY: 0.26,
    gazeFilterTauMs: 120,
    fullHeadGazeFollow: false,
    headpatHeartIntervalMs: 320,
    yawnDurationMs: 1900,
    miniStretchDurationMs: 1800,
    circadian: {
      morningMultiplier: 1.0,
      afternoonMultiplier: 1.0,
      lateNightMultiplier: 1.0,
      deepNightMultiplier: 1.0
    },
    boltzmannTemperature: 0.75,
    boltzmannCutoffDelta: 0.55,
    dragDangleSwayBlendMs: 140,
    dragDangleMaxSwayPx: 3.5,
    floorRestitution: 0.72,
    wallRestitution: 0.8,
    ceilingRestitution: 0.54,
    gravityPreviewAccel: 195,
    landSettleDurationMs: 520,
    landOscillationHalfCycles: 3.2
  },
  roles: {
    base: 'base_jiggle',
    look: 'look_core_drift',
    drag: 'drag_teardrop_stretch',
    headpat: 'headpat_ripple',
    poke: 'poke_squish_boing',
    pokeAngry: 'poke_pancake_burst',
    doze: 'slime_doze_puddle',
    nap: 'slime_nap_puddle',
    specialA: 'slime_crown_slip_recover',
    specialB: 'slime_belly_star_pop',
    postAngryCooldown: null,
    postImpactSettle: 'slime_jiggle_settle',
    powerWakeAction: null
  },
  stateSet: new Set(SLIME_STATES),
  exclusiveStates: new Set(SLIME_EXCLUSIVE_STATES),
  stateDurationsMs: SLIME_DURATIONS_MS,
  computeIdleUtilities(context: IdleUtilityContext) {
    // Slime has zero circadian modulation; physical bounce energy & work rhythm bias jelly playfulness!
    const bounceBoost = context.recentBounceEnergy * 0.22
    const happyBoost = context.emotion === 'happy' ? 0.36 : 0
    const rhythm = context.workRhythm?.enabled ? context.workRhythm.state : null
    const focusedMeltBoost = rhythm === 'focused' ? 0.14 : 0
    const activePlayBoost = rhythm === 'active' ? 0.18 : 0
    const idleMeltBoost = rhythm === 'idle' ? 0.2 : 0

    return [
      { state: 'look_core_drift', utility: clamp01(0.9 + focusedMeltBoost * 0.4) },
      {
        state: 'slime_doze_puddle',
        utility: clamp01(0.86 + bounceBoost * 0.6 + focusedMeltBoost + idleMeltBoost)
      },
      { state: 'slime_belly_star_pop', utility: clamp01(0.72 + bounceBoost + activePlayBoost) },
      { state: 'slime_crown_slip_recover', utility: clamp01(0.64 + activePlayBoost) },
      { state: 'slime_bubble_split_preview', utility: clamp01(0.5 + happyBoost) },
      { state: 'yawn', utility: clamp01(0.58 + idleMeltBoost) },
      { state: 'mini_stretch', utility: 0.58 }
    ]
  },
  buildStateOverlay: buildSlimeOverlay,
  buildSleepMicroActionOverlay: buildSlimeSleepMicroAction,
  buildMicroReactionOverlay: buildSlimeMicroReaction,
  spawnHeadpatParticles({ rng }, spawn) {
    const jitterX = Math.round((rng() - 0.5) * 18)
    spawn({
      kind: 'bubble',
      x: 29 + jitterX,
      y: 22,
      phase: rng() * Math.PI * 2
    })
    spawn({
      kind: 'heart',
      x: 31 - Math.round(jitterX * 0.4),
      y: 18,
      phase: rng() * Math.PI * 2
    })
  },
  spawnPokeParticles(isAngry, spawn) {
    spawn({
      kind: 'bubble',
      x: isAngry ? 44 : 42,
      y: 24
    })
    spawn({
      kind: 'gel_drop',
      x: isAngry ? 20 : 24,
      y: 26,
      vx: isAngry ? -5 : 4,
      vy: isAngry ? -14 : -10
    })
  },
  spawnImpactParticles(kind, vxAfterImpact, spawn, impactSpeed = 0) {
    if (kind === 'ceiling') {
      spawn({ kind: 'bubble', x: 30, y: 18 })
      spawn({ kind: 'gel_drop', x: 34, y: 20, vx: 3, vy: 2 })
      return
    }
    if (kind === 'wall') {
      const sideX = vxAfterImpact >= 0 ? 10 : 50
      const dir = vxAfterImpact >= 0 ? 1 : -1
      spawn({ kind: 'bubble', x: sideX, y: 36 })
      spawn({ kind: 'gel_drop', x: sideX, y: 38, vx: dir * 5, vy: -11 })
      if (impactSpeed >= 650) {
        spawn({ kind: 'gel_drop', x: sideX, y: 46, vx: dir * 7, vy: -7 })
      }
      return
    }
    spawn({ kind: 'bubble', x: 14, y: 44 })
    spawn({ kind: 'gel_drop', x: 46, y: 42, vx: 4, vy: -12 })
  },
  spawnNapExtraParticle(_rng, spawn) {
    spawn({ kind: 'bubble', x: 14, y: 30 })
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
