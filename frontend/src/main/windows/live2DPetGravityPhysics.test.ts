import { describe, expect, it } from 'vitest'

import {
  resolveLive2DPetBounds,
  resolveScaledLive2DPetBounds,
  type Live2DPetScreenGeometryPort
} from './live2DPetGeometry'
import {
  DragVelocityTracker,
  computeWindowViewportInsets,
  findSnapPerchSurface,
  getGravityPhysicsProfile,
  needsGravitySimulation,
  resolveGravityPlayBounds,
  resolvePetBodyCollisionInsets,
  resolvePetBodyScreenRect,
  resolveWindowPerchSurfaces,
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

  it('settles cleanly after high-speed wall ricochets and clamps ceiling and floor-slide collisions', () => {
    // High-speed throw into wall settles cleanly without oscillating forever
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

  it('Phase 3: computes true body-inset collision bounds across species, scales, win32 and darwin', () => {
    for (const style of ['cat', 'dog', 'slime'] as const) {
      const insetsWin = resolvePetBodyCollisionInsets(windowSize, style, { platform: 'win32' })
      const insetsMac = resolvePetBodyCollisionInsets(windowSize, style, { platform: 'darwin' })

      // Sum of transparent margins + opaque body equals window dimensions exactly
      expect(insetsWin.left + insetsWin.bodyWidth + insetsWin.right).toBe(windowSize.width)
      expect(insetsWin.top + insetsWin.bodyHeight + insetsWin.bottom).toBe(windowSize.height)
      // Transparent side padding is compensated so opaque body kisses screen left/right edges
      expect(insetsWin.left).toBeGreaterThanOrEqual(80)
      expect(insetsWin.right).toBeGreaterThanOrEqual(64)
      expect(insetsWin.bottom).toBeGreaterThan(16)
      // macOS caps ceiling overhang more conservatively to avoid fighting top menu bar
      expect(insetsMac.ceilingInset).toBeLessThanOrEqual(insetsWin.ceilingInset)

      const bodyBounds = resolveGravityPlayBounds(workArea, windowSize, {
        style,
        platform: 'win32'
      })
      // At minX, pet body left edge == workArea.x; at maxX, pet body right edge == workArea right
      expect(bodyBounds.minX + insetsWin.left).toBe(workArea.x)
      expect(bodyBounds.maxX + windowSize.width - insetsWin.right).toBe(workArea.x + workArea.width)
      // At maxY, pet feet rest exactly on taskbar/dock top edge
      expect(bodyBounds.maxY + windowSize.height - insetsWin.bottom).toBe(
        workArea.y + workArea.height
      )
    }
  })

  it('Phase 3: perches cat on foreground window top bar, lets fast dog reach taskbar, and lets slime cling to window sides', () => {
    const foregroundWindow = { x: 400, y: 360, width: 960, height: 600 }

    // 1. Cat drops onto foreground window top bar and settles cleanly perched
    const catBounds = resolveGravityPlayBounds(workArea, windowSize, {
      style: 'cat',
      platform: 'win32'
    })
    const catSurfaces = resolveWindowPerchSurfaces(
      foregroundWindow,
      workArea,
      windowSize,
      'cat',
      catBounds,
      { id: 'win-code', platform: 'win32' }
    )
    const topLedge = catSurfaces.find((s) => s.kind === 'window-top')
    expect(topLedge).toBeDefined()
    // Verify cat feet rest flush at foregroundWindow.y
    const catInsets = resolvePetBodyCollisionInsets(windowSize, 'cat', { platform: 'win32' })
    expect(topLedge!.restY + windowSize.height - catInsets.bottom).toBe(foregroundWindow.y)

    const catProfile = getGravityPhysicsProfile('cat')
    let catBody: GravityBodyState = {
      x: Math.round((topLedge!.minX + topLedge!.maxX) / 2),
      y: topLedge!.restY - 80,
      vx: 0,
      vy: 0,
      elapsedMs: 0
    }
    let perchedId: string | null = null
    let settled = false
    for (let i = 0; i < 300 && !settled; i += 1) {
      const step = stepGravityBody(catBody, catBounds, catProfile, 0.016, catSurfaces)
      catBody = step.body
      if (step.settled) {
        settled = true
        perchedId = step.perchedSurface?.id ?? null
      }
    }
    expect(settled).toBe(true)
    expect(perchedId).toBe('win-code:top')
    expect(catBody.y).toBe(topLedge!.restY)
    // Resting on perch requires no further simulation
    expect(needsGravitySimulation(catBody, catBounds, catProfile, catSurfaces)).toBe(false)

    // 2. Dog thrown fast downward skips titlebar and lands on taskbar floor (taskbar specialist)
    const dogBounds = resolveGravityPlayBounds(workArea, windowSize, {
      style: 'dog',
      platform: 'win32'
    })
    const dogSurfaces = resolveWindowPerchSurfaces(
      foregroundWindow,
      workArea,
      windowSize,
      'dog',
      dogBounds,
      { id: 'win-code', platform: 'win32' }
    )
    const dogTop = dogSurfaces.find((s) => s.kind === 'window-top')!
    const dogProfile = getGravityPhysicsProfile('dog')
    const dogBody: GravityBodyState = {
      x: Math.round((dogTop.minX + dogTop.maxX) / 2),
      y: dogTop.restY - 12,
      vx: 0,
      vy: 900,
      elapsedMs: 0
    }
    const dogCross = stepGravityBody(dogBody, dogBounds, dogProfile, 0.016, dogSurfaces)
    expect(dogCross.body.y).toBeGreaterThan(dogTop.restY)
    expect(dogCross.perchedSurface).toBeNull()

    // 3. Slime tossed horizontally against foreground window left edge adheres with side-cling
    const slimeBounds = resolveGravityPlayBounds(workArea, windowSize, {
      style: 'slime',
      platform: 'win32'
    })
    const slimeSurfaces = resolveWindowPerchSurfaces(
      foregroundWindow,
      workArea,
      windowSize,
      'slime',
      slimeBounds,
      { id: 'win-code', platform: 'win32' }
    )
    const leftCling = slimeSurfaces.find((s) => s.kind === 'window-side-left')
    expect(leftCling).toBeDefined()
    const slimeStep = stepGravityBody(
      {
        x: leftCling!.restX! - 5,
        y: Math.round((leftCling!.minY! + leftCling!.maxY!) / 2),
        vx: 480,
        vy: 0,
        elapsedMs: 0
      },
      slimeBounds,
      getGravityPhysicsProfile('slime'),
      0.016,
      slimeSurfaces
    )
    expect(slimeStep.settled).toBe(true)
    expect(slimeStep.perchedSurface?.kind).toBe('window-side-left')
    expect(slimeStep.body.x).toBe(leftCling!.restX)
  })

  it('Phase 3 (macOS): rejects top-bar perch when window sits right under notch/menu bar and supports magnetic snap', () => {
    const macWorkArea = { x: 0, y: 38, width: 1512, height: 944 }
    const catBounds = resolveGravityPlayBounds(macWorkArea, windowSize, {
      style: 'cat',
      platform: 'darwin'
    })

    // Window touching macOS menu bar (y=40): no vertical room above for cat's body without clipping menu bar!
    const nearMenuBarWindow = { x: 100, y: 40, width: 1200, height: 800 }
    const rejected = resolveWindowPerchSurfaces(
      nearMenuBarWindow,
      macWorkArea,
      windowSize,
      'cat',
      catBounds,
      { id: 'mac-safari', platform: 'darwin' }
    )
    expect(rejected.find((s) => s.kind === 'window-top')).toBeUndefined()

    // Window lowered below notch/menu bar (y=320): clean top-bar perch reachable by BOTH gravity AND magnetic snap
    const lowerWindow = { x: 160, y: 320, width: 1000, height: 580 }
    const valid = resolveWindowPerchSurfaces(
      lowerWindow,
      macWorkArea,
      windowSize,
      'cat',
      catBounds,
      { id: 'mac-safari', platform: 'darwin', alwaysOnTop: true }
    )
    const ledge = valid.find((s) => s.kind === 'window-top')
    expect(ledge).toBeDefined()
    expect(ledge!.restY).toBeGreaterThanOrEqual(catBounds.minY)
    const snap = findSnapPerchSurface(
      { x: Math.round((ledge!.minX + ledge!.maxX) / 2), y: ledge!.restY + 14 },
      valid
    )
    expect(snap).not.toBeNull()
    expect(snap!.y).toBe(ledge!.restY)

    // Gravity drop onto macOS lowerWindow actually lands and perches without being blocked by ceiling
    const catProfile = getGravityPhysicsProfile('cat')
    let macCatBody: GravityBodyState = {
      x: Math.round((ledge!.minX + ledge!.maxX) / 2),
      y: Math.max(catBounds.minY, ledge!.restY - 50),
      vx: 0,
      vy: 0,
      elapsedMs: 0
    }
    let macSettled = false
    let macPerchedId: string | null = null
    for (let i = 0; i < 300 && !macSettled; i += 1) {
      const step = stepGravityBody(macCatBody, catBounds, catProfile, 0.016, valid)
      macCatBody = step.body
      if (step.settled) {
        macSettled = true
        macPerchedId = step.perchedSurface?.id ?? null
      }
    }
    expect(macSettled).toBe(true)
    expect(macPerchedId).toBe('mac-safari:top')
    expect(macCatBody.y).toBe(ledge!.restY)

    // On macOS with alwaysOnTop=false, AppKit constrains window.y >= workArea.y:
    // ceilingInset drops to 0, preventing AppKit clamping desync and rejecting restY < workArea.y
    const macNonTopBounds = resolveGravityPlayBounds(macWorkArea, windowSize, {
      style: 'cat',
      platform: 'darwin',
      alwaysOnTop: false
    })
    expect(macNonTopBounds.minY).toBe(macWorkArea.y)
    const rejectedNonTop = resolveWindowPerchSurfaces(
      lowerWindow,
      macWorkArea,
      windowSize,
      'cat',
      macNonTopBounds,
      { id: 'mac-safari', platform: 'darwin', alwaysOnTop: false }
    )
    expect(rejectedNonTop.find((s) => s.kind === 'window-top')).toBeUndefined()

    // Smaller 0.5x pet (180x260) on a lower macOS window (y=360) has restY >= 38 so even alwaysOnTop=false perches cleanly
    const halfSize = { width: 180, height: 260 }
    const halfBounds = resolveGravityPlayBounds(macWorkArea, halfSize, {
      style: 'cat',
      platform: 'darwin',
      alwaysOnTop: false
    })
    const halfSurfaces = resolveWindowPerchSurfaces(
      { x: 160, y: 360, width: 1000, height: 540 },
      macWorkArea,
      halfSize,
      'cat',
      halfBounds,
      { id: 'mac-safari-low', platform: 'darwin', alwaysOnTop: false }
    )
    const halfLedge = halfSurfaces.find((s) => s.kind === 'window-top')
    expect(halfLedge).toBeDefined()
    expect(halfLedge!.restY).toBeGreaterThanOrEqual(macWorkArea.y)

    // Stacked vertical multi-monitor safety: opaque body screen rect stays on lower display
    // even when >50% of transparent top window margin extends above y=0 onto an upper monitor
    const bodyRect = resolvePetBodyScreenRect(
      { x: 400, y: -276, width: 360, height: 520 },
      'slime',
      { platform: 'win32' }
    )
    expect(bodyRect.y).toBeGreaterThan(0)
    expect(bodyRect.y + bodyRect.height).toBeLessThanOrEqual(240)
  })

  it('Phase 3 Bug 3: applies platform-aware titlebar button avoidance on darwin vs win32 and degrades gracefully on narrow windows', () => {
    const wideHost = { x: 200, y: 400, width: 960, height: 540 }

    for (const style of ['cat', 'dog', 'slime'] as const) {
      const darwinBounds = resolveGravityPlayBounds(workArea, windowSize, {
        style,
        platform: 'darwin',
        alwaysOnTop: true
      })
      const win32Bounds = resolveGravityPlayBounds(workArea, windowSize, {
        style,
        platform: 'win32',
        alwaysOnTop: true
      })
      const darwinInsets = resolvePetBodyCollisionInsets(windowSize, style, {
        platform: 'darwin',
        alwaysOnTop: true
      })
      const win32Insets = resolvePetBodyCollisionInsets(windowSize, style, {
        platform: 'win32',
        alwaysOnTop: true
      })

      const darwinTop = resolveWindowPerchSurfaces(
        wideHost,
        workArea,
        windowSize,
        style,
        darwinBounds,
        { id: 'host', platform: 'darwin', alwaysOnTop: true }
      ).find((s) => s.kind === 'window-top')
      const win32Top = resolveWindowPerchSurfaces(
        wideHost,
        workArea,
        windowSize,
        style,
        win32Bounds,
        { id: 'host', platform: 'win32', alwaysOnTop: true }
      ).find((s) => s.kind === 'window-top')

      expect(darwinTop).toBeDefined()
      expect(win32Top).toBeDefined()

      // darwin avoids top-left traffic lights (>= 84px) INCLUDING the 8px dilated interactive hit mask at 1.0x
      expect(darwinTop!.minX + darwinInsets.left).toBeGreaterThanOrEqual(wideHost.x + 84 + 8)
      expect(darwinTop!.minX + darwinInsets.left - 8).toBeGreaterThanOrEqual(wideHost.x + 84)
      expect(darwinTop!.minX).toBeGreaterThan(win32Top!.minX)

      // win32 avoids top-right caption buttons (>= 138px) INCLUDING the 8px dilated interactive hit mask at 1.0x
      expect(win32Top!.maxX + windowSize.width - win32Insets.right).toBeLessThanOrEqual(
        wideHost.x + wideHost.width - 138 - 8
      )
      expect(win32Top!.maxX + windowSize.width - win32Insets.right + 8).toBeLessThanOrEqual(
        wideHost.x + wideHost.width - 138
      )
      expect(win32Top!.maxX).toBeLessThan(darwinTop!.maxX)
    }

    // At 1.5x scale (zoom=6, dilation=12px), dilated hit mask still clears 84px (darwin) / 138px (win32)
    const size15 = { width: 540, height: 780 }
    const cat15WinBounds = resolveGravityPlayBounds(workArea, size15, {
      style: 'cat',
      platform: 'win32',
      alwaysOnTop: true
    })
    const cat15WinInsets = resolvePetBodyCollisionInsets(size15, 'cat', {
      platform: 'win32',
      alwaysOnTop: true
    })
    const cat15WinTop = resolveWindowPerchSurfaces(
      { x: 200, y: 760, width: 1200, height: 260 },
      workArea,
      size15,
      'cat',
      cat15WinBounds,
      { id: 'wide-15', platform: 'win32', alwaysOnTop: true }
    ).find((s) => s.kind === 'window-top')
    expect(cat15WinTop).toBeDefined()
    expect(cat15WinTop!.maxX + size15.width - cat15WinInsets.right + 12).toBeLessThanOrEqual(
      200 + 1200 - 138
    )

    // Wide windows pushed off-screen so only their native buttons remain visible MUST NOT degrade onto buttons!
    const catWinBoundsForClip = resolveGravityPlayBounds(workArea, windowSize, {
      style: 'cat',
      platform: 'win32',
      alwaysOnTop: true
    })
    const offscreenLeftWin = resolveWindowPerchSurfaces(
      { x: -1000, y: 400, width: 1200, height: 540 },
      workArea,
      windowSize,
      'cat',
      catWinBoundsForClip,
      { id: 'offscreen-win', platform: 'win32', alwaysOnTop: true }
    )
    expect(offscreenLeftWin.find((s) => s.kind === 'window-top')).toBeUndefined()

    const catDarwinBoundsForClip = resolveGravityPlayBounds(workArea, windowSize, {
      style: 'cat',
      platform: 'darwin',
      alwaysOnTop: true
    })
    const offscreenRightMac = resolveWindowPerchSurfaces(
      { x: 1720, y: 400, width: 1200, height: 540 },
      workArea,
      windowSize,
      'cat',
      catDarwinBoundsForClip,
      { id: 'offscreen-mac', platform: 'darwin', alwaysOnTop: true }
    )
    expect(offscreenRightMac.find((s) => s.kind === 'window-top')).toBeUndefined()

    // Narrow windows where avoidance would collapse span < 24px gracefully fall back to footSupportMargin
    const narrowDarwinHost = { x: 400, y: 400, width: 220, height: 400 }
    const catDarwinBounds = resolveGravityPlayBounds(workArea, windowSize, {
      style: 'cat',
      platform: 'darwin',
      alwaysOnTop: true
    })
    const catInsets = resolvePetBodyCollisionInsets(windowSize, 'cat', {
      platform: 'darwin',
      alwaysOnTop: true
    })
    const narrowDarwinTop = resolveWindowPerchSurfaces(
      narrowDarwinHost,
      workArea,
      windowSize,
      'cat',
      catDarwinBounds,
      { id: 'narrow-mac', platform: 'darwin', alwaysOnTop: true }
    ).find((s) => s.kind === 'window-top')
    expect(narrowDarwinTop).toBeDefined()
    const darwinBodyCenterX = catInsets.left + catInsets.bodyWidth / 2
    const darwinFootMargin = Math.min(narrowDarwinHost.width * 0.25, catInsets.bodyWidth * 0.35)
    expect(narrowDarwinTop!.minX).toBe(
      Math.round(narrowDarwinHost.x + darwinFootMargin - darwinBodyCenterX)
    )
    expect(narrowDarwinTop!.maxX - narrowDarwinTop!.minX).toBeGreaterThan(80)

    const narrowWinHost = { x: 400, y: 400, width: 260, height: 400 }
    const catWinBounds = resolveGravityPlayBounds(workArea, windowSize, {
      style: 'cat',
      platform: 'win32',
      alwaysOnTop: true
    })
    const narrowWinTop = resolveWindowPerchSurfaces(
      narrowWinHost,
      workArea,
      windowSize,
      'cat',
      catWinBounds,
      { id: 'narrow-win', platform: 'win32', alwaysOnTop: true }
    ).find((s) => s.kind === 'window-top')
    expect(narrowWinTop).toBeDefined()
    const winFootMargin = Math.min(narrowWinHost.width * 0.25, catInsets.bodyWidth * 0.35)
    expect(narrowWinTop!.maxX).toBe(
      Math.round(narrowWinHost.x + narrowWinHost.width - winFootMargin - darwinBodyCenterX)
    )
    expect(narrowWinTop!.maxX - narrowWinTop!.minX).toBeGreaterThan(100)
  })

  it('Phase 3 Bug 1 & Bug 2: computes viewportInsets accurately and preserves real-body edge flush positions in geometry resolvers', () => {
    // 1. computeWindowViewportInsets covers left, right, top (macOS menu bar), bottom (taskbar), and inside cases
    expect(
      computeWindowViewportInsets({ x: -108, y: 544, width: 360, height: 520 }, workArea)
    ).toEqual({ left: 108, right: 0, top: 0, bottom: 24 })
    expect(
      computeWindowViewportInsets({ x: 1640, y: 544, width: 360, height: 520 }, workArea)
    ).toEqual({ left: 0, right: 80, top: 0, bottom: 24 })
    expect(
      computeWindowViewportInsets(
        { x: 400, y: -242, width: 360, height: 520 },
        { x: 0, y: 38, width: 1512, height: 944 }
      )
    ).toEqual({ left: 0, right: 0, top: 280, bottom: 0 })
    expect(
      computeWindowViewportInsets({ x: 500, y: 200, width: 360, height: 520 }, workArea)
    ).toEqual({ left: 0, right: 0, top: 0, bottom: 0 })

    // 2. resolveLive2DPetBounds & resolveScaledLive2DPetBounds preserve edge flush & stacked display ownership
    const topWorkArea = { x: 0, y: -1080, width: 1920, height: 1080 }
    const bottomWorkArea = { x: 0, y: 0, width: 1920, height: 1040 }
    const stackedScreen: Live2DPetScreenGeometryPort = {
      getPrimaryDisplay: () => ({ workArea: bottomWorkArea }),
      getDisplayMatching: (rect) =>
        rect.y + rect.height / 2 < 0 ? { workArea: topWorkArea } : { workArea: bottomWorkArea }
    }

    // Legacy call without options stays strictly backward compatible
    expect(
      resolveLive2DPetBounds(stackedScreen, 1, { x: -108, y: 544, width: 360, height: 520 })
    ).toEqual({ x: 0, y: 520, width: 360, height: 520 })

    // With style/platform/alwaysOnTop, left-edge flush cat stays at exact -insets.left (-100) and y = 544
    const cat10Insets = resolvePetBodyCollisionInsets(windowSize, 'cat', {
      platform: 'win32',
      alwaysOnTop: true
    })
    const catFlushLeftX = -cat10Insets.left
    expect(catFlushLeftX).toBe(-100)
    const resolvedFlushLeft = resolveLive2DPetBounds(
      stackedScreen,
      1,
      { x: catFlushLeftX, y: 544, width: 360, height: 520 },
      { style: 'cat', platform: 'win32', alwaysOnTop: true }
    )
    expect(resolvedFlushLeft).toEqual({ x: catFlushLeftX, y: 544, width: 360, height: 520 })

    // Rescaling flush-left cat from 1.0x -> 1.5x keeps opaque body flush on left edge & feet on taskbar
    const scaledUp = resolveScaledLive2DPetBounds(stackedScreen, resolvedFlushLeft, 1.5, {
      style: 'cat',
      platform: 'win32',
      alwaysOnTop: true
    })
    const cat15Insets = resolvePetBodyCollisionInsets(
      { width: scaledUp.width, height: scaledUp.height },
      'cat',
      { platform: 'win32', alwaysOnTop: true }
    )
    expect(scaledUp.x + cat15Insets.left).toBe(0)
    expect(scaledUp.y + scaledUp.height - cat15Insets.bottom).toBe(bottomWorkArea.height)

    // Top-overhanging slime on bottom monitor stays matched to bottom monitor (never jumps to topWorkArea)
    const slimeBottomTop = resolveLive2DPetBounds(
      stackedScreen,
      1,
      { x: 600, y: -256, width: 360, height: 520 },
      { style: 'slime', platform: 'win32', alwaysOnTop: true }
    )
    expect(slimeBottomTop).toEqual({ x: 600, y: -256, width: 360, height: 520 })

    // Changing scale while closed (persisted 1.0x flush-taskbar bounds loaded at 0.5x) keeps feet anchored on taskbar
    const restoredHalfScale = resolveLive2DPetBounds(
      stackedScreen,
      0.5,
      { x: -108, y: 544, width: 360, height: 520 },
      { style: 'cat', platform: 'win32', alwaysOnTop: true }
    )
    const catHalfInsets = resolvePetBodyCollisionInsets(
      { width: restoredHalfScale.width, height: restoredHalfScale.height },
      'cat',
      { platform: 'win32', alwaysOnTop: true }
    )
    expect(restoredHalfScale.y + restoredHalfScale.height - catHalfInsets.bottom).toBe(
      bottomWorkArea.height
    )
  })
})
