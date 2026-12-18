import { describe, expect, it } from 'vitest'

import { IdleBehaviorDirector } from './idleBehaviorDirector'
import { MAX_PIXEL_PARTICLES, pushPixelParticle, stepPixelParticles } from './pixelPetParticles'

function makeSequenceRng(values: number[]): () => number {
  let index = 0
  return () => {
    const val = values[index % values.length]
    index += 1
    return val
  }
}

describe('IdleBehaviorDirector & PixelParticles (Phase 1)', () => {
  it('runs asymmetric breathing and irregular blinks during calm base idle', () => {
    const director = new IdleBehaviorDirector({
      rng: makeSequenceRng([0.5, 0.0, 0.1, 0.5])
    })

    // First tick in base state: relaxed breath
    const t0 = director.tick({ dtMs: 100, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(t0.state).toBe('base')
    expect(t0.scaleY).toBeGreaterThanOrEqual(1)

    // Peak inhale (~800ms into 1950ms cycle) stretches subtly upward
    const peak = director.tick({ dtMs: 700, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(peak.state).toBe('base')
    expect(peak.scaleY).toBeGreaterThan(1.01)
    expect(peak.scaleX).toBeLessThan(1)
    expect(peak.bodyFrameOverride).toBe('normal_1')

    // Advance past nextBlinkInMs (~2200ms) -> blink triggers
    let sawBlink = false
    for (let i = 0; i < 30; i++) {
      const frame = director.tick({ dtMs: 100, style: 'cat', emotion: 'calm', activity: 'idle' })
      if (frame.eyeStyleOverride === 'blink') {
        sawBlink = true
        break
      }
    }
    expect(sawBlink).toBe(true)
  })

  it('transitions through look_around, yawn (spawning tear), and mini_stretch cleanly', () => {
    const director = new IdleBehaviorDirector({ rng: () => 0.1 })

    // Trigger look_around -> pupil shifts left or right then returns to base
    director.triggerBehavior('look_around')
    const glance = director.tick({ dtMs: 400, style: 'dog', emotion: 'calm', activity: 'idle' })
    expect(glance.state).toBe('look_around')
    expect(Math.abs(glance.pupilOffsetX)).toBe(1)

    const backToBase = director.tick({
      dtMs: 2200,
      style: 'dog',
      emotion: 'calm',
      activity: 'idle'
    })
    expect(backToBase.state).toBe('base')

    // Trigger yawn -> mouth opens wide and tear particle spawns
    director.triggerBehavior('yawn')
    const yawnPeak = director.tick({
      dtMs: 800,
      style: 'cat',
      emotion: 'calm',
      activity: 'idle'
    })
    expect(yawnPeak.state).toBe('yawn')
    expect(yawnPeak.mouthStyleOverride).toBe('talk-open')
    expect(director.getParticles().some((p) => p.kind === 'tear')).toBe(true)

    // Trigger mini_stretch -> elastic squash/stretch scales depart from 1
    director.triggerBehavior('mini_stretch')
    const stretchPeak = director.tick({
      dtMs: 750,
      style: 'slime',
      emotion: 'calm',
      activity: 'idle'
    })
    expect(stretchPeak.state).toBe('mini_stretch')
    expect(stretchPeak.scaleY).toBeGreaterThan(1.05)
    expect(stretchPeak.scaleX).toBeLessThan(0.96)
  })

  it('enters dozing then napping with floating Zzz particles, and startles awake on interaction or chat', () => {
    const director = new IdleBehaviorDirector({
      rng: () => 0.5,
      dozeAfterMs: 1000,
      napAfterMs: 2000
    })

    const dozing = director.tick({ dtMs: 1100, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(dozing.state).toBe('dozing')
    expect(dozing.suppressAmbientVfx).toBe(true)

    const napping = director.tick({ dtMs: 1000, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(napping.state).toBe('napping')
    expect(napping.eyeStyleOverride).toBe('blink')

    // Advance enough for Zzz particle spawn
    director.tick({ dtMs: 400, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(director.getParticles().some((p) => p.kind === 'zzz')).toBe(true)

    // User interaction interrupts nap with startled_wake hop
    director.notifyInteraction()
    const wake = director.tick({ dtMs: 120, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(wake.state).toBe('startled_wake')
    expect(wake.extraOffsetY).toBeLessThan(0)
    expect(wake.eyeStyleOverride).toBe('error-wide')

    // Non-idle activity (talking/thinking/error) strictly overrides idle director
    director.triggerBehavior('napping')
    const talking = director.tick({
      dtMs: 100,
      style: 'cat',
      emotion: 'happy',
      activity: 'talking'
    })
    expect(talking.state).toBe('base')
    expect(director.getState()).toBe('base')
  })

  it('enforces particle cap and ages out expired particles cleanly', () => {
    const particles: ReturnType<typeof pushPixelParticle>[] = []
    for (let i = 0; i < MAX_PIXEL_PARTICLES + 4; i++) {
      pushPixelParticle(particles, { kind: 'heart', x: 30, y: 20, maxAgeMs: 500 })
    }
    expect(particles.length).toBe(MAX_PIXEL_PARTICLES)

    stepPixelParticles(particles, 600)
    expect(particles.length).toBe(0)
  })

  it('handles cursor look-at with deadzone, headpat hearts, poke combo, and drag/drop physics (Phase 2)', () => {
    const director = new IdleBehaviorDirector({ rng: () => 0.5 })

    // Cursor inside deadzone keeps gaze centered; outside shifts pupil
    director.handleInteraction({ type: 'pointer-look', dx: 0.1, dy: -0.1 }, 'cat')
    const centerFrame = director.tick({ dtMs: 16, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(centerFrame.pupilOffsetX).toBe(0)
    expect(centerFrame.pupilOffsetY).toBe(0)

    director.handleInteraction({ type: 'pointer-look', dx: 0.8, dy: -0.7 }, 'cat')
    const rightUp = director.tick({ dtMs: 16, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(rightUp.pupilOffsetX).toBe(1)
    expect(rightUp.pupilOffsetY).toBe(-1)

    director.handleInteraction({ type: 'pointer-clear' }, 'cat')
    const cleared = director.tick({ dtMs: 16, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(cleared.pupilOffsetX).toBe(0)

    // Headpat spawns heart particles and renders happy welcoming squish
    director.handleInteraction({ type: 'headpat' }, 'dog')
    const pat = director.tick({ dtMs: 50, style: 'dog', emotion: 'calm', activity: 'idle' })
    expect(pat.state).toBe('headpat')
    expect(pat.eyeStyleOverride).toBe('happy')
    expect(pat.scaleX).toBeGreaterThan(1.04)
    expect(director.getParticles().some((p) => p.kind === 'heart')).toBe(true)

    // Single poke vs 3-combo angry poke on slime (pancake squish -> boing!)
    director.handleInteraction({ type: 'poke', comboCount: 1 }, 'slime')
    const singlePoke = director.tick({
      dtMs: 60,
      style: 'slime',
      emotion: 'calm',
      activity: 'idle'
    })
    expect(singlePoke.state).toBe('poke')

    director.handleInteraction({ type: 'poke', comboCount: 3 }, 'slime')
    const comboSquish = director.tick({
      dtMs: 120,
      style: 'slime',
      emotion: 'calm',
      activity: 'idle'
    })
    expect(comboSquish.state).toBe('poke_angry')
    expect(comboSquish.scaleX).toBeGreaterThan(1.15)
    expect(comboSquish.scaleY).toBeLessThan(0.8)

    // Drag dangle responds to velocity sway, then drop_bounce squashes on landing
    director.handleInteraction({ type: 'drag-start' }, 'cat')
    director.handleInteraction({ type: 'drag-move', velocityX: 25 }, 'cat')
    const dangling = director.tick({ dtMs: 50, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(dangling.state).toBe('drag_dangle')
    expect(dangling.eyeStyleOverride).toBe('error-wide')
    expect(dangling.scaleY).toBeGreaterThan(1.05)

    director.handleInteraction({ type: 'drag-end' }, 'cat')
    const landing = director.tick({ dtMs: 50, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(landing.state).toBe('drop_bounce')
    expect(landing.scaleX).toBeGreaterThan(1.08)
    expect(landing.scaleY).toBeLessThan(0.92)
  })

  it('plays dedicated species easter eggs, sleep loaf/cushion frames, and late-night circadian sleepiness (Phase 3)', () => {
    const director = new IdleBehaviorDirector({
      rng: () => 0.5,
      dozeAfterMs: 1000,
      napAfterMs: 2000
    })

    // Cat species_a (grooming) & species_b (butterfly chase)
    director.handleInteraction({ type: 'preview-action', action: 'species_special' }, 'cat')
    const catGroom = director.tick({ dtMs: 100, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(catGroom.state).toBe('species_a')
    expect(catGroom.bodyFrameOverride).toBe('special_0')

    director.handleInteraction({ type: 'preview-action', action: 'species_special' }, 'cat')
    const catButterfly = director.tick({
      dtMs: 1200,
      style: 'cat',
      emotion: 'calm',
      activity: 'idle'
    })
    expect(catButterfly.state).toBe('species_b')
    expect(catButterfly.bodyFrameOverride).toBe('special_1')
    expect(director.getParticles().some((p) => p.kind === 'butterfly')).toBe(true)

    // Dog species_a (Shiba head-tilt '?') & species_b (panting fast-wag)
    director.triggerBehavior('species_a')
    const dogTilt = director.tick({ dtMs: 320, style: 'dog', emotion: 'calm', activity: 'idle' })
    expect(dogTilt.bodyFrameOverride).toBe('special_0')
    expect(director.getParticles().some((p) => p.kind === 'question')).toBe(true)

    director.triggerBehavior('species_b')
    const dogPant = director.tick({ dtMs: 50, style: 'dog', emotion: 'calm', activity: 'idle' })
    expect(dogPant.mouthStyleOverride).toBe('tongue')

    // Slime species_a (crown slip -> boing back) & species_b (belly star -> star + bubble pop)
    director.triggerBehavior('species_a')
    const crownSlipped = director.tick({
      dtMs: 400,
      style: 'slime',
      emotion: 'calm',
      activity: 'idle'
    })
    expect(crownSlipped.bodyFrameOverride).toBe('special_0')

    director.triggerBehavior('species_b')
    const bellyStar = director.tick({
      dtMs: 500,
      style: 'slime',
      emotion: 'calm',
      activity: 'idle'
    })
    expect(bellyStar.bodyFrameOverride).toBe('special_1')
    director.tick({ dtMs: 1200, style: 'slime', emotion: 'calm', activity: 'idle' })
    expect(director.getParticles().some((p) => p.kind === 'star')).toBe(true)
    expect(director.getParticles().some((p) => p.kind === 'bubble')).toBe(true)

    // Dedicated sleep frame & late-night accelerated dozing threshold (0.65x)
    director.reset()
    const lateNightDoze = director.tick({
      dtMs: 700,
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      hour: 1
    })
    expect(lateNightDoze.state).toBe('dozing')

    director.triggerBehavior('napping')
    const catLoafNap = director.tick({ dtMs: 100, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(catLoafNap.bodyFrameOverride).toBe('sleep')
  })

  it('reacts to gravity physics fall, bounce, wall-bonk, land events and workbench gravity_drop preview', () => {
    const director = new IdleBehaviorDirector({ rng: () => 0.5 })

    director.handleInteraction(
      { type: 'physics-event', phase: 'fall', impactSpeed: 0, vx: 320, vy: 500 },
      'slime'
    )
    const falling = director.tick({ dtMs: 32, style: 'slime', emotion: 'calm', activity: 'idle' })
    expect(falling.state).toBe('physics_fall')
    expect(falling.scaleY).toBeGreaterThan(1.06)
    expect(falling.eyeStyleOverride).toBe('error-wide')

    director.handleInteraction(
      { type: 'physics-event', phase: 'bounce', impactSpeed: 760, vx: 220, vy: -520 },
      'slime'
    )
    const bounced = director.tick({ dtMs: 60, style: 'slime', emotion: 'calm', activity: 'idle' })
    expect(bounced.state).toBe('physics_bounce')
    expect(bounced.scaleX).toBeGreaterThan(1.1)
    expect(bounced.scaleY).toBeLessThan(0.9)
    expect(director.getParticles().some((p) => p.kind === 'bubble')).toBe(true)

    director.handleInteraction(
      { type: 'physics-event', phase: 'wall-bonk', impactSpeed: 540, vx: -360, vy: -120 },
      'cat'
    )
    const bonked = director.tick({ dtMs: 50, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(bonked.state).toBe('physics_bounce')
    expect(bonked.scaleX).toBeLessThan(0.96)
    expect(bonked.scaleY).toBeGreaterThan(1.03)

    director.handleInteraction(
      { type: 'physics-event', phase: 'land', impactSpeed: 90, vx: 0, vy: 0 },
      'cat'
    )
    const landed = director.tick({ dtMs: 60, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(landed.state).toBe('physics_land')
    const settled = director.tick({ dtMs: 420, style: 'cat', emotion: 'calm', activity: 'idle' })
    expect(settled.state).toBe('base')

    // Workbench gravity_drop preview bounces and settles cleanly
    director.handleInteraction({ type: 'preview-action', action: 'gravity_drop' }, 'slime')
    const midAir = director.tick({ dtMs: 16, style: 'slime', emotion: 'calm', activity: 'idle' })
    expect(midAir.state).toBe('gravity_preview')
    expect(midAir.extraOffsetY).toBeLessThan(-10)

    let sawBounceParticle = false
    for (let i = 0; i < 200; i += 1) {
      director.tick({ dtMs: 25, style: 'slime', emotion: 'calm', activity: 'idle' })
      if (director.getParticles().some((p) => p.kind === 'bubble')) sawBounceParticle = true
      if (director.getState() === 'base') break
    }
    expect(sawBounceParticle).toBe(true)
    expect(director.getState()).toBe('base')
  })

  it('never leaks cat-w mouth onto dog or slime across all idle director states and differentiates poke combo thresholds', () => {
    const director = new IdleBehaviorDirector({ rng: () => 0.5 })

    // Species-specific poke angry thresholds: cat=2, slime=3, dog=4
    director.handleInteraction({ type: 'poke', comboCount: 1 }, 'cat')
    expect(director.getState()).toBe('poke')
    director.handleInteraction({ type: 'poke', comboCount: 2 }, 'cat')
    expect(director.getState()).toBe('poke_angry')

    director.reset()
    director.handleInteraction({ type: 'poke', comboCount: 2 }, 'slime')
    expect(director.getState()).toBe('poke')
    director.handleInteraction({ type: 'poke', comboCount: 3 }, 'slime')
    expect(director.getState()).toBe('poke_angry')

    director.reset()
    director.handleInteraction({ type: 'poke', comboCount: 3 }, 'dog')
    expect(director.getState()).toBe('poke')
    director.handleInteraction({ type: 'poke', comboCount: 4 }, 'dog')
    expect(director.getState()).toBe('poke_angry')

    // Dog species_b alternates between 'tongue' and 'dog-pant' across wag frames
    director.reset()
    director.triggerBehavior('species_b')
    const wagA = director.tick({ dtMs: 50, style: 'dog', emotion: 'calm', activity: 'idle' })
    const wagB = director.tick({ dtMs: 140, style: 'dog', emotion: 'calm', activity: 'idle' })
    expect(wagA.mouthStyleOverride).toBe('tongue')
    expect(wagB.mouthStyleOverride).toBe('dog-pant')

    // Sweep every timed/interactive/physical state for dog and slime -> zero cat-w leaks
    const previewTriggers = [
      'headpat',
      'poke',
      'poke_angry',
      'napping',
      'yawn',
      'mini_stretch',
      'species_special',
      'species_special',
      'gravity_drop'
    ] as const

    for (const style of ['dog', 'slime'] as const) {
      director.reset()
      for (const action of previewTriggers) {
        director.handleInteraction({ type: 'preview-action', action }, style)
        for (let step = 0; step < 60; step += 1) {
          const overlay = director.tick({ dtMs: 50, style, emotion: 'calm', activity: 'idle' })
          expect(overlay.mouthStyleOverride).not.toBe('cat-w')
        }
      }

      // Also verify drag/drop and desktop physics states
      director.reset()
      director.handleInteraction({ type: 'drag-start' }, style)
      director.handleInteraction({ type: 'drag-move', velocityX: 20 }, style)
      expect(
        director.tick({ dtMs: 50, style, emotion: 'calm', activity: 'idle' }).mouthStyleOverride
      ).not.toBe('cat-w')
      director.handleInteraction({ type: 'drag-end' }, style)
      for (let step = 0; step < 10; step += 1) {
        expect(
          director.tick({ dtMs: 40, style, emotion: 'calm', activity: 'idle' }).mouthStyleOverride
        ).not.toBe('cat-w')
      }

      for (const phase of ['fall', 'bounce', 'wall-bonk', 'land'] as const) {
        director.handleInteraction(
          { type: 'physics-event', phase, impactSpeed: 500, vx: 120, vy: 200 },
          style
        )
        for (let step = 0; step < 12; step += 1) {
          expect(
            director.tick({ dtMs: 45, style, emotion: 'calm', activity: 'idle' }).mouthStyleOverride
          ).not.toBe('cat-w')
        }
      }

      // Verify startled_wake
      director.triggerBehavior('napping')
      director.notifyInteraction()
      for (let step = 0; step < 12; step += 1) {
        expect(
          director.tick({ dtMs: 45, style, emotion: 'calm', activity: 'idle' }).mouthStyleOverride
        ).not.toBe('cat-w')
      }
    }
  })
})
