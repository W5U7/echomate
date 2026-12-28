import type { Live2DPetPhysicsPhase, Live2DPetViewportInsets } from './electronIpcContract'
import type { PixelPetStyle } from './petRendererContract'

export const GRAVITY_TICK_INTERVAL_MS = 16
export const MAX_GRAVITY_DT_SEC = 0.035
export const MAX_GRAVITY_SIMULATION_MS = 8500

const PIXEL_PET_GRID_SIZE = 64
const MAX_THROW_SPEED_X = 1900
const MAX_THROW_SPEED_UP = 1500
const MAX_THROW_SPEED_DOWN = 1900
const VELOCITY_SAMPLE_WINDOW_MS = 130
const VELOCITY_STALE_HOLD_MS = 100
const MIN_VELOCITY_SPAN_MS = 8
const WALL_KICK_MIN_IMPACT_SPEED = 260

export interface PhysicsAreaRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PetBodyCollisionInsets {
  /** Transparent CSS pixels from window left edge to opaque pet body left edge */
  left: number
  /** Transparent CSS pixels from opaque pet body right edge to window right edge */
  right: number
  /** Transparent CSS pixels from window top edge to opaque pet body top edge */
  top: number
  /** Safe overhang allowed above workArea.y for ceiling collisions (respects macOS menu bar) */
  ceilingInset: number
  /** Transparent CSS pixels from opaque pet feet bottom edge to window bottom edge */
  bottom: number
  /** Opaque pet body width in CSS pixels */
  bodyWidth: number
  /** Opaque pet body height in CSS pixels */
  bodyHeight: number
}

export interface GravityPlayBoundsOptions {
  style?: PixelPetStyle
  bodyInsets?: PetBodyCollisionInsets
  platform?: string
  /** On macOS, borderless windows with alwaysOnTop=false are clamped below the menu bar by AppKit */
  alwaysOnTop?: boolean
}

export interface GravityPhysicsProfile {
  gravity: number
  floorRestitution: number
  wallRestitution: number
  ceilingRestitution: number
  /** Tangential vertical velocity retention on side-wall contact (0..1; lower = stronger wall grip/viscous shear) */
  wallTangentialDamping: number
  /** Upward paw-brace push-off velocity (px/s, <= 0) on high-speed airborne side-wall contact */
  wallKickVy: number
  /** Minimum normal impact speed (px/s) required to emit a wall-bonk collision impulse */
  wallBonkMinSpeed: number
  airDrag: number
  groundFriction: number
  /** Per-second horizontal slide velocity retention along the floor (lower = crisper braking) */
  floorSlideDecay: number
  stopSpeedY: number
  stopSpeedX: number
}

export interface GravityPlayBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface GravityBodyState {
  x: number
  y: number
  vx: number
  vy: number
  elapsedMs: number
}

export interface GravityCollisionEvent {
  phase: Live2DPetPhysicsPhase
  impactSpeed: number
  vx: number
  vy: number
}

export interface GravityStepResult {
  body: GravityBodyState
  events: GravityCollisionEvent[]
  settled: boolean
}

/**
 * Standing (`normal_0`) opaque pixel silhouettes in 64x64 logical sprite coordinates.
 * Kept in sync with `pixelPetManifest.ts` (verified by `pixelPetDraw.test.ts`).
 */
const SPECIES_BASE_SILHOUETTES: Readonly<
  Record<PixelPetStyle, { left: number; top: number; right: number; bottom: number }>
> = {
  cat: { left: 12, top: 10, right: 59, bottom: 61 },
  dog: { left: 10, top: 12, right: 59, bottom: 61 },
  slime: { left: 8, top: 20, right: 55, bottom: 61 }
}

const SPECIES_PHYSICS_PROFILES: Readonly<Record<PixelPetStyle, GravityPhysicsProfile>> = {
  cat: {
    gravity: 2300,
    floorRestitution: 0.46,
    wallRestitution: 0.54,
    ceilingRestitution: 0.35,
    wallTangentialDamping: 0.72,
    wallKickVy: -140,
    wallBonkMinSpeed: 110,
    airDrag: 0.996,
    groundFriction: 0.72,
    floorSlideDecay: 0.015,
    stopSpeedY: 95,
    stopSpeedX: 36
  },
  dog: {
    gravity: 2420,
    floorRestitution: 0.52,
    wallRestitution: 0.62,
    ceilingRestitution: 0.4,
    wallTangentialDamping: 0.88,
    wallKickVy: 0,
    wallBonkMinSpeed: 110,
    airDrag: 0.996,
    groundFriction: 0.8,
    floorSlideDecay: 0.04,
    stopSpeedY: 95,
    stopSpeedX: 32
  },
  slime: {
    gravity: 2050,
    floorRestitution: 0.72,
    wallRestitution: 0.8,
    ceilingRestitution: 0.54,
    wallTangentialDamping: 0.66,
    wallKickVy: 0,
    wallBonkMinSpeed: 85,
    airDrag: 0.997,
    groundFriction: 0.88,
    floorSlideDecay: 0.16,
    stopSpeedY: 85,
    stopSpeedX: 25
  }
}

export function getGravityPhysicsProfile(style: PixelPetStyle): GravityPhysicsProfile {
  return SPECIES_PHYSICS_PROFILES[style]
}

function resolvePetSpriteZoom(windowSize: { width: number; height: number }): number {
  const safeW = Math.max(1, Math.round(windowSize.width))
  const safeH = Math.max(1, Math.round(windowSize.height))
  const bubbleReservePx = Math.round(safeH * 0.29)
  const availableHeight = Math.max(1, safeH - bubbleReservePx)
  return Math.max(1, Math.floor((Math.min(safeW, availableHeight) * 0.82) / PIXEL_PET_GRID_SIZE))
}

/**
 * Computes the exact transparent margin around the opaque pixel pet body inside the
 * transparent pet BrowserWindow, matching `computePixelPetLayout(..., 'pet')`.
 */
export function resolvePetBodyCollisionInsets(
  windowSize: { width: number; height: number },
  style: PixelPetStyle,
  options: { platform?: string; alwaysOnTop?: boolean } = {}
): PetBodyCollisionInsets {
  const safeW = Math.max(1, Math.round(windowSize.width))
  const safeH = Math.max(1, Math.round(windowSize.height))
  const bubbleReservePx = Math.round(safeH * 0.29)
  const zoom = resolvePetSpriteZoom(windowSize)
  const spriteSizeCss = PIXEL_PET_GRID_SIZE * zoom
  const bottomMarginPx = Math.max(4, Math.round(safeH * 0.03))
  const spriteLeftCss = Math.round((safeW - spriteSizeCss) / 2)
  const spriteTopCss = Math.max(bubbleReservePx, Math.round(safeH - bottomMarginPx - spriteSizeCss))

  const silhouette = SPECIES_BASE_SILHOUETTES[style]
  const rawLeft = spriteLeftCss + silhouette.left * zoom
  const rawRight = safeW - (spriteLeftCss + (silhouette.right + 1) * zoom)
  const rawTop = spriteTopCss + silhouette.top * zoom
  const rawBottom = safeH - (spriteTopCss + (silhouette.bottom + 1) * zoom)

  const left = Math.max(0, Math.min(safeW - 1, Math.round(rawLeft)))
  const right = Math.max(0, Math.min(safeW - left - 1, Math.round(rawRight)))
  const top = Math.max(0, Math.min(safeH - 1, Math.round(rawTop)))
  const bottom = Math.max(0, Math.min(safeH - top - 1, Math.round(rawBottom)))
  const bodyWidth = Math.max(1, safeW - left - right)
  const bodyHeight = Math.max(1, safeH - top - bottom)

  // Leave a small breathing cushion above ears on ceiling bounce; on macOS:
  // - alwaysOnTop=false uses normal NSWindow level where AppKit constrains window.y >= workArea.y
  // - alwaysOnTop=true uses screen-saver level above the menu bar, allowing transparent overhang
  //   with a wider top cushion below the notch/menu bar than Windows.
  const fullCeilingInset = Math.max(0, top - Math.max(2, zoom))
  const isDarwin = options.platform === 'darwin' || options.platform === 'macos'
  const ceilingInset = isDarwin
    ? options.alwaysOnTop === false
      ? 0
      : Math.max(0, top - Math.max(8, zoom * 2))
    : fullCeilingInset

  return {
    left,
    right,
    top,
    ceilingInset,
    bottom,
    bodyWidth,
    bodyHeight
  }
}

/**
 * Returns the screen-space rectangle of the visible opaque pet body inside `windowBounds`.
 * Using this rect for `screen.getDisplayMatching(...)` prevents stacked vertical monitors
 * from misattributing a near-top pet window to the upper display via its transparent top margin.
 */
export function resolvePetBodyScreenRect(
  windowBounds: PhysicsAreaRect,
  style: PixelPetStyle,
  options: { platform?: string; alwaysOnTop?: boolean } = {}
): PhysicsAreaRect {
  const insets = resolvePetBodyCollisionInsets(windowBounds, style, options)
  return {
    x: roundInt(windowBounds.x + insets.left),
    y: roundInt(windowBounds.y + insets.top),
    width: insets.bodyWidth,
    height: insets.bodyHeight
  }
}

/**
 * Computes how many CSS/DIP pixels of the pet BrowserWindow currently overhang outside
 * `workArea` on each edge (`left`, `right`, `top`, `bottom`).
 */
export function computeWindowViewportInsets(
  windowBounds: PhysicsAreaRect,
  workArea: PhysicsAreaRect
): Live2DPetViewportInsets {
  const width = Math.max(0, Math.round(windowBounds.width))
  const height = Math.max(0, Math.round(windowBounds.height))
  return {
    left: clamp(Math.round(workArea.x - windowBounds.x), 0, width),
    right: clamp(
      Math.round(windowBounds.x + windowBounds.width - (workArea.x + workArea.width)),
      0,
      width
    ),
    top: clamp(Math.round(workArea.y - windowBounds.y), 0, height),
    bottom: clamp(
      Math.round(windowBounds.y + windowBounds.height - (workArea.y + workArea.height)),
      0,
      height
    )
  }
}

export function resolveGravityPlayBounds(
  workArea: PhysicsAreaRect,
  windowSize: { width: number; height: number },
  options?: GravityPlayBoundsOptions
): GravityPlayBounds {
  const insets =
    options?.bodyInsets ??
    (options?.style
      ? resolvePetBodyCollisionInsets(windowSize, options.style, {
          platform: options.platform,
          alwaysOnTop: options.alwaysOnTop
        })
      : null)

  if (!insets) {
    const footInsetY = Math.max(4, Math.round(windowSize.height * 0.03))
    const minX = workArea.x
    const maxX = Math.max(workArea.x, workArea.x + workArea.width - windowSize.width)
    const minY = workArea.y
    const maxY = Math.max(workArea.y, workArea.y + workArea.height - windowSize.height + footInsetY)
    return { minX, maxX, minY, maxY }
  }

  const minX = workArea.x - insets.left
  const maxX = Math.max(minX, workArea.x + workArea.width - windowSize.width + insets.right)
  const minY = workArea.y - insets.ceilingInset
  const maxY = Math.max(minY, workArea.y + workArea.height - windowSize.height + insets.bottom)
  return { minX, maxX, minY, maxY }
}

export function needsGravitySimulation(
  body: Pick<GravityBodyState, 'x' | 'y' | 'vx' | 'vy'>,
  bounds: GravityPlayBounds,
  profile: GravityPhysicsProfile
): boolean {
  const movingUpward = body.vy < -profile.stopSpeedY * 0.5
  const movingHorizontally = Math.abs(body.vx) > profile.stopSpeedX
  if (movingUpward || movingHorizontally) return true

  const outsideHorizontal = body.x < bounds.minX - 1 || body.x > bounds.maxX + 1
  if (outsideHorizontal) return true

  const aboveFloor = body.y < bounds.maxY - 1.5
  return aboveFloor
}

export function stepGravityBody(
  current: GravityBodyState,
  bounds: GravityPlayBounds,
  profile: GravityPhysicsProfile,
  rawDtSec: number
): GravityStepResult {
  const dt = Math.min(MAX_GRAVITY_DT_SEC, Math.max(0.001, rawDtSec))
  const events: GravityCollisionEvent[] = []

  let x = current.x
  let y = current.y
  let vx = current.vx
  let vy = current.vy
  const elapsedMs = current.elapsedMs + dt * 1000

  // Integrate gravity & gentle air drag
  vy += profile.gravity * dt
  const dragFactor = Math.pow(profile.airDrag, dt * 60)
  vx *= dragFactor

  x += vx * dt
  y += vy * dt

  // Horizontal wall collisions (with species tangential shear damping & feline airborne paw-brace kick)
  const applySideWallContact = (reboundSign: 1 | -1, impact: number): void => {
    vx = reboundSign * impact * profile.wallRestitution
    vy *= profile.wallTangentialDamping
    if (
      y < bounds.maxY - 4 &&
      profile.wallKickVy < 0 &&
      impact >= WALL_KICK_MIN_IMPACT_SPEED &&
      vy > profile.wallKickVy
    ) {
      vy = Math.min(vy, profile.wallKickVy)
    }
    if (y >= bounds.maxY && vy >= 0 && vy <= profile.stopSpeedY) {
      vy = 0
    }
    if (impact >= profile.wallBonkMinSpeed) {
      events.push({ phase: 'wall-bonk', impactSpeed: Math.round(impact), vx, vy })
    }
  }

  if (x < bounds.minX) {
    const impact = Math.abs(vx)
    x = bounds.minX
    applySideWallContact(1, impact)
  } else if (x > bounds.maxX) {
    const impact = Math.abs(vx)
    x = bounds.maxX
    applySideWallContact(-1, impact)
  }

  // Ceiling collision
  if (y < bounds.minY) {
    const impact = Math.abs(vy)
    y = bounds.minY
    vy = impact * profile.ceilingRestitution
    vx *= 0.5 + 0.5 * profile.wallTangentialDamping
    if (impact >= profile.wallBonkMinSpeed) {
      events.push({ phase: 'wall-bonk', impactSpeed: Math.round(impact), vx, vy })
    }
  }

  let settled = false

  // Floor collision & elastic bounce / species rolling friction
  if (y >= bounds.maxY) {
    const impact = Math.abs(vy)
    const vxBeforeFloor = Math.abs(vx)
    y = bounds.maxY

    if (impact > profile.stopSpeedY) {
      vy = -impact * profile.floorRestitution
      vx *= profile.groundFriction
      events.push({ phase: 'bounce', impactSpeed: Math.round(impact), vx, vy })
    } else {
      vy = 0
      vx *= Math.pow(profile.floorSlideDecay, dt)
      if (Math.abs(vx) <= profile.stopSpeedX) {
        const landImpact = Math.round(Math.hypot(impact, vxBeforeFloor))
        vx = 0
        settled = true
        events.push({ phase: 'land', impactSpeed: landImpact, vx: 0, vy: 0 })
      }
    }
  }

  // Safety cap so simulation always terminates cleanly
  if (!settled && elapsedMs >= MAX_GRAVITY_SIMULATION_MS) {
    x = clamp(x, bounds.minX, bounds.maxX)
    y = bounds.maxY
    vx = 0
    vy = 0
    settled = true
    events.push({ phase: 'land', impactSpeed: 0, vx: 0, vy: 0 })
  }

  return {
    body: { x, y, vx, vy, elapsedMs },
    events,
    settled
  }
}

interface VelocitySample {
  x: number
  y: number
  timestampMs: number
}

export class DragVelocityTracker {
  private readonly samples: VelocitySample[] = []

  reset(initialSample?: VelocitySample): void {
    this.samples.length = 0
    if (initialSample) {
      this.samples.push({ ...initialSample })
    }
  }

  record(x: number, y: number, timestampMs: number): void {
    this.samples.push({ x, y, timestampMs })
    const cutoff = timestampMs - VELOCITY_SAMPLE_WINDOW_MS
    while (this.samples.length > 2 && this.samples[0].timestampMs < cutoff) {
      this.samples.shift()
    }
    if (this.samples.length > 10) {
      this.samples.splice(0, this.samples.length - 10)
    }
  }

  computeReleaseVelocity(nowMs: number): { vx: number; vy: number } {
    if (this.samples.length < 2) return { vx: 0, vy: 0 }

    const last = this.samples[this.samples.length - 1]
    if (nowMs - last.timestampMs > VELOCITY_STALE_HOLD_MS) {
      return { vx: 0, vy: 0 }
    }

    const cutoff = nowMs - VELOCITY_SAMPLE_WINDOW_MS
    let first = this.samples[0]
    for (let i = 0; i < this.samples.length - 1; i += 1) {
      if (this.samples[i].timestampMs >= cutoff) {
        first = this.samples[i]
        break
      }
    }

    const dtMs = last.timestampMs - first.timestampMs
    if (dtMs < MIN_VELOCITY_SPAN_MS) {
      return { vx: 0, vy: 0 }
    }

    const rawVx = ((last.x - first.x) / dtMs) * 1000
    const rawVy = ((last.y - first.y) / dtMs) * 1000
    return {
      vx: clamp(rawVx, -MAX_THROW_SPEED_X, MAX_THROW_SPEED_X),
      vy: clamp(rawVy, -MAX_THROW_SPEED_UP, MAX_THROW_SPEED_DOWN)
    }
  }
}

function roundInt(value: number): number {
  const rounded = Math.round(value)
  return rounded === 0 ? 0 : rounded
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
