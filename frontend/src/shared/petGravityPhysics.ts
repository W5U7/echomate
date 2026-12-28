import type {
  DesktopPerchSurfaceKind,
  Live2DPetPhysicsPhase,
  Live2DPetViewportInsets
} from './electronIpcContract'
import type { PixelPetStyle } from './petRendererContract'

export const GRAVITY_TICK_INTERVAL_MS = 16
export const MAX_GRAVITY_DT_SEC = 0.035
export const MAX_GRAVITY_SIMULATION_MS = 8500
export const DEFAULT_PERCH_SNAP_TOLERANCE_PX = 28

const PIXEL_PET_GRID_SIZE = 64
const PIXEL_HIT_MASK_DILATION_RADIUS = 2
const MAX_THROW_SPEED_X = 1900
const MAX_THROW_SPEED_UP = 1500
const MAX_THROW_SPEED_DOWN = 1900
const VELOCITY_SAMPLE_WINDOW_MS = 130
const VELOCITY_STALE_HOLD_MS = 100
const MIN_VELOCITY_SPAN_MS = 8
const WALL_KICK_MIN_IMPACT_SPEED = 260
const DOG_GENTLE_PERCH_MAX_IMPACT_SPEED = 520
const SLIME_SIDE_CLING_MAX_IMPACT_SPEED = 1250
const MIN_PERCH_HOST_WINDOW_WIDTH_PX = 140
const MIN_PERCH_HOST_WINDOW_HEIGHT_PX = 90
const DARWIN_TITLEBAR_LEFT_AVOIDANCE_PX = 84
const WIN32_TITLEBAR_RIGHT_AVOIDANCE_PX = 138
const MIN_AVOIDED_PERCH_SPAN_PX = 24

export interface PhysicsAreaRect {
  x: number
  y: number
  width: number
  height: number
}

export type SpeciesPerchPreference = 'window-top' | 'taskbar' | 'side-cling'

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

export interface GravityPerchSurface {
  id: string
  kind: Exclude<DesktopPerchSurfaceKind, 'none'>
  /** Horizontal window-top-left X range [minX, maxX] where the pet window can rest */
  minX: number
  maxX: number
  /** Exact window-top-left Y where the pet's feet rest on the surface (for 'window-top') */
  restY: number
  /** Vertical window-top-left Y range [minY, maxY] where side-cling is valid */
  minY?: number
  maxY?: number
  /** Exact window-top-left X where the pet clings flush to a window side edge */
  restX?: number
  /** Normalized DIP bounds of the host foreground window */
  windowBounds: PhysicsAreaRect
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
  /** Environmental perch preference: cat -> window-top, dog -> taskbar, slime -> side-cling */
  perchPreference: SpeciesPerchPreference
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
  perchedSurface?: GravityPerchSurface | null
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
    stopSpeedX: 36,
    perchPreference: 'window-top'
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
    stopSpeedX: 32,
    perchPreference: 'taskbar'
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
    stopSpeedX: 25,
    perchPreference: 'side-cling'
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
 * from misattributing a perched/near-top pet window to the upper display via its transparent top margin.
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

/**
 * Computes valid foreground-window perch surfaces (titlebar top ledge for all species;
 * left/right side-cling surfaces for slime) in Electron DIP coordinates while enforcing
 * workArea visibility so the pet never clips behind the Windows taskbar or macOS menu bar.
 */
export function resolveWindowPerchSurfaces(
  foregroundBounds: PhysicsAreaRect | null | undefined,
  workArea: PhysicsAreaRect,
  windowSize: { width: number; height: number },
  style: PixelPetStyle,
  playBounds: GravityPlayBounds,
  options: {
    id?: string
    platform?: string
    alwaysOnTop?: boolean
    bodyInsets?: PetBodyCollisionInsets
  } = {}
): GravityPerchSurface[] {
  if (
    !foregroundBounds ||
    foregroundBounds.width < MIN_PERCH_HOST_WINDOW_WIDTH_PX ||
    foregroundBounds.height < MIN_PERCH_HOST_WINDOW_HEIGHT_PX
  ) {
    return []
  }

  const insets =
    options.bodyInsets ??
    resolvePetBodyCollisionInsets(windowSize, style, {
      platform: options.platform,
      alwaysOnTop: options.alwaysOnTop
    })
  const surfaceBaseId = options.id ?? 'foreground-window'
  const surfaces: GravityPerchSurface[] = []

  // 1. Window top-bar ledge ('window-top'): pet feet rest cleanly at foregroundBounds.y
  const restY = roundInt(foregroundBounds.y - (windowSize.height - insets.bottom))
  const perchedBodyTopY = restY + insets.top
  const hostTopVisibleInWorkArea =
    foregroundBounds.y >= workArea.y + 4 && foregroundBounds.y <= workArea.y + workArea.height - 24
  const hasTopClearance = perchedBodyTopY >= workArea.y && restY >= playBounds.minY
  const bodyCenterOffsetX = insets.left + insets.bodyWidth / 2
  const footSupportMargin = Math.min(foregroundBounds.width * 0.25, insets.bodyWidth * 0.35)
  const fallbackMinX = Math.max(
    playBounds.minX,
    roundInt(foregroundBounds.x + footSupportMargin - bodyCenterOffsetX)
  )
  const fallbackMaxX = Math.min(
    playBounds.maxX,
    roundInt(foregroundBounds.x + foregroundBounds.width - footSupportMargin - bodyCenterOffsetX)
  )

  // Avoid covering native titlebar control buttons (macOS top-left traffic lights / Windows top-right caption buttons),
  // including the pet's dilated interactive hit mask (`PIXEL_HIT_MASK_DILATION_RADIUS * zoom`, ~8-12px),
  // whenever the host window leaves at least MIN_AVOIDED_PERCH_SPAN_PX of perchable span; otherwise degrade cleanly
  // on genuinely narrow windows (never degrading onto buttons when a wide window's safe side is off-screen).
  const hitMaskDilationPx = PIXEL_HIT_MASK_DILATION_RADIUS * resolvePetSpriteZoom(windowSize)
  const isDarwin = options.platform === 'darwin' || options.platform === 'macos'
  const isWin32 = options.platform === 'win32'
  const leftMargin = isDarwin
    ? Math.max(
        footSupportMargin,
        DARWIN_TITLEBAR_LEFT_AVOIDANCE_PX + hitMaskDilationPx + insets.bodyWidth / 2
      )
    : footSupportMargin
  const rightMargin = isWin32
    ? Math.max(
        footSupportMargin,
        WIN32_TITLEBAR_RIGHT_AVOIDANCE_PX + hitMaskDilationPx + insets.bodyWidth / 2
      )
    : footSupportMargin
  const avoidedMinX = Math.max(
    playBounds.minX,
    roundInt(foregroundBounds.x + leftMargin - bodyCenterOffsetX)
  )
  const avoidedMaxX = Math.min(
    playBounds.maxX,
    roundInt(foregroundBounds.x + foregroundBounds.width - rightMargin - bodyCenterOffsetX)
  )
  const rawAvoidedSpan = foregroundBounds.width - leftMargin - rightMargin
  const nonButtonSideClippedOffscreen =
    (isWin32 && foregroundBounds.x < workArea.x) ||
    (isDarwin && foregroundBounds.x + foregroundBounds.width > workArea.x + workArea.width)
  const canDegradeForNarrowWindow =
    rawAvoidedSpan < MIN_AVOIDED_PERCH_SPAN_PX || !nonButtonSideClippedOffscreen
  const useAvoidedBounds =
    avoidedMaxX - avoidedMinX >= MIN_AVOIDED_PERCH_SPAN_PX || !canDegradeForNarrowWindow
  const clampedMinX = useAvoidedBounds ? avoidedMinX : fallbackMinX
  const clampedMaxX = useAvoidedBounds ? avoidedMaxX : fallbackMaxX

  if (
    hostTopVisibleInWorkArea &&
    hasTopClearance &&
    restY < playBounds.maxY - 6 &&
    clampedMaxX >= clampedMinX
  ) {
    surfaces.push({
      id: `${surfaceBaseId}:top`,
      kind: 'window-top',
      minX: clampedMinX,
      maxX: clampedMaxX,
      restY,
      windowBounds: { ...foregroundBounds }
    })
  }

  // 2. Side-edge adhesive cling surfaces for slime ('window-side-left' | 'window-side-right')
  if (SPECIES_PHYSICS_PROFILES[style].perchPreference === 'side-cling') {
    const bodyCenterOffsetY = insets.top + insets.bodyHeight / 2
    const verticalPad = Math.min(foregroundBounds.height * 0.2, insets.bodyHeight * 0.35)
    const rawSideMinY = roundInt(foregroundBounds.y + verticalPad - bodyCenterOffsetY)
    const rawSideMaxY = roundInt(
      foregroundBounds.y + foregroundBounds.height - verticalPad - bodyCenterOffsetY
    )
    const sideMinY = Math.max(playBounds.minY, Math.max(workArea.y - insets.top, rawSideMinY))
    const sideMaxY = Math.min(playBounds.maxY - 8, rawSideMaxY)

    if (sideMaxY >= sideMinY) {
      // Left exterior edge of foreground window: slime's right body edge kisses foregroundBounds.x
      const leftClingX = roundInt(foregroundBounds.x - (windowSize.width - insets.right))
      const leftBodyLeftEdge = leftClingX + insets.left
      if (
        leftBodyLeftEdge >= workArea.x &&
        leftClingX >= playBounds.minX &&
        leftClingX <= playBounds.maxX
      ) {
        surfaces.push({
          id: `${surfaceBaseId}:side-left`,
          kind: 'window-side-left',
          minX: leftClingX,
          maxX: leftClingX,
          restX: leftClingX,
          restY: sideMinY,
          minY: sideMinY,
          maxY: sideMaxY,
          windowBounds: { ...foregroundBounds }
        })
      }

      // Right exterior edge of foreground window: slime's left body edge kisses foregroundBounds.x + width
      const rightClingX = roundInt(foregroundBounds.x + foregroundBounds.width - insets.left)
      const rightBodyRightEdge = rightClingX + windowSize.width - insets.right
      if (
        rightBodyRightEdge <= workArea.x + workArea.width &&
        rightClingX >= playBounds.minX &&
        rightClingX <= playBounds.maxX
      ) {
        surfaces.push({
          id: `${surfaceBaseId}:side-right`,
          kind: 'window-side-right',
          minX: rightClingX,
          maxX: rightClingX,
          restX: rightClingX,
          restY: sideMinY,
          minY: sideMinY,
          maxY: sideMaxY,
          windowBounds: { ...foregroundBounds }
        })
      }
    }
  }

  return surfaces
}

/**
 * Finds the best magnetic perch snap point for a user drag release (useful both when
 * gravity is OFF and when placing a pet gently onto a window titlebar or side edge).
 */
export function findSnapPerchSurface(
  position: { x: number; y: number },
  surfaces: readonly GravityPerchSurface[],
  snapTolerancePx: number = DEFAULT_PERCH_SNAP_TOLERANCE_PX
): { surface: GravityPerchSurface; x: number; y: number } | null {
  let best: { surface: GravityPerchSurface; x: number; y: number; dist: number } | null = null

  for (const surface of surfaces) {
    if (surface.kind === 'window-top') {
      if (position.x < surface.minX - 10 || position.x > surface.maxX + 10) continue
      const dist = Math.abs(position.y - surface.restY)
      if (dist <= snapTolerancePx && (!best || dist < best.dist)) {
        best = {
          surface,
          x: roundInt(clamp(position.x, surface.minX, surface.maxX)),
          y: surface.restY,
          dist
        }
      }
      continue
    }

    if (
      (surface.kind === 'window-side-left' || surface.kind === 'window-side-right') &&
      surface.restX !== undefined &&
      surface.minY !== undefined &&
      surface.maxY !== undefined
    ) {
      if (position.y < surface.minY - 10 || position.y > surface.maxY + 10) continue
      const dist = Math.abs(position.x - surface.restX)
      if (dist <= snapTolerancePx && (!best || dist < best.dist)) {
        best = {
          surface,
          x: surface.restX,
          y: roundInt(clamp(position.y, surface.minY, surface.maxY)),
          dist
        }
      }
    }
  }

  return best ? { surface: best.surface, x: best.x, y: best.y } : null
}

export function needsGravitySimulation(
  body: Pick<GravityBodyState, 'x' | 'y' | 'vx' | 'vy'>,
  bounds: GravityPlayBounds,
  profile: GravityPhysicsProfile,
  perchSurfaces?: readonly GravityPerchSurface[]
): boolean {
  const movingUpward = body.vy < -profile.stopSpeedY * 0.5
  const movingHorizontally = Math.abs(body.vx) > profile.stopSpeedX
  if (movingUpward || movingHorizontally) return true

  const outsideHorizontal = body.x < bounds.minX - 1 || body.x > bounds.maxX + 1
  if (outsideHorizontal) return true

  // Already resting cleanly on an active foreground window perch surface
  if (perchSurfaces && perchSurfaces.length > 0 && Math.abs(body.vy) <= profile.stopSpeedY * 0.5) {
    for (const surface of perchSurfaces) {
      if (
        surface.kind === 'window-top' &&
        Math.abs(body.y - surface.restY) <= 2 &&
        body.x >= surface.minX - 1 &&
        body.x <= surface.maxX + 1
      ) {
        return false
      }
      if (
        (surface.kind === 'window-side-left' || surface.kind === 'window-side-right') &&
        surface.restX !== undefined &&
        surface.minY !== undefined &&
        surface.maxY !== undefined &&
        Math.abs(body.x - surface.restX) <= 2 &&
        body.y >= surface.minY - 1 &&
        body.y <= surface.maxY + 1
      ) {
        return false
      }
    }
  }

  const aboveFloor = body.y < bounds.maxY - 1.5
  return aboveFloor
}

export function stepGravityBody(
  current: GravityBodyState,
  bounds: GravityPlayBounds,
  profile: GravityPhysicsProfile,
  rawDtSec: number,
  perchSurfaces?: readonly GravityPerchSurface[]
): GravityStepResult {
  const dt = Math.min(MAX_GRAVITY_DT_SEC, Math.max(0.001, rawDtSec))
  const events: GravityCollisionEvent[] = []

  const prevX = current.x
  const prevY = current.y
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
  let perchedSurface: GravityPerchSurface | null = null

  // Foreground window perch collisions (top-bar ledge & slime side-edge adhesive cling)
  if (perchSurfaces && perchSurfaces.length > 0) {
    for (const surface of perchSurfaces) {
      if (surface.kind === 'window-top') {
        const crossedTop =
          vy >= 0 &&
          prevY <= surface.restY + 4 &&
          y >= surface.restY &&
          x >= surface.minX &&
          x <= surface.maxX
        if (!crossedTop) continue

        const impact = Math.abs(vy)
        // Dog loves the taskbar floor: only perches on gentle drops, bounds past on hard throws
        if (profile.perchPreference === 'taskbar' && impact > DOG_GENTLE_PERCH_MAX_IMPACT_SPEED) {
          continue
        }

        const vxBeforeLedge = Math.abs(vx)
        y = surface.restY
        const ledgeBounceThreshold =
          profile.perchPreference === 'window-top' ? profile.stopSpeedY * 1.4 : profile.stopSpeedY

        if (impact > ledgeBounceThreshold) {
          const dampedRestitution =
            profile.perchPreference === 'window-top'
              ? profile.floorRestitution * 0.65
              : profile.floorRestitution * 0.72
          vy = -impact * dampedRestitution
          vx *= profile.groundFriction * 0.85
          events.push({ phase: 'bounce', impactSpeed: Math.round(impact), vx, vy })
        } else {
          vy = 0
          vx *= Math.pow(profile.floorSlideDecay, dt)
          if (Math.abs(vx) <= profile.stopSpeedX) {
            const landImpact = Math.round(Math.hypot(impact, vxBeforeLedge))
            vx = 0
            settled = true
            perchedSurface = surface
            events.push({ phase: 'land', impactSpeed: landImpact, vx: 0, vy: 0 })
          }
        }
        break
      }

      if (
        profile.perchPreference === 'side-cling' &&
        (surface.kind === 'window-side-left' || surface.kind === 'window-side-right') &&
        surface.restX !== undefined &&
        surface.minY !== undefined &&
        surface.maxY !== undefined &&
        y >= surface.minY &&
        y <= surface.maxY
      ) {
        const hitFromLeft =
          surface.kind === 'window-side-left' &&
          vx > 0 &&
          prevX <= surface.restX + 4 &&
          x >= surface.restX
        const hitFromRight =
          surface.kind === 'window-side-right' &&
          vx < 0 &&
          prevX >= surface.restX - 4 &&
          x <= surface.restX
        if (!hitFromLeft && !hitFromRight) continue

        const impact = Math.abs(vx)
        x = surface.restX
        if (impact <= SLIME_SIDE_CLING_MAX_IMPACT_SPEED) {
          vx = 0
          vy = 0
          settled = true
          perchedSurface = surface
          events.push({ phase: 'land', impactSpeed: Math.round(impact), vx: 0, vy: 0 })
        } else {
          const reboundSign: 1 | -1 = hitFromLeft ? -1 : 1
          vx = reboundSign * impact * profile.wallRestitution
          vy *= profile.wallTangentialDamping
          events.push({ phase: 'wall-bonk', impactSpeed: Math.round(impact), vx, vy })
        }
        break
      }
    }
  }

  // Floor collision & elastic bounce / species rolling friction
  if (!settled && y >= bounds.maxY) {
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
        perchedSurface = null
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
    perchedSurface = null
    events.push({ phase: 'land', impactSpeed: 0, vx: 0, vy: 0 })
  }

  return {
    body: { x, y, vx, vy, elapsedMs },
    events,
    settled,
    perchedSurface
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
