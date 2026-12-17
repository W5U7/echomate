import { describe, expect, it } from 'vitest'

import {
  DragVelocityTracker,
  getGravityPhysicsProfile,
  needsGravitySimulation,
  resolveGravityPlayBounds,
  stepGravityBody,
  type GravityBodyState
} from './live2DPetGravityPhysics'

describe('live2DPetGravityPhysics', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1040 }
  const windowSize = { width: 360, height: 520 }
  const bounds = resolveGravityPlayBounds(workArea, windowSize)

  it('drops freely under gravity, bounces on the floor, and eventually settles cleanly', () => {
    const profile = getGravityPhysicsProfile('cat')
    let body: GravityBodyState = { x: 800, y: 120, vx: 0, vy: 0, elapsedMs: 0 }
    let bounceCount = 0
    let landed = false

    for (let i = 0; i < 400 && !landed; i += 1) {
      const result = stepGravityBody(body, bounds, profile, 0.016)
      body = result.body
      for (const evt of result.events) {
        if (evt.phase === 'bounce') bounceCount += 1
        if (evt.phase === 'land') landed = true
      }
      if (result.settled) landed = true
    }

    expect(bounceCount).toBeGreaterThanOrEqual(2)
    expect(landed).toBe(true)
    expect(body.y).toBe(bounds.maxY)
    expect(body.vy).toBe(0)
  })

  it('gives slime noticeably more elastic floor bounces than cat from the same drop height', () => {
    const countBounces = (style: 'cat' | 'slime'): number => {
      const profile = getGravityPhysicsProfile(style)
      let body: GravityBodyState = { x: 800, y: 80, vx: 0, vy: 0, elapsedMs: 0 }
      let bounces = 0
      for (let i = 0; i < 600; i += 1) {
        const result = stepGravityBody(body, bounds, profile, 0.016)
        body = result.body
        bounces += result.events.filter((e) => e.phase === 'bounce').length
        if (result.settled) break
      }
      return bounces
    }

    const catBounces = countBounces('cat')
    const slimeBounces = countBounces('slime')
    expect(slimeBounces).toBeGreaterThan(catBounces)
  })

  it('rebounds horizontally off left and right screen edges with wall-bonk events', () => {
    const profile = getGravityPhysicsProfile('dog')
    let body: GravityBodyState = { x: bounds.maxX - 10, y: 200, vx: 1400, vy: 0, elapsedMs: 0 }

    const step = stepGravityBody(body, bounds, profile, 0.016)
    body = step.body

    expect(body.x).toBe(bounds.maxX)
    expect(body.vx).toBeLessThan(0)
    expect(step.events.some((e) => e.phase === 'wall-bonk')).toBe(true)
  })

  it('tracks flick throw velocity and drops velocity to zero when held still before release', () => {
    const tracker = new DragVelocityTracker()
    tracker.reset({ x: 400, y: 300, timestampMs: 1000 })
    tracker.record(460, 260, 1050)
    tracker.record(520, 220, 1100)

    const fastRelease = tracker.computeReleaseVelocity(1110)
    expect(fastRelease.vx).toBeGreaterThan(800)
    expect(fastRelease.vy).toBeLessThan(-500)

    // Holding still for > 100ms before releasing drops cleanly without accidental sideways fling
    const heldStillRelease = tracker.computeReleaseVelocity(1260)
    expect(heldStillRelease).toEqual({ vx: 0, vy: 0 })
  })

  it('skips simulation only when already resting motionless on the floor', () => {
    const profile = getGravityPhysicsProfile('cat')
    expect(needsGravitySimulation({ x: 500, y: bounds.maxY, vx: 0, vy: 0 }, bounds, profile)).toBe(
      false
    )
    expect(
      needsGravitySimulation({ x: 500, y: bounds.maxY - 40, vx: 0, vy: 0 }, bounds, profile)
    ).toBe(true)
    expect(
      needsGravitySimulation({ x: 500, y: bounds.maxY, vx: 400, vy: 0 }, bounds, profile)
    ).toBe(true)
  })
})
