import { describe, expect, it } from 'vitest'

import {
  PIXEL_PET_GRID_SIZE,
  getPixelPetManifest
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import { LIVE2D_EMOTIONS } from '@shared/live2dModelContract'
import { PIXEL_PET_STYLES, type PixelPetStyle } from '@shared/petRendererContract'

import { resolvePixelPetFramePlan } from './pixelPetAnimation'
import { clampPixelPetTransform, renderPixelPetToContext } from './pixelPetDraw'
import { MAX_PIXEL_PARTICLES } from './pixelPetParticles'
import { applyIdleOverlayToPlan } from './PixelPetRendererAdapter'
import {
  getSpeciesProfile,
  mapStateToSemanticBucket,
  sampleModifiedBoltzmann,
  type SemanticIdleBucket,
  type SpeciesIdleStateId
} from './species/registry'
import { SpeciesStateMachine } from './speciesStateMachine'

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function measureDozeThresholdMs(style: PixelPetStyle, hour: number): number {
  const fsm = new SpeciesStateMachine(style, {
    rng: () => 0.5,
    dozeAfterMs: 10_000,
    napAfterMs: 20_000
  })
  const dozeRole = getSpeciesProfile(style).roles.doze
  let elapsed = 0
  const step = 100
  for (let i = 0; i < 300; i += 1) {
    // Keep micro-idle away by resetting only on base; advance deterministically
    const ov = fsm.tick({ dtMs: step, emotion: 'calm', activity: 'idle', hour })
    elapsed += step
    if (ov.state === dozeRole) {
      return elapsed
    }
  }
  return Infinity
}

function collectParticlesDuring(style: PixelPetStyle, state: SpeciesIdleStateId): string[] {
  const fsm = new SpeciesStateMachine(style, { rng: () => 0.5 })
  fsm.triggerBehavior(state)
  const seen = new Set<string>()
  for (let i = 0; i < 60; i += 1) {
    fsm.tick({ dtMs: 50, emotion: 'calm', activity: 'idle', hour: 14 })
    for (const p of fsm.getParticles()) {
      seen.add(p.kind)
    }
  }
  return Array.from(seen)
}

function computeChiSquare(
  countsA: Record<SemanticIdleBucket, number>,
  countsB: Record<SemanticIdleBucket, number>,
  n: number
): number {
  const buckets: readonly SemanticIdleBucket[] = [
    'groom_or_play',
    'rest_or_sleep',
    'alert_or_curious',
    'yawn_stretch'
  ]
  let chi2 = 0
  for (const bucket of buckets) {
    const a = countsA[bucket]
    const b = countsB[bucket]
    const rowSum = a + b
    if (rowSum === 0) continue
    const expected = rowSum / 2
    chi2 += ((a - expected) * (a - expected)) / expected
    chi2 += ((b - expected) * (b - expected)) / expected
  }
  return Number.isFinite(chi2) && n > 0 ? chi2 : 0
}

describe('SpeciesStateMachine & SpeciesProfiles (Phase 3)', () => {
  it('defines >= 3 pairwise-disjoint exclusive states per species', () => {
    const exclusiveSets = PIXEL_PET_STYLES.map((style) => getSpeciesProfile(style).exclusiveStates)
    for (const set of exclusiveSets) {
      expect(set.size).toBeGreaterThanOrEqual(3)
    }

    // Exclusive states are pairwise disjoint across cat, dog, and slime
    for (let i = 0; i < exclusiveSets.length; i += 1) {
      for (let j = i + 1; j < exclusiveSets.length; j += 1) {
        for (const state of exclusiveSets[i]) {
          expect(exclusiveSets[j].has(state)).toBe(false)
        }
      }
    }
  })

  it('differentiates poke thresholds, cat turnaway hysteresis/thawing, and slime viscoelastic settle', () => {
    // Cat: combo=1 -> poke_annoyed, combo=2 -> poke_hiss -> cat_ignore_turnaway (2200ms)
    const cat = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    cat.handleInteraction({ type: 'poke', comboCount: 1 })
    expect(cat.getState()).toBe('poke_annoyed')

    cat.handleInteraction({ type: 'poke', comboCount: 2 })
    expect(cat.getState()).toBe('poke_hiss')
    // Complete poke_hiss (1400ms) -> enters cat_ignore_turnaway cooldown
    const afterHiss = cat.tick({ dtMs: 1450, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(afterHiss.state).toBe('cat_ignore_turnaway')
    expect(cat.getState()).toBe('cat_ignore_turnaway')

    // Single fleeting headpat does NOT thaw cat_ignore_turnaway immediately
    cat.handleInteraction({ type: 'headpat' })
    expect(cat.getState()).toBe('cat_ignore_turnaway')
    cat.tick({ dtMs: 360, emotion: 'calm', activity: 'idle', hour: 14 })
    cat.handleInteraction({ type: 'headpat' })
    expect(cat.getState()).toBe('cat_ignore_turnaway')
    // Sustained headpat crossing >= 600ms thaws early into headpat_purr!
    cat.tick({ dtMs: 360, emotion: 'calm', activity: 'idle', hour: 14 })
    cat.handleInteraction({ type: 'headpat' })
    expect(cat.getState()).toBe('headpat_purr')

    // Dog: combo 1..3 -> positive poke_play_bow, combo 4 -> poke_flustered
    const dog = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    const initialAffinity = dog.getAffinitySnapshot().affinity
    for (const combo of [1, 2, 3]) {
      dog.handleInteraction({ type: 'poke', comboCount: combo })
      expect(dog.getState()).toBe('poke_play_bow')
    }
    expect(dog.getAffinitySnapshot().affinity).toBeGreaterThan(initialAffinity)
    dog.handleInteraction({ type: 'poke', comboCount: 4 })
    expect(dog.getState()).toBe('poke_flustered')

    // Slime: combo 1..2 -> poke_squish_boing, combo 3 -> poke_pancake_burst -> slime_jiggle_settle (480ms)
    const slime = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slime.handleInteraction({ type: 'poke', comboCount: 2 })
    expect(slime.getState()).toBe('poke_squish_boing')
    slime.handleInteraction({ type: 'poke', comboCount: 3 })
    expect(slime.getState()).toBe('poke_pancake_burst')
    const afterBurst = slime.tick({ dtMs: 1400, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(afterBurst.state).toBe('slime_jiggle_settle')
    // Viscoelastic guard: gentle poke during settle is absorbed
    slime.handleInteraction({ type: 'poke', comboCount: 1 })
    expect(slime.getState()).toBe('slime_jiggle_settle')
    // After 480ms settle finishes back to base_jiggle
    slime.tick({ dtMs: 500, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(slime.getState()).toBe('base_jiggle')
  })

  it('applies species circadian sleep curves: cat nocturnal/afternoon-nap, dog diurnal, slime flat', () => {
    const catAfternoon = measureDozeThresholdMs('cat', 14)
    const catLateNight = measureDozeThresholdMs('cat', 1)
    const catDeepNight = measureDozeThresholdMs('cat', 4)
    expect(catAfternoon).toBeLessThan(catLateNight)
    expect(catDeepNight).toBeLessThan(catLateNight)

    const dogLateNight = measureDozeThresholdMs('dog', 1)
    const dogAfternoon = measureDozeThresholdMs('dog', 14)
    const dogMorning = measureDozeThresholdMs('dog', 8)
    expect(dogLateNight).toBeLessThan(dogAfternoon)
    expect(dogMorning).toBeGreaterThan(dogAfternoon)

    const slimeLateNight = measureDozeThresholdMs('slime', 1)
    const slimeAfternoon = measureDozeThresholdMs('slime', 14)
    const slimeMorning = measureDozeThresholdMs('slime', 8)
    expect(slimeLateNight).toBe(slimeAfternoon)
    expect(slimeMorning).toBe(slimeAfternoon)

    // Deep sleep states & slime ~30% melted puddle height
    const slime = new SpeciesStateMachine('slime', {
      rng: () => 0.5,
      dozeAfterMs: 1000,
      napAfterMs: 2000
    })
    const doze = slime.tick({ dtMs: 1100, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(doze.state).toBe('slime_doze_puddle')
    const nap = slime.tick({ dtMs: 1100, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(nap.state).toBe('slime_nap_puddle')
    expect(nap.scaleY).toBeLessThanOrEqual(0.75)
    expect(nap.scaleX).toBeGreaterThanOrEqual(1.18)
  })

  it('produces statistically significant (p < 0.001, >= 15% bucket delta) Boltzmann behavioral divergence and zero overflow', () => {
    const N = 1000
    const countsByStyle = {} as Record<PixelPetStyle, Record<SemanticIdleBucket, number>>

    for (const style of PIXEL_PET_STYLES) {
      const fsm = new SpeciesStateMachine(style, { rng: createSeededRng(20261218) })
      const counts: Record<SemanticIdleBucket, number> = {
        groom_or_play: 0,
        rest_or_sleep: 0,
        alert_or_curious: 0,
        yawn_stretch: 0
      }
      for (let i = 0; i < N; i += 1) {
        const picked = fsm.pickNextMicroIdle(14, 'calm')
        expect(getSpeciesProfile(style).stateSet.has(picked)).toBe(true)
        counts[mapStateToSemanticBucket(picked)] += 1
      }
      countsByStyle[style] = counts
    }

    const pairs: ReadonlyArray<[PixelPetStyle, PixelPetStyle]> = [
      ['cat', 'dog'],
      ['cat', 'slime'],
      ['dog', 'slime']
    ]
    const buckets: readonly SemanticIdleBucket[] = [
      'groom_or_play',
      'rest_or_sleep',
      'alert_or_curious',
      'yawn_stretch'
    ]

    for (const [a, b] of pairs) {
      // Chi-square critical value for df=3 at p=0.001 is 16.266
      const chi2 = computeChiSquare(countsByStyle[a], countsByStyle[b], N)
      expect(chi2).toBeGreaterThan(16.27)

      const maxDiff = Math.max(
        ...buckets.map(
          (bucket) => Math.abs(countsByStyle[a][bucket] - countsByStyle[b][bucket]) / N
        )
      )
      expect(maxDiff).toBeGreaterThanOrEqual(0.15)
    }

    // Numerical stability: huge unnormalized utilities (like 48 / 1000) and invalid scores never yield NaN/Infinity
    const picked = sampleModifiedBoltzmann(
      [
        { state: 'yawn', utility: 48 },
        { state: 'mini_stretch', utility: 1000 },
        { state: 'cat_grooming', utility: -10 },
        { state: 'look_side_eye', utility: Number.NaN }
      ],
      0.05,
      0.55,
      () => 0.5
    )
    expect(picked).toBe('mini_stretch')
  })

  it('differentiates yawn particles/deformation, drag dangle elongation, gaze tracking, and exclusive behaviors', () => {
    // Yawn particles: cat -> sparkle (NO tear), dog -> tear, slime -> bubble + balloon scaleY >= 1.12
    const catYawnParticles = collectParticlesDuring('cat', 'yawn')
    const dogYawnParticles = collectParticlesDuring('dog', 'yawn')
    const slimeYawnParticles = collectParticlesDuring('slime', 'yawn')
    expect(catYawnParticles).not.toContain('tear')
    expect(catYawnParticles).toContain('sparkle')
    expect(dogYawnParticles).toContain('tear')
    expect(slimeYawnParticles).toContain('bubble')
    expect(slimeYawnParticles).not.toContain('tear')

    const slimeYawnFsm = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slimeYawnFsm.triggerBehavior('yawn')
    let maxSlimeYawnScaleY = 1
    for (let i = 0; i < 40; i += 1) {
      const ov = slimeYawnFsm.tick({ dtMs: 50, emotion: 'calm', activity: 'idle', hour: 14 })
      if (ov.scaleY > maxSlimeYawnScaleY) maxSlimeYawnScaleY = ov.scaleY
    }
    expect(maxSlimeYawnScaleY).toBeGreaterThanOrEqual(1.12)

    // Drag dangle: velocityX=30 stepped 100ms -> slime.scaleY >= cat.scaleY + 0.08 & distinct states
    const stepDrag = (style: PixelPetStyle): ReturnType<SpeciesStateMachine['tick']> => {
      const fsm = new SpeciesStateMachine(style, { rng: () => 0.5 })
      fsm.handleInteraction({ type: 'drag-start' })
      fsm.handleInteraction({ type: 'drag-move', velocityX: 30 })
      return fsm.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
    }
    const catDangle = stepDrag('cat')
    const dogDangle = stepDrag('dog')
    const slimeDangle = stepDrag('slime')
    expect(catDangle.state).toBe('drag_scruff_freeze')
    expect(catDangle.eyeStyleOverride).toBe('angry')
    expect(dogDangle.state).toBe('drag_paddle')
    expect(dogDangle.mouthStyleOverride).toBe('tongue')
    expect(slimeDangle.state).toBe('drag_teardrop_stretch')
    expect(slimeDangle.scaleY - catDangle.scaleY).toBeGreaterThanOrEqual(0.08)
    expect(slimeDangle.scaleY - dogDangle.scaleY).toBeGreaterThanOrEqual(0.08)

    // Gaze differentiation: cat eyes-only (deadzone 0.25), dog whole-head (+extraOffsetX), slime 120ms viscous lag
    const catGaze = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catGaze.handleInteraction({ type: 'pointer-look', dx: 0.23, dy: 0 })
    expect(catGaze.tick({ dtMs: 16, emotion: 'calm', activity: 'idle' }).pupilOffsetX).toBe(0)
    catGaze.handleInteraction({ type: 'pointer-look', dx: 0.8, dy: 0 })
    const catLook = catGaze.tick({ dtMs: 16, emotion: 'calm', activity: 'idle' })
    expect(catLook.pupilOffsetX).toBe(1)
    expect(catLook.extraOffsetX).toBe(0)

    const dogGaze = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    dogGaze.handleInteraction({ type: 'pointer-look', dx: 0.8, dy: 0 })
    const dogLook = dogGaze.tick({ dtMs: 16, emotion: 'calm', activity: 'idle' })
    expect(dogLook.pupilOffsetX).toBe(1)
    expect(dogLook.extraOffsetX).toBe(1)

    const slimeGaze = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slimeGaze.handleInteraction({ type: 'pointer-look', dx: 0.8, dy: 0 })
    // At 16ms, viscous low-pass filter (tau=120ms) has not crossed threshold yet
    const slimeLagEarly = slimeGaze.tick({ dtMs: 16, emotion: 'calm', activity: 'idle' })
    expect(slimeLagEarly.pupilOffsetX).toBe(0)
    // After 140ms, core catches up smoothly
    const slimeLagLater = slimeGaze.tick({ dtMs: 140, emotion: 'calm', activity: 'idle' })
    expect(slimeLagLater.pupilOffsetX).toBe(1)
    expect(slimeLagLater.extraOffsetX).toBe(0)

    // Cat 3-stage hunting chain (cat_stalk_butterfly): stare -> crouch -> pounce
    const catHunt = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catHunt.triggerBehavior('cat_stalk_butterfly')
    const stare = catHunt.tick({ dtMs: 400, emotion: 'calm', activity: 'idle' })
    const crouch = catHunt.tick({ dtMs: 900, emotion: 'calm', activity: 'idle' })
    const pounce = catHunt.tick({ dtMs: 850, emotion: 'calm', activity: 'idle' })
    expect(stare.bodyFrameOverride).toBe('normal_0')
    expect(crouch.scaleY).toBeLessThan(0.95)
    expect(pounce.bodyFrameOverride).toBe('special_1')
    expect(pounce.extraOffsetY).toBeLessThan(0)
    expect(catHunt.getParticles().some((p) => p.kind === 'butterfly')).toBe(true)

    // Dog daytime attention beg after >= 45s inactivity with 30s cooldown
    const dogBeg = new SpeciesStateMachine('dog', {
      rng: () => 0.5,
      dozeAfterMs: 120_000,
      napAfterMs: 180_000
    })
    const begOverlay = dogBeg.tick({ dtMs: 46_000, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(begOverlay.state).toBe('dog_attention_beg')
    // Finishes beg -> immediately ticking another 5s does NOT re-trigger due to 30s cooldown
    dogBeg.tick({ dtMs: 2400, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(dogBeg.getState()).toBe('base_eager')
    const duringCooldown = dogBeg.tick({ dtMs: 5000, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(duringCooldown.state).not.toBe('dog_attention_beg')
  })

  it('arbitrates all 5 pet_reaction microActions cleanly across sleep, idle, and physical/interactive states', () => {
    for (const style of PIXEL_PET_STYLES) {
      const profile = getSpeciesProfile(style)
      const fsm = new SpeciesStateMachine(style, { rng: () => 0.5 })

      // 1. Sleep + microAction='none' (with companion emotion='happy') -> stays sleeping, NO startled_wake
      fsm.triggerBehavior(profile.roles.nap)
      fsm.handlePetReaction('none', 'happy', 1)
      const noneOv = fsm.tick({
        dtMs: 100,
        emotion: 'happy',
        activity: 'idle',
        microAction: 'none',
        reactionSequence: 1
      })
      expect(noneOv.state).toBe(profile.roles.nap)

      // 2. Sleep + microAction='peek' / 'nod' (with emotion='happy') -> NO startled_wake, renders drowsy overlay
      fsm.handlePetReaction('peek', 'happy', 2)
      const peekOv = fsm.tick({
        dtMs: 120,
        emotion: 'happy',
        activity: 'idle',
        microAction: 'peek',
        reactionSequence: 2
      })
      expect(peekOv.state).toBe(profile.roles.nap)
      expect(peekOv.eyeStyleOverride).toBe('glance-up')
      expect(fsm.getState()).not.toBe('startled_wake')

      fsm.clearPetReaction()
      const backToSleep = fsm.tick({ dtMs: 100, emotion: 'happy', activity: 'idle' })
      expect(backToSleep.state).toBe(profile.roles.nap)

      fsm.handlePetReaction('nod', 'happy', 3)
      const nodOv = fsm.tick({
        dtMs: 120,
        emotion: 'happy',
        activity: 'idle',
        microAction: 'nod',
        reactionSequence: 3
      })
      expect(nodOv.state).toBe(profile.roles.nap)
      expect(fsm.getState()).not.toBe('startled_wake')

      // 3. Sleep + microAction='sigh' -> gently exits into micro_reaction (NO startled_wake)
      fsm.handlePetReaction('sigh', 'disappointed', 4)
      const sighOv = fsm.tick({
        dtMs: 120,
        emotion: 'disappointed',
        activity: 'idle',
        microAction: 'sigh',
        reactionSequence: 4
      })
      expect(sighOv.state).toBe('micro_reaction')
      expect(fsm.getState()).not.toBe('startled_wake')
      fsm.clearPetReaction()
      expect(fsm.getState()).toBe(profile.roles.base)

      // 4. Sleep + microAction='cheer' -> wakes joyfully into micro_reaction (NO startled_wake)
      fsm.triggerBehavior(profile.roles.nap)
      fsm.handlePetReaction('cheer', 'happy', 5)
      const cheerOv = fsm.tick({
        dtMs: 120,
        emotion: 'happy',
        activity: 'idle',
        microAction: 'cheer',
        reactionSequence: 5
      })
      expect(cheerOv.state).toBe('micro_reaction')
      expect(cheerOv.eyeStyleOverride).toBe('happy')
      fsm.clearPetReaction()

      // 5. Drag & Physics fall are NEVER interrupted by incoming pet_reaction
      fsm.handleInteraction({ type: 'drag-start' })
      fsm.handlePetReaction('cheer', 'happy', 6)
      expect(fsm.getState()).toBe(profile.roles.drag)

      fsm.handleInteraction({
        type: 'physics-event',
        phase: 'fall',
        impactSpeed: 0,
        vx: 100,
        vy: 400
      })
      fsm.handlePetReaction('peek', 'happy', 7)
      expect(fsm.getState()).toBe('physics_fall')

      // 6. Direct headpat is NEVER interrupted by incoming pet_reaction
      fsm.reset()
      fsm.handleInteraction({ type: 'headpat' })
      fsm.handlePetReaction('nod', 'happy', 8)
      expect(fsm.getState()).toBe(profile.roles.headpat)
    }
  })

  it('supports emotion-aware preview actions, session reset, visibility freeze, and >5min power wake', () => {
    // Emotion-aware preview stretch on angry cat preserves angry expression instead of forcing calm
    const cat = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    cat.handleInteraction({ type: 'preview-action', action: 'mini_stretch' })
    const angryStretch = cat.tick({ dtMs: 800, emotion: 'angry', activity: 'idle', hour: 14 })
    expect(angryStretch.state).toBe('mini_stretch')
    expect(angryStretch.browStyleOverride).toBe('angry')
    expect(angryStretch.mouthStyleOverride).toBe('flat')

    // Preview napping runs cleanly in happy emotion with happy smiling nap variant
    cat.handleInteraction({ type: 'preview-action', action: 'napping' })
    const happyNap = cat.tick({ dtMs: 200, emotion: 'happy', activity: 'idle', hour: 14 })
    expect(happyNap.state).toBe('cat_loaf_nap')
    expect(happyNap.mouthStyleOverride).toBe('cat-w')
    expect(happyNap.showCheeksOverride).toBe(true)

    // Session reset on same-style character switch clears annoyance & cat_ignore_turnaway
    cat.reset()
    cat.handleInteraction({ type: 'poke', comboCount: 2 })
    cat.tick({ dtMs: 1450, emotion: 'calm', activity: 'idle' })
    expect(cat.getState()).toBe('cat_ignore_turnaway')
    expect(cat.getAffinitySnapshot().annoyance).toBeGreaterThan(0.2)
    cat.resetSession('character-changed')
    expect(cat.getState()).toBe('base_aloof')
    expect(cat.getAffinitySnapshot().annoyance).toBe(0)

    // Visibility hide/restore purges expired particles without advancing sleep inactivity
    let fakeNow = 10_000
    const visFsm = new SpeciesStateMachine('dog', {
      rng: () => 0.5,
      now: () => fakeNow,
      dozeAfterMs: 5000,
      napAfterMs: 10_000
    })
    visFsm.handleInteraction({ type: 'headpat' })
    expect(visFsm.getParticles().length).toBeGreaterThan(0)
    visFsm.onVisibilityHidden()
    fakeNow += 30_000
    visFsm.onVisibilityRestored()
    expect(visFsm.getParticles().length).toBe(0)
    // Still in headpat (not forced to doze/nap!)
    expect(visFsm.getState()).toBe('headpat_lean_in')

    // System power pause > 5min triggers species gentle wake: cat->mini_stretch, dog->yawn, slime->base_jiggle
    const expectedWake: Record<PixelPetStyle, SpeciesIdleStateId> = {
      cat: 'mini_stretch',
      dog: 'yawn',
      slime: 'base_jiggle'
    }
    for (const style of PIXEL_PET_STYLES) {
      let nowMs = 100_000
      const powerFsm = new SpeciesStateMachine(style, { rng: () => 0.5, now: () => nowMs })
      powerFsm.setPowerPaused(true)
      // Short pause (2 min) does not trigger wake stretch/yawn
      nowMs += 2 * 60_000
      powerFsm.setPowerPaused(false)
      expect(powerFsm.getState()).toBe(getSpeciesProfile(style).roles.base)

      // Long pause (6 min > 5 min) triggers species wake action
      powerFsm.setPowerPaused(true)
      nowMs += 6 * 60_000
      powerFsm.setPowerPaused(false)
      expect(powerFsm.getState()).toBe(expectedWake[style])
    }
  })

  it('guarantees finite-time convergence <= 4000ms, particle cap <= 8, zero cat-w leaks, and [0..63] transform bounds', () => {
    for (const style of PIXEL_PET_STYLES) {
      const profile = getSpeciesProfile(style)
      const manifest = getPixelPetManifest(style)
      const fsm = new SpeciesStateMachine(style, {
        rng: () => 0.5,
        dozeAfterMs: 100_000,
        napAfterMs: 200_000
      })

      // Every finite timed state (including chained cooldowns/settles) converges within <= 4000ms
      // (physics_bounce exits to airborne physics_fall in <= 250ms, which has its 9000ms MAX_PHYSICS_FALL_MS watchdog)
      for (const state of Object.keys(profile.stateDurationsMs) as SpeciesIdleStateId[]) {
        fsm.reset()
        fsm.triggerBehavior(state)
        let converged = false
        for (let elapsed = 0; elapsed <= 4000; elapsed += 50) {
          const ov = fsm.tick({ dtMs: 50, emotion: 'calm', activity: 'idle', hour: 14 })
          expect(fsm.getParticles().length).toBeLessThanOrEqual(MAX_PIXEL_PARTICLES)
          if (style !== 'cat') {
            expect(ov.mouthStyleOverride).not.toBe('cat-w')
          }

          // Verify clamped transform fits strictly inside [0..63] across all emotions
          for (const emotion of LIVE2D_EMOTIONS) {
            const basePlan = resolvePixelPetFramePlan({
              style,
              emotion,
              activity: 'idle',
              elapsedMs: elapsed,
              lipSyncRemainingMs: 0
            })
            const merged = applyIdleOverlayToPlan(basePlan, ov)
            const clamped = clampPixelPetTransform(
              manifest,
              merged,
              ov.scaleX * (merged.bodyScaleX ?? 1),
              ov.scaleY * (merged.bodyScaleY ?? 1)
            )
            const sil = manifest.silhouetteByFrame[merged.bodyFrame]
            const topY = 60 + (sil.top + clamped.offsetY - 60) * clamped.scaleY
            const bottomY = 60 + (sil.bottom + 1 + clamped.offsetY - 60) * clamped.scaleY
            const leftX = 32 + (sil.left + clamped.offsetX - 32) * clamped.scaleX
            const rightX = 32 + (sil.right + 1 + clamped.offsetX - 32) * clamped.scaleX
            expect(leftX).toBeGreaterThanOrEqual(-0.05)
            expect(topY).toBeGreaterThanOrEqual(-0.05)
            expect(rightX).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE + 0.05)
            expect(bottomY).toBeLessThanOrEqual(PIXEL_PET_GRID_SIZE + 0.05)
          }

          const targetConverged =
            state === 'physics_bounce'
              ? fsm.getState() === 'physics_fall'
              : fsm.getState() === profile.roles.base
          if (targetConverged) {
            converged = true
            break
          }
        }
        expect(converged, `${style}:${state} must converge within 4000ms`).toBe(true)
      }

      // Verify airborne physics_fall watchdog recovers to base_* within 9500ms and gravity_preview converges <= 4000ms
      fsm.reset()
      fsm.handleInteraction({
        type: 'physics-event',
        phase: 'fall',
        impactSpeed: 0,
        vx: 100,
        vy: 300
      })
      fsm.tick({ dtMs: 9200, emotion: 'calm', activity: 'idle', hour: 14 })
      expect(fsm.getState()).toBe(profile.roles.base)

      fsm.reset()
      fsm.handleInteraction({ type: 'preview-action', action: 'gravity_drop' })
      let gravityConverged = false
      for (let elapsed = 0; elapsed <= 4500; elapsed += 25) {
        fsm.tick({ dtMs: 25, emotion: 'calm', activity: 'idle', hour: 14 })
        if (fsm.getState() === profile.roles.base) {
          gravityConverged = true
          break
        }
      }
      expect(gravityConverged).toBe(true)

      // Stress-test particle cap across rapid headpats + pokes + gravity bounces
      fsm.reset()
      for (let i = 0; i < 20; i += 1) {
        fsm.handleInteraction({ type: 'headpat' })
        fsm.handleInteraction({ type: 'poke', comboCount: 4 })
        fsm.handleInteraction({
          type: 'physics-event',
          phase: 'bounce',
          impactSpeed: 800,
          vx: 200,
          vy: -400
        })
        expect(fsm.getParticles().length).toBeLessThanOrEqual(MAX_PIXEL_PARTICLES)
      }
    }
  })

  it('handles seamless slime_doze_puddle handoff, sleep peek reaction, viscoelastic guards, and sustained cat patting', () => {
    // 1. Slime micro-idle puddle seamlessly promotes into inactivity doze without bouncing to base_jiggle
    const slime = new SpeciesStateMachine('slime', {
      rng: () => 0.5,
      dozeAfterMs: 10_000,
      napAfterMs: 12_000
    })
    // Advance inactivity to 9s, then force a micro-idle puddle via Boltzmann tick
    slime.tick({ dtMs: 9000, emotion: 'calm', activity: 'idle', hour: 14 })
    slime.triggerBehavior('slime_doze_puddle')
    // Simulate micro-idle puddle crossing effectiveDozeMs (10s) -> stays smoothly in slime_doze_puddle -> slime_nap_puddle
    const atDoze = slime.tick({ dtMs: 1500, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(atDoze.state).toBe('slime_doze_puddle')
    const atNap = slime.tick({ dtMs: 2000, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(atNap.state).toBe('slime_nap_puddle')

    // 2. Micro-idle slime_doze_puddle receiving pet_reaction ('peek', 'happy') renders sleep peek without orphaning
    const slimePeek = new SpeciesStateMachine('slime', {
      rng: () => 0.19,
      dozeAfterMs: 75_000,
      napAfterMs: 90_000
    })
    // Run until autonomous Boltzmann picks slime_doze_puddle
    let enteredMicroPuddle = false
    for (let i = 0; i < 40; i += 1) {
      const ov = slimePeek.tick({ dtMs: 1000, emotion: 'calm', activity: 'idle', hour: 14 })
      if (ov.state === 'slime_doze_puddle') {
        enteredMicroPuddle = true
        break
      }
    }
    expect(enteredMicroPuddle).toBe(true)
    slimePeek.handlePetReaction('peek', 'happy', 1)
    const peekInPuddle = slimePeek.tick({
      dtMs: 100,
      emotion: 'happy',
      activity: 'idle',
      hour: 14,
      microAction: 'peek',
      reactionSequence: 1
    })
    expect(peekInPuddle.state).toBe('slime_doze_puddle')
    expect(peekInPuddle.eyeStyleOverride).toBe('glance-up')
    slimePeek.clearPetReaction()
    expect(slimePeek.hasActiveReaction()).toBe(false)

    // 3. Slime viscoelastic settle blocks BOTH combo>=3 pokes AND headpat during 480ms settle window
    const slimeSettle = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slimeSettle.handleInteraction({ type: 'poke', comboCount: 3 })
    slimeSettle.tick({ dtMs: 1400, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(slimeSettle.getState()).toBe('slime_jiggle_settle')
    slimeSettle.handleInteraction({ type: 'poke', comboCount: 4 })
    expect(slimeSettle.getState()).toBe('slime_jiggle_settle')
    slimeSettle.handleInteraction({ type: 'headpat' })
    expect(slimeSettle.getState()).toBe('slime_jiggle_settle')
    // Explicit preview-action still responds immediately in workbench
    slimeSettle.handleInteraction({ type: 'preview-action', action: 'headpat' })
    expect(slimeSettle.getState()).toBe('headpat_ripple')

    // 4. Cat turnaway does NOT falsely thaw from 2 isolated strokes 600ms apart or after pointer-clear
    const cat = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    cat.handleInteraction({ type: 'poke', comboCount: 2 })
    cat.tick({ dtMs: 1450, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(cat.getState()).toBe('cat_ignore_turnaway')
    cat.handleInteraction({ type: 'headpat' })
    // User stops touching for 600ms (> 550ms gap limit) -> thaw accumulator resets!
    cat.tick({ dtMs: 600, emotion: 'calm', activity: 'idle', hour: 14 })
    cat.handleInteraction({ type: 'headpat' })
    expect(cat.getState()).toBe('cat_ignore_turnaway')
    // Pointer leaves -> resets thaw progress even inside 550ms window
    cat.tick({ dtMs: 400, emotion: 'calm', activity: 'idle', hour: 14 })
    cat.handleInteraction({ type: 'pointer-clear' })
    cat.tick({ dtMs: 250, emotion: 'calm', activity: 'idle', hour: 14 })
    cat.handleInteraction({ type: 'headpat' })
    expect(cat.getState()).toBe('cat_ignore_turnaway')

    // 5. Cat headpat_purr only deepens (>=800ms -> happy_0 + paw_note) under continuous patting, NOT single touch
    const catPat = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catPat.handleInteraction({ type: 'headpat' })
    const singlePatAt900 = catPat.tick({ dtMs: 900, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(singlePatAt900.state).toBe('headpat_purr')
    expect(singlePatAt900.bodyFrameOverride).toBe('normal_0')
    // Continuous patting at 420ms cadence upgrades to deepened happy_0 + emits paw_note!
    catPat.reset()
    catPat.handleInteraction({ type: 'headpat' })
    catPat.tick({ dtMs: 420, emotion: 'calm', activity: 'idle', hour: 14 })
    catPat.handleInteraction({ type: 'headpat' })
    const sustained = catPat.tick({ dtMs: 420, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(sustained.bodyFrameOverride).toBe('happy_0')
    catPat.handleInteraction({ type: 'headpat' })
    expect(catPat.getParticles().some((p) => p.kind === 'paw_note')).toBe(true)
  })

  it('enforces dog attention-beg cooldown, emotion-specific idles, happy breathing, rapid pet_reaction transitions, and pixel-level [0..64] bounds', () => {
    // 1. Dog attention_beg never picked by Boltzmann during <45s inactivity or 30s cooldown
    const dogBeg = new SpeciesStateMachine('dog', {
      rng: createSeededRng(42),
      dozeAfterMs: 120_000,
      napAfterMs: 180_000
    })
    for (let i = 0; i < 200; i += 1) {
      expect(dogBeg.pickNextMicroIdle(14, 'calm')).not.toBe('dog_attention_beg')
    }
    dogBeg.tick({ dtMs: 46_000, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(dogBeg.getState()).toBe('dog_attention_beg')
    dogBeg.tick({ dtMs: 2400, emotion: 'calm', activity: 'idle', hour: 14 })
    for (let i = 0; i < 200; i += 1) {
      expect(dogBeg.pickNextMicroIdle(14, 'calm')).not.toBe('dog_attention_beg')
    }

    // 2. Fresh dog session in happy + cheer triggers dog_spin_zoomies; calm + cheer does NOT
    const dogZoom = new SpeciesStateMachine('dog', { rng: () => 0.1 })
    dogZoom.handlePetReaction('cheer', 'happy', 1)
    dogZoom.tick({
      dtMs: 100,
      emotion: 'happy',
      activity: 'idle',
      microAction: 'cheer',
      reactionSequence: 1
    })
    dogZoom.clearPetReaction()
    expect(dogZoom.getState()).toBe('dog_spin_zoomies')

    const dogCalm = new SpeciesStateMachine('dog', { rng: () => 0.1 })
    dogCalm.handlePetReaction('cheer', 'calm', 1)
    dogCalm.tick({
      dtMs: 100,
      emotion: 'calm',
      activity: 'idle',
      microAction: 'cheer',
      reactionSequence: 1
    })
    dogCalm.clearPetReaction()
    expect(dogCalm.getState()).toBe('base_eager')

    // 3. Rapid-fire pet_reaction ('cheer' -> 'none') clears cleanly without triggering dog_spin_zoomies
    const dogCancel = new SpeciesStateMachine('dog', { rng: () => 0.1 })
    dogCancel.handlePetReaction('cheer', 'happy', 1)
    expect(dogCancel.getState()).toBe('micro_reaction')
    dogCancel.handlePetReaction('none', 'happy', 2)
    expect(dogCancel.getState()).toBe('base_eager')
    expect(dogCancel.hasActiveReaction()).toBe(false)

    // 4. Happy breathing curves genuinely animate scaleY across all 3 species without overwriting happy frames
    for (const style of PIXEL_PET_STYLES) {
      const fsm = new SpeciesStateMachine(style, { rng: () => 0.5 })
      let sawScaledBreath = false
      for (let t = 0; t < 2400; t += 100) {
        const ov = fsm.tick({ dtMs: 100, emotion: 'happy', activity: 'idle', hour: 14 })
        expect(ov.bodyFrameOverride).toBeNull()
        if (Math.abs(ov.scaleY - 1) > 0.005) sawScaledBreath = true
      }
      expect(sawScaledBreath).toBe(true)
    }

    // 5. Emotion-specific autonomous idles: slime happy -> slime_bubble_split_preview (0 particles); cat angry -> cat_ignore_turnaway
    const happySlime = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    let sawBubbleSplit = false
    for (let i = 0; i < 30; i += 1) {
      const ov = happySlime.tick({ dtMs: 1000, emotion: 'happy', activity: 'idle', hour: 14 })
      if (ov.state === 'slime_bubble_split_preview') {
        sawBubbleSplit = true
        expect(happySlime.getParticles().length).toBe(0)
        break
      }
    }
    expect(sawBubbleSplit).toBe(true)

    const angryCat = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    let sawAngryTurnaway = false
    for (let i = 0; i < 30; i += 1) {
      const ov = angryCat.tick({ dtMs: 1000, emotion: 'angry', activity: 'idle', hour: 14 })
      if (ov.state === 'cat_ignore_turnaway') {
        sawAngryTurnaway = true
        break
      }
    }
    expect(sawAngryTurnaway).toBe(true)

    // 6. Dog cursor gaze in base_eager tilts ears; slime wake spawns bubble instead of sparkle
    const dogGaze = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    dogGaze.handleInteraction({ type: 'pointer-look', dx: 0.9, dy: 0 })
    const dogGazeOv = dogGaze.tick({ dtMs: 16, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(dogGazeOv.anatomyStateOverride).toContain('shiba-ears-tilt')

    const slimeWake = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slimeWake.triggerBehavior('slime_nap_puddle')
    slimeWake.notifyInteraction()
    expect(slimeWake.getState()).toBe('startled_wake')
    expect(slimeWake.getParticles().some((p) => p.kind === 'bubble')).toBe(true)
    expect(slimeWake.getParticles().some((p) => p.kind === 'sparkle')).toBe(false)

    // 7. Pixel-level rendered bounds check across ALL species states × ALL emotions via renderPixelPetToContext
    const fakeSheet = { complete: true, naturalWidth: 832, naturalHeight: 64 } as HTMLImageElement
    for (const style of PIXEL_PET_STYLES) {
      const profile = getSpeciesProfile(style)
      const manifest = getPixelPetManifest(style)
      const fsm = new SpeciesStateMachine(style, {
        rng: () => 0.5,
        dozeAfterMs: 100_000,
        napAfterMs: 200_000
      })

      for (const state of profile.stateSet) {
        if (state === 'micro_reaction' || state === 'gravity_preview') continue
        fsm.reset()
        fsm.triggerBehavior(state)
        for (const emotion of LIVE2D_EMOTIONS) {
          const ov = fsm.tick({ dtMs: 250, emotion, activity: 'idle', hour: 14 })
          const basePlan = resolvePixelPetFramePlan({
            style,
            emotion,
            activity: 'idle',
            elapsedMs: 250,
            lipSyncRemainingMs: 0
          })
          const plan = applyIdleOverlayToPlan(basePlan, ov)

          let curScaleX = 1
          let curScaleY = 1
          let curTx = 0
          let curTy = 0
          let drawCalls = 0
          const stack: Array<[number, number, number, number]> = []
          const ctx = {
            imageSmoothingEnabled: false,
            fillStyle: '#000',
            globalAlpha: 1,
            save() {
              stack.push([curScaleX, curScaleY, curTx, curTy])
            },
            restore() {
              const prev = stack.pop()
              if (prev) [curScaleX, curScaleY, curTx, curTy] = prev
            },
            translate(x: number, y: number) {
              curTx += x * curScaleX
              curTy += y * curScaleY
            },
            scale(sx: number, sy: number) {
              curScaleX *= sx
              curScaleY *= sy
            },
            drawImage() {
              drawCalls += 1
            },
            fillRect(x: number, y: number, w: number, h: number) {
              const x0 = curTx + x * curScaleX
              const y0 = curTy + y * curScaleY
              const x1 = x0 + w * curScaleX
              const y1 = y0 + h * curScaleY
              expect(x0, `${style}:${state}:${emotion} minX`).toBeGreaterThanOrEqual(-0.05)
              expect(y0, `${style}:${state}:${emotion} minY`).toBeGreaterThanOrEqual(-0.05)
              expect(x1, `${style}:${state}:${emotion} maxX`).toBeLessThanOrEqual(
                PIXEL_PET_GRID_SIZE + 0.05
              )
              expect(y1, `${style}:${state}:${emotion} maxY`).toBeLessThanOrEqual(
                PIXEL_PET_GRID_SIZE + 0.05
              )
            }
          } as unknown as CanvasRenderingContext2D

          renderPixelPetToContext(ctx, {
            manifest,
            plan,
            destX: 0,
            destY: 0,
            scale: 1,
            spriteSheet: fakeSheet,
            vfxSheet: fakeSheet,
            scaleX: ov.scaleX,
            scaleY: ov.scaleY,
            pupilOffsetX: ov.pupilOffsetX,
            pupilOffsetY: ov.pupilOffsetY
          })
          expect(drawCalls).toBeGreaterThan(0)
        }
      }
    }
  })

  it('closes the desktop wall-bonk -> landing -> slime_jiggle_settle & feline 4-paw landing physics loop', () => {
    // 1. Slime: high-speed right wall-bonk -> low-speed floor land remembers wall impulse into physics_land & slime_jiggle_settle
    const slimeWall = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slimeWall.handleInteraction({
      type: 'physics-event',
      phase: 'fall',
      impactSpeed: 0,
      vx: 1100,
      vy: 120
    })
    slimeWall.handleInteraction({
      type: 'physics-event',
      phase: 'wall-bonk',
      impactSpeed: 1050,
      vx: -840,
      vy: 90
    })
    const wallBounce = slimeWall.tick({ dtMs: 80, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(wallBounce.state).toBe('physics_bounce')
    expect(wallBounce.bodyFrameOverride).toBe('action_1')
    expect(wallBounce.extraOffsetX).toBe(2) // Compressed vertically against right wall (+1 * 2)
    expect(slimeWall.getParticles().some((p) => p.kind === 'gel_drop')).toBe(true)

    // Subsequent gentle touchdown (impactSpeed=30) STILL carries wall impulse into physics_land -> slime_jiggle_settle!
    slimeWall.handleInteraction({
      type: 'physics-event',
      phase: 'land',
      impactSpeed: 30,
      vx: 0,
      vy: 0
    })
    const slimeWallLand = slimeWall.tick({ dtMs: 70, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(slimeWallLand.state).toBe('physics_land')
    expect(slimeWallLand.bodyFrameOverride).toBe('action_0')

    // Compare against a gentle wall-free drop for slime
    const slimeGentle = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slimeGentle.handleInteraction({
      type: 'physics-event',
      phase: 'land',
      impactSpeed: 30,
      vx: 0,
      vy: 0
    })
    const slimeGentleLand = slimeGentle.tick({
      dtMs: 70,
      emotion: 'calm',
      activity: 'idle',
      hour: 14
    })
    expect(Math.abs(slimeWallLand.scaleX - 1)).toBeGreaterThan(Math.abs(slimeGentleLand.scaleX - 1))

    // Complete physics_land (520ms) -> enters slime_jiggle_settle with extended wall-impulse duration (>480ms), unclamped lateral shear, and trailing gel_drop
    slimeWall.tick({ dtMs: 460, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(slimeWall.getState()).toBe('slime_jiggle_settle')
    const slimeManifest = getPixelPetManifest('slime')
    const slimeCalmBase = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    let sawLateralShear = false
    let sawUnclampedRenderedShearOnAction0 = false
    let settleElapsed = 0
    for (let i = 0; i < 16; i += 1) {
      const ov = slimeWall.tick({ dtMs: 50, emotion: 'calm', activity: 'idle', hour: 14 })
      settleElapsed += 50
      if (ov.state === 'slime_jiggle_settle' && ov.extraOffsetX < 0) {
        sawLateralShear = true
        const clamped = clampPixelPetTransform(
          slimeManifest,
          applyIdleOverlayToPlan(slimeCalmBase, ov),
          ov.scaleX,
          ov.scaleY
        )
        if (ov.bodyFrameOverride === 'action_0' && clamped.offsetX < -0.5) {
          sawUnclampedRenderedShearOnAction0 = true
        }
      }
      if (ov.state === 'base_jiggle') break
    }
    expect(sawLateralShear).toBe(true)
    expect(sawUnclampedRenderedShearOnAction0).toBe(true)
    expect(settleElapsed).toBeGreaterThan(480)
    expect(settleElapsed).toBeLessThanOrEqual(700)
    expect(slimeWall.getState()).toBe('base_jiggle')

    // Gentle wall-free slime drop skips slime_jiggle_settle cleanly
    slimeGentle.tick({ dtMs: 500, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(slimeGentle.getState()).toBe('base_jiggle')

    // 2. Cat: hard wall-bonk -> land enters deeper native action_1 4-paw crouch with counter-brace & airplane ears, then poised upright recovery
    const catHard = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catHard.handleInteraction({
      type: 'physics-event',
      phase: 'fall',
      impactSpeed: 0,
      vx: -950,
      vy: 200
    })
    catHard.handleInteraction({
      type: 'physics-event',
      phase: 'wall-bonk',
      impactSpeed: 950,
      vx: 513,
      vy: -140
    })
    catHard.handleInteraction({
      type: 'physics-event',
      phase: 'land',
      impactSpeed: 40,
      vx: 0,
      vy: 0
    })
    const catHardCrouch = catHard.tick({ dtMs: 60, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(catHardCrouch.state).toBe('physics_land')
    expect(catHardCrouch.bodyFrameOverride).toBe('action_1')
    expect(catHardCrouch.extraOffsetX).toBe(1) // Counter-braced away from left wall (-(-1) = +1)
    expect(catHardCrouch.anatomyStateOverride).toContain('ears-airplane')
    // Rendered transform must preserve rightward counter-brace (+1) without clamping drift
    const catManifest = getPixelPetManifest('cat')
    const catCalmBase = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const catHardClamped = clampPixelPetTransform(
      catManifest,
      applyIdleOverlayToPlan(catCalmBase, catHardCrouch),
      catHardCrouch.scaleX,
      catHardCrouch.scaleY
    )
    expect(catHardClamped.offsetX).toBeCloseTo(1, 2)

    const catGentle = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catGentle.handleInteraction({
      type: 'physics-event',
      phase: 'land',
      impactSpeed: 40,
      vx: 0,
      vy: 0
    })
    const catGentleCrouch = catGentle.tick({
      dtMs: 60,
      emotion: 'calm',
      activity: 'idle',
      hour: 14
    })
    expect(catHardCrouch.scaleX).toBeGreaterThan(catGentleCrouch.scaleX)

    // Cat recovers cleanly to upright normal_0 poise -> base_aloof without jelly aftershock
    const catRecover = catHard.tick({ dtMs: 120, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(catRecover.bodyFrameOverride).toBe('normal_0')
    expect(catRecover.mouthStyleOverride).toBe('cat-w')
    expect(catRecover.anatomyStateOverride).toContain('ears-upright')
    catHard.tick({ dtMs: 150, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(catHard.getState()).toBe('base_aloof')

    // 3. Ceiling bonk (straight up AND angled diagonal throws): triggers vertical tuck (extraOffsetX === 0, extraOffsetY === -1) without fake wall shear
    for (const style of PIXEL_PET_STYLES) {
      const profile = getSpeciesProfile(style)
      const fsm = new SpeciesStateMachine(style, { rng: () => 0.5 })
      fsm.handleInteraction({
        type: 'physics-event',
        phase: 'wall-bonk',
        impactSpeed: 700,
        vx: 0,
        vy: 300
      })
      const ov = fsm.tick({ dtMs: 80, emotion: 'calm', activity: 'idle', hour: 14 })
      expect(ov.state).toBe('physics_bounce')
      expect(ov.extraOffsetX).toBe(0)
      expect(ov.extraOffsetY).toBe(-1)
      expect(ov.scaleX).toBeGreaterThan(1)
      expect(ov.scaleY).toBeLessThan(1)

      // Angled upward throw (vx=600, vy=-1100) hitting ceiling (|vx| >= 45) still classifies as ceiling, NOT side wall
      const angled = new SpeciesStateMachine(style, { rng: () => 0.5 })
      angled.handleInteraction({
        type: 'physics-event',
        phase: 'fall',
        impactSpeed: 0,
        vx: 600,
        vy: -1100
      })
      angled.handleInteraction({
        type: 'physics-event',
        phase: 'wall-bonk',
        impactSpeed: 1050,
        vx: Math.round(1050 * profile.motion.wallRestitution), // Even at magic angle where |vx| == impact*wallRestitution, same-sign vx proves ceiling!
        vy: Math.round(1050 * profile.motion.ceilingRestitution)
      })
      const angledOv = angled.tick({ dtMs: 80, emotion: 'calm', activity: 'idle', hour: 14 })
      expect(angledOv.state).toBe('physics_bounce')
      expect(angledOv.extraOffsetX).toBe(0)
      expect(angledOv.extraOffsetY).toBe(-1)
      expect(angledOv.scaleX).toBeGreaterThan(1)
      expect(angledOv.scaleY).toBeLessThan(1)
    }

    // 4. Floor-sliding side-wall bonk (vy === 0) transitions into grounded floor-skid posture instead of vertical falling stretch
    for (const style of PIXEL_PET_STYLES) {
      const slideFsm = new SpeciesStateMachine(style, { rng: () => 0.5 })
      slideFsm.handleInteraction({
        type: 'physics-event',
        phase: 'wall-bonk',
        impactSpeed: 650,
        vx: -480,
        vy: 0
      })
      slideFsm.tick({ dtMs: 120, emotion: 'calm', activity: 'idle', hour: 14 })
      const skid = slideFsm.tick({ dtMs: 120, emotion: 'calm', activity: 'idle', hour: 14 })
      expect(skid.state).toBe('physics_fall')
      expect(skid.scaleX).toBeGreaterThan(1)
      expect(skid.scaleY).toBeLessThan(1)
      if (style === 'slime') {
        expect(skid.bodyFrameOverride).toBe('normal_1')
      } else {
        expect(skid.bodyFrameOverride).toBe('action_1')
      }
    }

    // 5. Catching a thrown pet mid-air (drag-start) or completing physics_land while talking clears flight memory cleanly (no stale wall recoil/settle)
    const caughtSlime = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    caughtSlime.handleInteraction({
      type: 'physics-event',
      phase: 'wall-bonk',
      impactSpeed: 1050,
      vx: -840,
      vy: 80
    })
    caughtSlime.handleInteraction({ type: 'drag-start' })
    caughtSlime.handleInteraction({
      type: 'physics-event',
      phase: 'land',
      impactSpeed: 0,
      vx: 0,
      vy: 0
    })
    caughtSlime.tick({ dtMs: 560, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(caughtSlime.getState()).toBe('base_jiggle')

    const talkingSlime = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    talkingSlime.handleInteraction({
      type: 'physics-event',
      phase: 'wall-bonk',
      impactSpeed: 1050,
      vx: -840,
      vy: 80
    })
    talkingSlime.handleInteraction({
      type: 'physics-event',
      phase: 'land',
      impactSpeed: 40,
      vx: 0,
      vy: 0
    })
    talkingSlime.tick({ dtMs: 560, emotion: 'calm', activity: 'talking', hour: 14 })
    expect(talkingSlime.getState()).toBe('base_jiggle')
    // Subsequent motionless idle touchdown must NOT inherit stale 1050 px/s impact from the talking throw
    talkingSlime.handleInteraction({
      type: 'physics-event',
      phase: 'land',
      impactSpeed: 0,
      vx: 0,
      vy: 0
    })
    talkingSlime.tick({ dtMs: 560, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(talkingSlime.getState()).toBe('base_jiggle')
  })

  it('Phase 1 species upgrades: cat side-glance/air-righting/3-zone touch, dog air-paddle/dream-run/happy differentiation, and slime split-preview/crown poke', () => {
    // 1. OPT-CAT-P2: cat_ignore_turnaway cleans dead back-face overrides (0..1150ms), plays side-glance peek (1150..1600ms), then reluctant turnback (1600..2200ms)
    const catTurn = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catTurn.triggerBehavior('cat_ignore_turnaway')
    const pureBack = catTurn.tick({ dtMs: 300, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(pureBack.bodyFrameOverride).toBe('action_0')
    expect(pureBack.eyeStyleOverride).toBeNull()
    expect(pureBack.mouthStyleOverride).toBeNull()
    expect(pureBack.anatomyStateOverride).not.toContain('side-glance')

    const sideGlance = catTurn.tick({ dtMs: 1000, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(sideGlance.bodyFrameOverride).toBe('action_0')
    expect(sideGlance.anatomyStateOverride).toContain('side-glance')
    // Rendering side-glance draws the peeking eye on action_0 while keeping pure back action_0 eye-free
    const catManifest = getPixelPetManifest('cat')
    const baseCatPlan = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const glanceColors: string[] = []
    let glanceFillStyle = '#000'
    const glanceCtx = {
      imageSmoothingEnabled: false,
      get fillStyle() {
        return glanceFillStyle
      },
      set fillStyle(value: string) {
        glanceFillStyle = value
      },
      globalAlpha: 1,
      save: () => undefined,
      restore: () => undefined,
      translate: () => undefined,
      scale: () => undefined,
      drawImage: () => undefined,
      fillRect() {
        glanceColors.push(glanceFillStyle)
      }
    } as unknown as CanvasRenderingContext2D
    renderPixelPetToContext(glanceCtx, {
      manifest: catManifest,
      plan: applyIdleOverlayToPlan(baseCatPlan, sideGlance),
      destX: 0,
      destY: 0,
      scale: 1,
      spriteSheet: { complete: true, naturalWidth: 832, naturalHeight: 64 } as HTMLImageElement,
      vfxSheet: { complete: true, naturalWidth: 128, naturalHeight: 16 } as HTMLImageElement
    })
    expect(glanceColors).toContain(catManifest.palette.eye)

    const turnBack = catTurn.tick({ dtMs: 500, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(turnBack.bodyFrameOverride).toBe('disappointed')
    expect(turnBack.eyeStyleOverride).toBe('glance-flat')

    // 2. OPT-CAT-P3: butterfly spawns in high safe sky (y <= 5) clearing perked cat ears
    const catHunt = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catHunt.triggerBehavior('cat_stalk_butterfly')
    catHunt.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
    const butterfly = catHunt.getParticles().find((p) => p.kind === 'butterfly')
    expect(butterfly).toBeDefined()
    expect(butterfly!.y).toBeLessThanOrEqual(5)

    // 3. OPT-CAT-P4: airborne physics_fall uses action_1 air-righting + 3-zone tactile touch (crown vs chin vs tail)
    const catFall = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catFall.handleInteraction({
      type: 'physics-event',
      phase: 'fall',
      impactSpeed: 0,
      vx: 120,
      vy: 420
    })
    const fallOv = catFall.tick({ dtMs: 50, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(fallOv.bodyFrameOverride).toBe('action_1')
    expect(fallOv.extraOffsetY).toBeLessThan(0)
    expect(fallOv.anatomyStateOverride).toContain('air-righting')

    const catTouch = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catTouch.handleInteraction({ type: 'headpat', hitZone: 'crown_ear' })
    const crownPat = catTouch.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(crownPat.extraOffsetY).toBe(1)
    expect(crownPat.anatomyStateOverride).toContain('ears-perked')

    catTouch.handleInteraction({ type: 'headpat', hitZone: 'head_cheek' })
    const chinScratch = catTouch.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(chinScratch.extraOffsetY).toBe(-1)
    expect(chinScratch.anatomyStateOverride).toContain('ears-droop')

    // Touching sensitive tail even at comboCount=1 immediately bristles into poke_hiss!
    catTouch.reset()
    const tailPoke = catTouch.handleInteraction({
      type: 'poke',
      comboCount: 1,
      hitZone: 'tail_rear'
    })
    expect(tailPoke.resultingState).toBe('poke_hiss')
    expect(tailPoke.sentiment).toBe('negative')

    // 4. OPT-DOG-P4: drag_paddle alternates air-paddling paws; dog_dream_run twitches paws locally (extraOffsetX===0); happy_panting vs headpat_lean_in differentiated
    const dogPaddle = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    dogPaddle.handleInteraction({ type: 'drag-start' })
    const padA = dogPaddle.tick({ dtMs: 50, emotion: 'calm', activity: 'idle', hour: 14 })
    const padB = dogPaddle.tick({ dtMs: 150, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(padA.bodyFrameOverride).toBe('happy_1')
    expect(padB.bodyFrameOverride).toBe('happy_1')
    expect(padA.anatomyStateOverride).toContain('paws-paddle-a')
    expect(padB.anatomyStateOverride).toContain('paws-paddle-b')

    const dogDream = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    dogDream.triggerBehavior('dog_dream_run')
    let sawDreamPaw = false
    for (let i = 0; i < 40; i += 1) {
      const ov = dogDream.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
      expect(ov.extraOffsetX).toBe(0)
      expect(ov.anatomyStateOverride).toContain('shiba-ears-droop')
      if (ov.anatomyStateOverride?.includes('dream-paw-')) sawDreamPaw = true
    }
    expect(sawDreamPaw).toBe(true)
    expect(dogDream.getParticles().some((p) => p.kind === 'bone')).toBe(true)

    const dogHappy = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    dogHappy.triggerBehavior('dog_happy_panting')
    const happyWagUp = dogHappy.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
    const happyWagRest = dogHappy.tick({ dtMs: 60, emotion: 'calm', activity: 'idle', hour: 14 })
    dogHappy.reset()
    dogHappy.handleInteraction({ type: 'headpat', hitZone: 'crown_ear' })
    const headpatOv = dogHappy.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(happyWagUp.extraOffsetY).toBe(-1)
    expect(happyWagUp.bodyFrameOverride).toBe('happy_0')
    expect(happyWagRest.extraOffsetY).toBe(0)
    expect(happyWagRest.bodyFrameOverride).toBe('normal_1')
    expect(headpatOv.extraOffsetY).toBe(1)
    expect(headpatOv.anatomyStateOverride).toContain('headpat-bliss')
    expect(happyWagUp.anatomyStateOverride).not.toContain('headpat-bliss')

    // 5. OPT-SLIME-P4 & crown tap: slime_bubble_split_preview alternates twin budding cores and spawns orbiting gel_drop beads after 450ms; tapping crown triggers crown slip recover
    const slimeSplit = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slimeSplit.triggerBehavior('slime_bubble_split_preview')
    const splitStart = slimeSplit.tick({ dtMs: 50, emotion: 'happy', activity: 'idle', hour: 14 })
    expect(splitStart.anatomyStateOverride).toContain('core-split-a')
    expect(slimeSplit.getParticles().length).toBe(0)
    const splitMid = slimeSplit.tick({ dtMs: 280, emotion: 'happy', activity: 'idle', hour: 14 })
    expect(splitMid.anatomyStateOverride).toContain('core-split-b')
    slimeSplit.tick({ dtMs: 250, emotion: 'happy', activity: 'idle', hour: 14 })
    expect(slimeSplit.getParticles().filter((p) => p.kind === 'gel_drop').length).toBe(2)

    const slimeCrown = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    const crownTap = slimeCrown.handleInteraction({
      type: 'poke',
      comboCount: 1,
      hitZone: 'crown_ear'
    })
    expect(crownTap.resultingState).toBe('slime_crown_slip_recover')
    expect(crownTap.sentiment).toBe('neutral')
  })

  it('Phase 2 METRIC-E5: enforces cat cold-war sulking lock, thaw/sustained headpat signals, slime stress bounce, and companion bond hydration', () => {
    // 1. Cat enters poke_hiss -> cat_ignore_turnaway, emits cat_sulking_entered, and resists background proactive talking when preserveCatSulking=true
    const catSignals: string[] = []
    let fakeNow = 10_000
    const catFsm = new SpeciesStateMachine('cat', {
      rng: () => 0.5,
      now: () => fakeNow,
      onCompanionSignal: (signal) => catSignals.push(signal.kind)
    })
    catFsm.handleInteraction({ type: 'poke', comboCount: 2 })
    expect(catFsm.getState()).toBe('poke_hiss')
    // Advance past poke_hiss (1400ms) -> enters cat_ignore_turnaway & emits cat_sulking_entered
    catFsm.tick({ dtMs: 1450, emotion: 'angry', activity: 'idle', hour: 23 })
    expect(catFsm.getState()).toBe('cat_ignore_turnaway')
    expect(catFsm.isSulkingLocked()).toBe(true)
    expect(catSignals).toContain('cat_sulking_entered')

    // Routine background proactive bubble arrives while cat is sulking -> preserveCatSulking=true keeps back-facing turnaway even across >2000ms speech!
    let sulkingTalkingOverlay = catFsm.tick({
      dtMs: 120,
      emotion: 'calm',
      activity: 'talking',
      hour: 23,
      preserveCatSulking: true
    })
    expect(catFsm.getState()).toBe('cat_ignore_turnaway')
    expect(sulkingTalkingOverlay.bodyFrameOverride).toBe('action_0')
    for (let step = 0; step < 10; step += 1) {
      sulkingTalkingOverlay = catFsm.tick({
        dtMs: 250,
        emotion: 'calm',
        activity: 'talking',
        hour: 23,
        preserveCatSulking: true
      })
    }
    expect(catFsm.getState()).toBe('cat_ignore_turnaway')
    expect(sulkingTalkingOverlay.bodyFrameOverride).toBe('action_0')

    // OPT-CAT-E1 regression: reply_done.micro_action ('peek') and pet_reaction ('cheer') MUST NOT break sulking hysteresis or alter affinity/annoyance
    const snapBeforeReactions = catFsm.getAffinitySnapshot()
    catFsm.handlePetReaction('peek', 'calm', 1)
    expect(catFsm.getState()).toBe('cat_ignore_turnaway')
    expect(catFsm.isMicroActionActive()).toBe(false)
    expect(catFsm.getAffinitySnapshot()).toEqual(snapBeforeReactions)

    catFsm.handlePetReaction('cheer', 'happy', 2)
    expect(catFsm.getState()).toBe('cat_ignore_turnaway')
    expect(catFsm.isMicroActionActive()).toBe(false)
    expect(catFsm.getAffinitySnapshot()).toEqual(snapBeforeReactions)

    // Subsequent tick with same reactionSequence=2 or clearPetReaction() MUST NOT replay or drop cat_ignore_turnaway to base_aloof
    catFsm.tick({
      dtMs: 50,
      emotion: 'happy',
      activity: 'idle',
      hour: 23,
      microAction: 'cheer',
      reactionSequence: 2,
      preserveCatSulking: true
    })
    expect(catFsm.getState()).toBe('cat_ignore_turnaway')
    catFsm.clearPetReaction()
    expect(catFsm.getState()).toBe('cat_ignore_turnaway')
    expect(catFsm.isSulkingLocked()).toBe(true)

    // Sustained headpat >= 600ms thaws sulking cat and emits cat_sulking_thawed
    catFsm.handleInteraction({ type: 'headpat' })
    catFsm.tick({ dtMs: 320, emotion: 'calm', activity: 'idle', hour: 23 })
    catFsm.handleInteraction({ type: 'headpat' })
    catFsm.tick({ dtMs: 320, emotion: 'calm', activity: 'idle', hour: 23 })
    const thawed = catFsm.handleInteraction({ type: 'headpat' })
    expect(thawed.handled).toBe(true)
    expect(catSignals).toContain('cat_sulking_thawed')
    expect(catFsm.isSulkingLocked()).toBe(false)

    // Sustained headpat >= 800ms emits cat_sustained_headpat positive signal
    catFsm.tick({ dtMs: 450, emotion: 'calm', activity: 'idle', hour: 23 })
    catFsm.handleInteraction({ type: 'headpat' })
    catFsm.tick({ dtMs: 450, emotion: 'calm', activity: 'idle', hour: 23 })
    expect(catSignals).toContain('cat_sustained_headpat')

    // After thawing and returning to base_aloof, stale sequence=2 does NOT replay, while a fresh sequence=3 cheer works normally
    catFsm.tick({
      dtMs: 1400,
      emotion: 'calm',
      activity: 'idle',
      hour: 23,
      reactionSequence: 2,
      microAction: 'cheer'
    })
    expect(catFsm.getState()).toBe('base_aloof')
    const affinityAfterThaw = catFsm.getAffinitySnapshot().affinity
    catFsm.handlePetReaction('cheer', 'happy', 3)
    expect(catFsm.getState()).toBe('micro_reaction')
    expect(catFsm.getAffinitySnapshot().affinity).toBeGreaterThan(affinityAfterThaw)

    // 2. Companion bond hydration restores affinity & active cat sulking lock, and optional petAffinity preserves local affinity
    const hydratedCat = new SpeciesStateMachine('cat', { now: () => fakeNow })
    hydratedCat.hydrateCompanionBond({
      petAffinity: 0.72,
      moodStance: 'sulking',
      coolDownRemainingMs: 12_000
    })
    expect(hydratedCat.getAffinitySnapshot().affinity).toBeCloseTo(0.72, 2)
    expect(hydratedCat.getState()).toBe('cat_ignore_turnaway')
    expect(hydratedCat.isSulkingLocked()).toBe(true)

    // Hydrating sulking stance without petAffinity preserves local affinity and does not reset active turnaway elapsed stage
    hydratedCat.tick({ dtMs: 1200, emotion: 'calm', activity: 'idle', hour: 23 })
    hydratedCat.hydrateCompanionBond({
      moodStance: 'sulking',
      coolDownRemainingMs: 20_000
    })
    expect(hydratedCat.getAffinitySnapshot().affinity).toBeCloseTo(0.72, 2)
    expect(hydratedCat.getState()).toBe('cat_ignore_turnaway')
    const postRehydrateOv = hydratedCat.tick({
      dtMs: 100,
      emotion: 'calm',
      activity: 'idle',
      hour: 23
    })
    expect(postRehydrateOv.anatomyStateOverride).toContain('side-glance')

    // poke_hiss clears any active/suspended microAction and ignores incoming pet_reaction cheer without altering affinity/annoyance
    const hissCat = new SpeciesStateMachine('cat', { rng: () => 0.5, now: () => fakeNow })
    hissCat.handlePetReaction('cheer', 'happy', 1)
    expect(hissCat.getState()).toBe('micro_reaction')
    hissCat.handleInteraction({ type: 'poke', comboCount: 2 })
    expect(hissCat.getState()).toBe('poke_hiss')
    expect(hissCat.isMicroActionActive()).toBe(false)
    const hissSnap = hissCat.getAffinitySnapshot()
    hissCat.handlePetReaction('cheer', 'happy', 2)
    expect(hissCat.getState()).toBe('poke_hiss')
    expect(hissCat.isMicroActionActive()).toBe(false)
    expect(hissCat.getAffinitySnapshot()).toEqual(hissSnap)

    // 3. Slime high recentBounceEnergy >= 0.85 emits slime_stress_bounce (and dedups within 15s)
    const slimeSignals: number[] = []
    const slimeFsm = new SpeciesStateMachine('slime', {
      rng: () => 0.5,
      now: () => fakeNow,
      onCompanionSignal: (signal) => {
        if (signal.kind === 'slime_stress_bounce') {
          slimeSignals.push(signal.bounceEnergy)
        }
      }
    })
    slimeFsm.handleInteraction({ type: 'poke', comboCount: 5 }) // poke_pancake_burst -> recentBounceEnergy=1
    expect(slimeSignals.length).toBe(1)
    expect(slimeSignals[0]).toBeGreaterThanOrEqual(0.85)
    // Immediate repeat within 15s is deduplicated
    fakeNow += 2000
    slimeFsm.handleInteraction({ type: 'poke', comboCount: 5 })
    expect(slimeSignals.length).toBe(1)
  })

  it('Phase 3 OPT-SH-E6: resonates with active/focused/idle desktop rhythm, respects cat sulking & dog focus, and keeps slime side-cling inside [0..64]', () => {
    // 1. Idle work rhythm accelerates doze/nap thresholds gently; active->focused cues curious watch
    const dog = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    const baselineDoze = dog.getEffectiveDozeThresholdMs(14)
    dog.setDesktopWorkRhythm({
      enabled: true,
      state: 'idle',
      idleSeconds: 150,
      continuousActiveMinutes: 0,
      windowSwitchesPerMin: 0,
      sedentaryReminderDue: false
    })
    expect(dog.getEffectiveDozeThresholdMs(14)).toBeLessThan(baselineDoze)

    // Transition idle -> active triggers welcome cue (dog_happy_panting)
    dog.setDesktopWorkRhythm({
      enabled: true,
      state: 'active',
      idleSeconds: 0,
      continuousActiveMinutes: 1,
      windowSwitchesPerMin: 1,
      sedentaryReminderDue: false
    })
    expect(dog.getState()).toBe('dog_happy_panting')

    // Return to base_eager, then active -> focused suppresses daytime 45s dog_attention_beg
    dog.tick({ dtMs: 2600, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(dog.getState()).toBe('base_eager')
    dog.setDesktopWorkRhythm({
      enabled: true,
      state: 'focused',
      idleSeconds: 2,
      continuousActiveMinutes: 15,
      windowSwitchesPerMin: 0.3,
      sedentaryReminderDue: false
    })
    expect(dog.getState()).toBe('dog_head_tilt_curious')
    // Advance past 45s inactivity while focused -> must NOT interrupt user with dog_attention_beg
    dog.tick({ dtMs: 3000, emotion: 'calm', activity: 'idle', hour: 14 })
    dog.tick({ dtMs: 46_000, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(dog.getState()).not.toBe('dog_attention_beg')

    // 60-min sedentary reminder triggers stretch cue gently in base idle
    const freshDog = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    freshDog.setDesktopWorkRhythm({
      enabled: true,
      state: 'focused',
      idleSeconds: 1,
      continuousActiveMinutes: 60,
      windowSwitchesPerMin: 0,
      sedentaryReminderDue: true
    })
    expect(freshDog.getState()).toBe('mini_stretch')

    // 2. Cat cold-war sulking lock is NEVER broken by desktop work rhythm updates
    const fakeNow = 200_000
    const sulkingCat = new SpeciesStateMachine('cat', { rng: () => 0.5, now: () => fakeNow })
    sulkingCat.handleInteraction({ type: 'poke', comboCount: 2 })
    sulkingCat.tick({ dtMs: 1450, emotion: 'calm', activity: 'idle', hour: 23 })
    expect(sulkingCat.getState()).toBe('cat_ignore_turnaway')
    sulkingCat.setDesktopWorkRhythm({
      enabled: true,
      state: 'focused',
      idleSeconds: 0,
      continuousActiveMinutes: 60,
      windowSwitchesPerMin: 0,
      sedentaryReminderDue: true
    })
    expect(sulkingCat.getState()).toBe('cat_ignore_turnaway')

    // 3. Slime side-edge cling produces viscoelastic hug overlay strictly clamped inside [0..64]
    const slime = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    const slimeManifest = getPixelPetManifest('slime')
    const slimeBasePlan = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    for (const surface of ['window-side-left', 'window-side-right'] as const) {
      slime.setDesktopPerchSurface(surface)
      const overlay = slime.tick({ dtMs: 100, emotion: 'calm', activity: 'idle', hour: 14 })
      expect(overlay.extraOffsetX).toBe(surface === 'window-side-left' ? 2 : -2)
      expect(overlay.scaleX).toBeLessThan(1)
      expect(overlay.scaleY).toBeGreaterThan(1)
      const plan = applyIdleOverlayToPlan(slimeBasePlan, overlay)
      const clamped = clampPixelPetTransform(slimeManifest, plan, overlay.scaleX, overlay.scaleY)
      const sil = slimeManifest.silhouetteByFrame[plan.bodyFrame]
      const minX = 32 + (sil.left + clamped.offsetX - 32) * clamped.scaleX
      const maxX = 32 + (sil.right + 1 + clamped.offsetX - 32) * clamped.scaleX
      const minY = 60 + (sil.top + clamped.offsetY - 60) * clamped.scaleY
      const maxY = 60 + (sil.bottom + 1 + clamped.offsetY - 60) * clamped.scaleY
      expect(minX).toBeGreaterThanOrEqual(-0.05)
      expect(maxX).toBeLessThanOrEqual(64.05)
      expect(minY).toBeGreaterThanOrEqual(-0.05)
      expect(maxY).toBeLessThanOrEqual(64.05)
    }
  })

  it('Phase 3 Bug 4: scales sleep thresholds for active/focused/idle rhythm and wakes gracefully from doze/nap on idle->active', () => {
    const expectedWelcome: Record<PixelPetStyle, SpeciesIdleStateId> = {
      cat: 'cat_ear_twitch_alert',
      dog: 'dog_happy_panting',
      slime: 'slime_crown_slip_recover'
    }

    for (const style of PIXEL_PET_STYLES) {
      const profile = getSpeciesProfile(style)

      // 1. Sleep threshold multipliers: disabled/null=1.0, active=3.0, focused=2.0, idle=0.75
      const fsm = new SpeciesStateMachine(style, {
        rng: () => 0.5,
        dozeAfterMs: 75_000,
        napAfterMs: 90_000
      })
      const baseDoze = fsm.getEffectiveDozeThresholdMs(14)
      const baseNap = fsm.getEffectiveNapThresholdMs(14)

      fsm.setDesktopWorkRhythm(
        {
          enabled: true,
          state: 'active',
          idleSeconds: 0,
          continuousActiveMinutes: 2,
          windowSwitchesPerMin: 2,
          sedentaryReminderDue: false
        },
        { suppressCue: true }
      )
      expect(fsm.getEffectiveDozeThresholdMs(14)).toBeCloseTo(baseDoze * 3, 5)
      expect(fsm.getEffectiveNapThresholdMs(14)).toBeCloseTo(baseNap * 3, 5)

      // User actively working for >90s (even past default 75s doze threshold) MUST stay awake!
      fsm.tick({ dtMs: baseDoze + 20_000, emotion: 'calm', activity: 'idle', hour: 14 })
      expect(fsm.getState()).not.toBe(profile.roles.doze)
      expect(fsm.getState()).not.toBe(profile.roles.nap)

      fsm.setDesktopWorkRhythm(
        {
          enabled: true,
          state: 'focused',
          idleSeconds: 3,
          continuousActiveMinutes: 15,
          windowSwitchesPerMin: 0.2,
          sedentaryReminderDue: false
        },
        { suppressCue: true }
      )
      expect(fsm.getEffectiveDozeThresholdMs(14)).toBeCloseTo(baseDoze * 2, 5)
      expect(fsm.getEffectiveNapThresholdMs(14)).toBeCloseTo(baseNap * 2, 5)

      // Focused user working >1.2x baseline stays awake too
      const focusedFsm = new SpeciesStateMachine(style, {
        rng: () => 0.5,
        dozeAfterMs: 75_000,
        napAfterMs: 90_000
      })
      focusedFsm.setDesktopWorkRhythm(
        {
          enabled: true,
          state: 'focused',
          idleSeconds: 1,
          continuousActiveMinutes: 10,
          windowSwitchesPerMin: 0.1,
          sedentaryReminderDue: false
        },
        { suppressCue: true }
      )
      focusedFsm.tick({ dtMs: baseDoze * 1.4, emotion: 'calm', activity: 'idle', hour: 14 })
      expect(focusedFsm.getState()).not.toBe(profile.roles.doze)
      expect(focusedFsm.getState()).not.toBe(profile.roles.nap)

      // Disabling work rhythm restores 1.0x baseline
      fsm.setDesktopWorkRhythm(
        {
          enabled: false,
          state: 'active',
          idleSeconds: 0,
          continuousActiveMinutes: 0,
          windowSwitchesPerMin: 0,
          sedentaryReminderDue: false
        },
        { suppressCue: true }
      )
      expect(fsm.getEffectiveDozeThresholdMs(14)).toBeCloseTo(baseDoze, 5)
      expect(fsm.getEffectiveNapThresholdMs(14)).toBeCloseTo(baseNap, 5)

      // 2. Graceful idle -> active wake from BOTH autonomous doze AND deep nap (NOT startled_wake)
      for (const sleepTarget of ['doze', 'nap'] as const) {
        const wakeFsm = new SpeciesStateMachine(style, {
          rng: () => 0.5,
          dozeAfterMs: 10_000,
          napAfterMs: 20_000
        })
        wakeFsm.setDesktopWorkRhythm(
          {
            enabled: true,
            state: 'idle',
            idleSeconds: 180,
            continuousActiveMinutes: 0,
            windowSwitchesPerMin: 0,
            sedentaryReminderDue: false
          },
          { suppressCue: true }
        )

        const targetSleepState = sleepTarget === 'doze' ? profile.roles.doze : profile.roles.nap
        const dozeWaitMs = wakeFsm.getEffectiveDozeThresholdMs(14) + 500
        const napWaitMs = wakeFsm.getEffectiveNapThresholdMs(14) + 500
        wakeFsm.tick({ dtMs: dozeWaitMs, emotion: 'calm', activity: 'idle', hour: 14 })
        if (sleepTarget === 'nap') {
          wakeFsm.tick({
            dtMs: Math.max(500, napWaitMs - dozeWaitMs),
            emotion: 'calm',
            activity: 'idle',
            hour: 14
          })
        }
        expect(wakeFsm.getState()).toBe(targetSleepState)

        // Retain sleep via calm/happy background reaction before user returns
        wakeFsm.handlePetReaction('none', 'happy', 1)
        expect(wakeFsm.getState()).toBe(targetSleepState)

        // User returns to the computer (idle -> active): wakes gracefully into species welcome state!
        wakeFsm.setDesktopWorkRhythm({
          enabled: true,
          state: 'active',
          idleSeconds: 0,
          continuousActiveMinutes: 0,
          windowSwitchesPerMin: 1,
          sedentaryReminderDue: false
        })
        expect(wakeFsm.getState()).toBe(expectedWelcome[style])
        expect(wakeFsm.getState()).not.toBe('startled_wake')

        // Even while emotion remains 'happy' (retained across sleep), frame-0 and mid-animation ticks MUST keep playing welcome state!
        const frame0Overlay = wakeFsm.tick({
          dtMs: 0,
          emotion: 'happy',
          activity: 'idle',
          hour: 14
        })
        expect(frame0Overlay.state).toBe(expectedWelcome[style])
        const midOverlay = wakeFsm.tick({ dtMs: 400, emotion: 'happy', activity: 'idle', hour: 14 })
        expect(midOverlay.state).toBe(expectedWelcome[style])

        // After welcome animation finishes, inactivityMs was reset so pet settles awake into base_* (not back into sleep!)
        wakeFsm.tick({ dtMs: 3500, emotion: 'happy', activity: 'idle', hour: 14 })
        expect(wakeFsm.getState()).toBe(profile.roles.base)
      }
    }

    // 2b. Driving desktopWorkRhythm directly through tick() also wakes gracefully from sleep on idle -> active
    const tickWakeCat = new SpeciesStateMachine('cat', {
      rng: () => 0.5,
      dozeAfterMs: 10_000,
      napAfterMs: 20_000
    })
    tickWakeCat.tick({
      dtMs: 12_000,
      emotion: 'calm',
      activity: 'idle',
      hour: 14,
      desktopWorkRhythm: {
        enabled: true,
        state: 'idle',
        idleSeconds: 180,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: false
      }
    })
    expect(tickWakeCat.getState()).toBe('dozing')
    const tickWakeOverlay = tickWakeCat.tick({
      dtMs: 16,
      emotion: 'happy',
      activity: 'idle',
      hour: 14,
      desktopWorkRhythm: {
        enabled: true,
        state: 'active',
        idleSeconds: 0,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 1,
        sedentaryReminderDue: false
      }
    })
    expect(tickWakeOverlay.state).toBe('cat_ear_twitch_alert')

    // 3. Guards: previewForcedSleep and powerPaused MUST NOT be interrupted by idle -> active
    const previewNapCat = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    previewNapCat.setDesktopWorkRhythm(
      {
        enabled: true,
        state: 'idle',
        idleSeconds: 200,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: false
      },
      { suppressCue: true }
    )
    previewNapCat.handleInteraction({ type: 'preview-action', action: 'napping' })
    expect(previewNapCat.getState()).toBe('cat_loaf_nap')
    previewNapCat.setDesktopWorkRhythm({
      enabled: true,
      state: 'active',
      idleSeconds: 0,
      continuousActiveMinutes: 0,
      windowSwitchesPerMin: 1,
      sedentaryReminderDue: false
    })
    expect(previewNapCat.getState()).toBe('cat_loaf_nap')

    const pausedDog = new SpeciesStateMachine('dog', {
      rng: () => 0.5,
      dozeAfterMs: 5000,
      napAfterMs: 10_000
    })
    pausedDog.setDesktopWorkRhythm(
      {
        enabled: true,
        state: 'idle',
        idleSeconds: 200,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: false
      },
      { suppressCue: true }
    )
    const dogDozeRole = getSpeciesProfile('dog').roles.doze
    pausedDog.tick({ dtMs: 12_000, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(pausedDog.getState()).toBe(dogDozeRole)
    pausedDog.setPowerPaused(true)
    pausedDog.setDesktopWorkRhythm({
      enabled: true,
      state: 'active',
      idleSeconds: 0,
      continuousActiveMinutes: 0,
      windowSwitchesPerMin: 1,
      sedentaryReminderDue: false
    })
    expect(pausedDog.getState()).toBe(dogDozeRole)

    // 4. Autonomous micro-idle slime_doze_puddle also wakes cleanly on idle -> active without microIdlePuddleActive leaking
    const microPuddleSlime = new SpeciesStateMachine('slime', {
      rng: () => 0.19,
      dozeAfterMs: 75_000,
      napAfterMs: 90_000
    })
    microPuddleSlime.setDesktopWorkRhythm(
      {
        enabled: true,
        state: 'idle',
        idleSeconds: 120,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: false
      },
      { suppressCue: true }
    )
    let enteredMicroPuddle = false
    for (let i = 0; i < 40; i += 1) {
      const ov = microPuddleSlime.tick({ dtMs: 1000, emotion: 'calm', activity: 'idle', hour: 14 })
      if (ov.state === 'slime_doze_puddle') {
        enteredMicroPuddle = true
        break
      }
    }
    expect(enteredMicroPuddle).toBe(true)
    microPuddleSlime.setDesktopWorkRhythm({
      enabled: true,
      state: 'active',
      idleSeconds: 0,
      continuousActiveMinutes: 0,
      windowSwitchesPerMin: 1,
      sedentaryReminderDue: false
    })
    expect(microPuddleSlime.getState()).toBe('slime_crown_slip_recover')
    microPuddleSlime.tick({ dtMs: 3000, emotion: 'calm', activity: 'idle', hour: 14 })
    expect(microPuddleSlime.getState()).toBe('base_jiggle')
  })
})
