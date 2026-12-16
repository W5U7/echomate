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
})
