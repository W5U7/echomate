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

  it('differentiates species wall collision impulses, feline airborne wall-kick, and gentle slime wall-bonk detection', () => {
    const start: GravityBodyState = { x: bounds.maxX - 4, y: 200, vx: 900, vy: 280, elapsedMs: 0 }

    const catStep = stepGravityBody(start, bounds, getGravityPhysicsProfile('cat'), 0.016)
    const dogStep = stepGravityBody(start, bounds, getGravityPhysicsProfile('dog'), 0.016)
    const slimeStep = stepGravityBody(start, bounds, getGravityPhysicsProfile('slime'), 0.016)

    // Slime has strongest elastic horizontal rebound, dog medium, cat controlled
    expect(Math.abs(slimeStep.body.vx)).toBeGreaterThan(Math.abs(dogStep.body.vx))
    expect(Math.abs(dogStep.body.vx)).toBeGreaterThan(Math.abs(catStep.body.vx))

    // Cat airborne paw-brace kick redirects downward plunge slightly upward while slime viscous contact damps downward slip
    expect(catStep.body.vy).toBeLessThan(0)
    expect(slimeStep.body.vy).toBeLessThan(dogStep.body.vy)
    expect(slimeStep.body.vy).toBeGreaterThan(0)

    // Gentle wall tap (95 px/s): slime's soft gel emits wall-bonk (>=85), cat/dog stay silent (<110)
    const gentleTap: GravityBodyState = { x: bounds.minX + 1, y: 220, vx: -95, vy: 0, elapsedMs: 0 }
    const slimeTap = stepGravityBody(gentleTap, bounds, getGravityPhysicsProfile('slime'), 0.016)
    const catTap = stepGravityBody(gentleTap, bounds, getGravityPhysicsProfile('cat'), 0.016)
    expect(slimeTap.events.some((e) => e.phase === 'wall-bonk')).toBe(true)
    expect(catTap.events.some((e) => e.phase === 'wall-bonk')).toBe(false)
  })

  it('gives cat crisp 4-paw floor braking vs glossy slime glide and settles cleanly after high-speed wall ricochets', () => {
    const measureSlideDistance = (style: 'cat' | 'dog' | 'slime'): number => {
      const profile = getGravityPhysicsProfile(style)
      let body: GravityBodyState = {
        x: bounds.minX + 20,
        y: bounds.maxY,
        vx: 600,
        vy: 0,
        elapsedMs: 0
      }
      for (let i = 0; i < 400; i += 1) {
        const step = stepGravityBody(body, bounds, profile, 0.016)
        body = step.body
        if (step.settled) break
      }
      return body.x - (bounds.minX + 20)
    }

    const catDist = measureSlideDistance('cat')
    const dogDist = measureSlideDistance('dog')
    const slimeDist = measureSlideDistance('slime')
    expect(slimeDist).toBeGreaterThan(dogDist)
    expect(dogDist).toBeGreaterThan(catDist)

    // Cat thrown at max horizontal speed into a wall still settles cleanly without oscillating forever
    const catProfile = getGravityPhysicsProfile('cat')
    let catBody: GravityBodyState = {
      x: bounds.maxX - 20,
      y: 180,
      vx: 1900,
      vy: -200,
      elapsedMs: 0
    }
    let settled = false
    let wallBonks = 0
    for (let i = 0; i < 600 && !settled; i += 1) {
      const step = stepGravityBody(catBody, bounds, catProfile, 0.016)
      catBody = step.body
      wallBonks += step.events.filter((e) => e.phase === 'wall-bonk').length
      settled = step.settled
    }
    expect(wallBonks).toBeGreaterThanOrEqual(1)
    expect(settled).toBe(true)
    expect(catBody.elapsedMs).toBeLessThan(8500)

    // Ceiling bonk rebounds downward with damped horizontal velocity and emits wall-bonk
    const ceilingStep = stepGravityBody(
      { x: 600, y: bounds.minY + 2, vx: 600, vy: -800, elapsedMs: 0 },
      bounds,
      getGravityPhysicsProfile('slime'),
      0.016
    )
    expect(ceilingStep.body.y).toBe(bounds.minY)
    expect(ceilingStep.body.vy).toBeGreaterThan(0)
    expect(ceilingStep.body.vx).toBeGreaterThan(0)
    const ceilingEvt = ceilingStep.events.find((e) => e.phase === 'wall-bonk')
    expect(ceilingEvt).toBeDefined()
    expect(ceilingEvt!.vx).toBeGreaterThan(0)
    expect(ceilingEvt!.vy).toBeCloseTo(
      ceilingEvt!.impactSpeed * getGravityPhysicsProfile('slime').ceilingRestitution,
      0
    )

    // Floor-sliding side-wall collision clamps floor-supported vertical velocity to 0 in emitted wall-bonk
    for (const style of ['cat', 'dog', 'slime'] as const) {
      const floorSlideHit = stepGravityBody(
        { x: bounds.maxX - 4, y: bounds.maxY, vx: 900, vy: 0, elapsedMs: 0 },
        bounds,
        getGravityPhysicsProfile(style),
        0.016
      )
      const wallEvt = floorSlideHit.events.find((e) => e.phase === 'wall-bonk')
      expect(wallEvt).toBeDefined()
      expect(wallEvt!.vx).toBeLessThan(0)
      expect(wallEvt!.vy).toBe(0)
    }
  })
})
