import type {
  PixelPetBodyFrameKey,
  PixelPetStyleManifest
} from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { DesktopWorkRhythmPayload, PetBodyHitZone } from '@renderer/pet/rendererContract'
import type { DesktopPerchSurfaceKind } from '@shared/electronIpcContract'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

import type {
  PixelBrowStyle,
  PixelEyeStyle,
  PixelMouthStyle,
  PixelPetAnimationInput,
  PixelPetFramePlan
} from '../pixelPetAnimation'
import type { PixelPlotter, ResolvedFaceAnchors } from '../pixelPetExpressionPrimitives'
import type { SpawnPixelParticleInput } from '../pixelPetParticles'
import type { SpeciesGestureProfile } from '../speciesGestureProfile'

export type { SpeciesGestureProfile }

export type ActiveMicroAction = 'nod' | 'peek' | 'cheer' | 'sigh'
export type SupportedMicroAction = 'none' | ActiveMicroAction

export type SharedSpeciesStateId =
  | 'yawn'
  | 'mini_stretch'
  | 'dozing'
  | 'startled_wake'
  | 'drop_bounce'
  | 'physics_fall'
  | 'physics_bounce'
  | 'physics_land'
  | 'gravity_preview'
  | 'micro_reaction'

export type CatIdleStateId =
  | SharedSpeciesStateId
  | 'base_aloof'
  | 'look_side_eye'
  | 'drag_scruff_freeze'
  | 'headpat_purr'
  | 'poke_annoyed'
  | 'poke_hiss'
  | 'cat_grooming'
  | 'cat_stalk_butterfly'
  | 'cat_loaf_nap'
  | 'cat_ear_twitch_alert'
  | 'cat_ignore_turnaway'

export type DogIdleStateId =
  | SharedSpeciesStateId
  | 'base_eager'
  | 'look_full_head'
  | 'drag_paddle'
  | 'headpat_lean_in'
  | 'poke_play_bow'
  | 'poke_flustered'
  | 'dog_head_tilt_curious'
  | 'dog_happy_panting'
  | 'dog_attention_beg'
  | 'dog_dream_run'
  | 'dog_spin_zoomies'

export type SlimeIdleStateId =
  | SharedSpeciesStateId
  | 'base_jiggle'
  | 'look_core_drift'
  | 'drag_teardrop_stretch'
  | 'headpat_ripple'
  | 'poke_squish_boing'
  | 'poke_pancake_burst'
  | 'slime_crown_slip_recover'
  | 'slime_belly_star_pop'
  | 'slime_doze_puddle'
  | 'slime_nap_puddle'
  | 'slime_jiggle_settle'
  | 'slime_bubble_split_preview'

export type SpeciesIdleStateId = CatIdleStateId | DogIdleStateId | SlimeIdleStateId

export type SemanticIdleBucket =
  | 'groom_or_play'
  | 'rest_or_sleep'
  | 'alert_or_curious'
  | 'yawn_stretch'

export interface SpeciesBehaviorOverlay {
  state: SpeciesIdleStateId
  bodyFrameOverride: PixelPetBodyFrameKey | null
  eyeStyleOverride: PixelEyeStyle | null
  browStyleOverride: PixelBrowStyle | null
  mouthStyleOverride: PixelMouthStyle | null
  showCheeksOverride: boolean | null
  pupilOffsetX: number
  pupilOffsetY: number
  extraOffsetX: number
  extraOffsetY: number
  scaleX: number
  scaleY: number
  /** Suppresses regular ambient emotion VFX badges; preserves explicit reaction VFX unless suppressReactionVfx is true */
  suppressAmbientVfx: boolean
  /** Optionally suppresses active microAction reaction VFX (e.g. during airborne physics) */
  suppressReactionVfx?: boolean
  /** When true, extraOffsetX/Y replaces basePlan bodyOffsetX/Y instead of adding onto it */
  overrideBaseOffset?: boolean
  /** Optional explicit anatomy token override for nuanced sub-stages (e.g. hunt crouch / drowsy ear peek) */
  anatomyStateOverride?: string | null
}

export interface SpeciesCircadianProfile {
  /** 06:00-10:59 */
  morningMultiplier: number
  /** 13:00-16:59 */
  afternoonMultiplier: number
  /** 23:00-02:59 */
  lateNightMultiplier: number
  /** 03:00-05:59 */
  deepNightMultiplier: number
}

export interface SpeciesMotionProfile {
  breathCycleMs: number
  happyBreathCycleMs: number
  inhaleRatio: number
  holdRatio: number
  breathAmp: number
  /** Whether breathing applies strict volume conservation (sx * sy ~= 1) with harmonic ripple */
  volumeConservingBreath: boolean
  blinkIntervalRangeMs: readonly [number, number]
  blinkDurationMs: number
  doubleBlinkProbability: number
  /** Horizontal cursor look-at deadzone */
  gazeDeadzoneX: number
  /** Vertical cursor look-at deadzone */
  gazeDeadzoneY: number
  /** First-order low-pass gaze lag time constant in ms (0 = instant, 120 = viscous slime core) */
  gazeFilterTauMs: number
  /** Whether cursor look-at shifts the whole head/body horizontally */
  fullHeadGazeFollow: boolean
  headpatHeartIntervalMs: number
  yawnDurationMs: number
  miniStretchDurationMs: number
  circadian: SpeciesCircadianProfile
  boltzmannTemperature: number
  boltzmannCutoffDelta: number
  dragDangleSwayBlendMs: number
  dragDangleMaxSwayPx: number
  floorRestitution: number
  wallRestitution: number
  ceilingRestitution: number
  gravityPreviewAccel: number
  landSettleDurationMs: number
  landOscillationHalfCycles: number
}

export interface SessionAffinitySnapshot {
  /** Session affection level [0..1] */
  affinity: number
  /** Session irritation/annoyance level [0..1] */
  annoyance: number
  /** Recent physical bounce/squish energy [0..1] (primarily boosts slime playful/puddle utilities) */
  recentBounceEnergy: number
}

export interface IdleUtilityContext {
  hour: number
  emotion: PetEmotion
  inactivityMs: number
  affinity: number
  annoyance: number
  recentBounceEnergy: number
  attentionBegCooldownMs: number
  /** Optional zero-privacy-risk work rhythm state when user-enabled */
  workRhythm?: DesktopWorkRhythmPayload | null
  /** Optional active foreground window perch surface */
  perchSurface?: DesktopPerchSurfaceKind
}

export interface OverlayBuildContext {
  dtMs: number
  emotion: PetEmotion
  activity: PetActivity
  breathElapsedMs: number
  isBlinking: boolean
  hasCursorLook: boolean
  cursorLookX: number
  cursorLookY: number
  lookAroundFirstDir: -1 | 1
  dragSwayX: number
  dragVelocityX: number
  physicsVx: number
  physicsVy: number
  physicsImpactSpeed: number
  physicsImpactKind: 'floor' | 'wall' | 'ceiling'
  /** True when sliding horizontally along the desktop floor (e.g. after a floor-level side-wall bonk) */
  physicsOnFloorSlide: boolean
  /** Normalized impact impulse intensity [0..1] preserved across flight -> land -> settle */
  physicsImpulseNormalized: number
  /** Peak horizontal wall-bonk impulse speed (px/s) accumulated during the active physics flight */
  physicsWallImpulseSpeed: number
  /** Side of last side-wall collision: -1 = left wall, +1 = right wall, 0 = none/ceiling */
  physicsWallSide: -1 | 0 | 1
  /** Effective duration (ms) of post-impact settle state (scaled by wall impulse for slime) */
  physicsSettleDurationMs: number
  headpatSustainedMs: number
  lastHeadpatZone: PetBodyHitZone | null
  lastPokeZone: PetBodyHitZone | null
  affinity: SessionAffinitySnapshot
  /** Optional zero-privacy-risk work rhythm state when enabled */
  workRhythm?: DesktopWorkRhythmPayload | null
  /** Active foreground window perch / side-cling surface */
  perchSurface?: DesktopPerchSurfaceKind
  /** Helper to spawn one-shot particles per state entry using string keys */
  spawnOnce: (key: string, input: SpawnPixelParticleInput) => void
  spawnParticle: (input: SpawnPixelParticleInput) => void
}

export interface SpeciesStateRoles {
  base: SpeciesIdleStateId
  look: SpeciesIdleStateId
  drag: SpeciesIdleStateId
  headpat: SpeciesIdleStateId
  poke: SpeciesIdleStateId
  pokeAngry: SpeciesIdleStateId
  doze: SpeciesIdleStateId
  nap: SpeciesIdleStateId
  specialA: SpeciesIdleStateId
  specialB: SpeciesIdleStateId
  /** Optional hysteresis cooldown state entered automatically after pokeAngry */
  postAngryCooldown: SpeciesIdleStateId | null
  /** Optional viscoelastic aftershock settle state after big impacts */
  postImpactSettle: SpeciesIdleStateId | null
  /** Optional gentle wake state when resuming from >5min system power suspension */
  powerWakeAction: SpeciesIdleStateId | null
}

export interface SpeciesExpressionContext {
  overlay?: SpeciesBehaviorOverlay | null
}

export interface SpeciesExpressionHooks {
  resolveFacePlan(input: PixelPetAnimationInput, ctx?: SpeciesExpressionContext): PixelPetFramePlan
  drawSpeciesAnatomyLayer(
    px: PixelPlotter,
    manifest: PixelPetStyleManifest,
    plan: PixelPetFramePlan,
    anchors: ResolvedFaceAnchors,
    overlay?: SpeciesBehaviorOverlay | null
  ): void
}

export interface SpeciesProfile {
  style: PixelPetStyle
  manifest: PixelPetStyleManifest
  gesture: SpeciesGestureProfile
  motion: SpeciesMotionProfile
  roles: SpeciesStateRoles
  stateSet: ReadonlySet<SpeciesIdleStateId>
  exclusiveStates: ReadonlySet<SpeciesIdleStateId>
  /** Finite durations (ms) for timed states of this species */
  stateDurationsMs: Readonly<Partial<Record<SpeciesIdleStateId, number>>>
  computeIdleUtilities(
    context: IdleUtilityContext
  ): ReadonlyArray<{ state: SpeciesIdleStateId; utility: number }>
  buildStateOverlay(
    state: SpeciesIdleStateId,
    elapsedMs: number,
    ctx: OverlayBuildContext
  ): SpeciesBehaviorOverlay
  buildSleepMicroActionOverlay(
    sleepState: SpeciesIdleStateId,
    microAction: ActiveMicroAction,
    elapsedMs: number,
    ctx: OverlayBuildContext
  ): SpeciesBehaviorOverlay
  buildMicroReactionOverlay(
    microAction: ActiveMicroAction,
    elapsedMs: number,
    ctx: OverlayBuildContext
  ): SpeciesBehaviorOverlay
  spawnHeadpatParticles(
    ctx: { rng: () => number; sustainedMs: number },
    spawn: (input: SpawnPixelParticleInput) => void
  ): void
  spawnPokeParticles(isAngry: boolean, spawn: (input: SpawnPixelParticleInput) => void): void
  spawnImpactParticles(
    kind: 'floor' | 'wall' | 'ceiling',
    vxAfterImpact: number,
    spawn: (input: SpawnPixelParticleInput) => void,
    impactSpeed?: number
  ): void
  spawnNapExtraParticle(rng: () => number, spawn: (input: SpawnPixelParticleInput) => void): void
  expressions: SpeciesExpressionHooks
}

export function createNeutralSpeciesOverlay(state: SpeciesIdleStateId): SpeciesBehaviorOverlay {
  return {
    state,
    bodyFrameOverride: null,
    eyeStyleOverride: null,
    browStyleOverride: null,
    mouthStyleOverride: null,
    showCheeksOverride: null,
    pupilOffsetX: 0,
    pupilOffsetY: 0,
    extraOffsetX: 0,
    extraOffsetY: 0,
    scaleX: 1,
    scaleY: 1,
    suppressAmbientVfx: false
  }
}

export function resolveCircadianMultiplier(
  circadian: SpeciesCircadianProfile,
  hour: number
): number {
  const safeHour = ((Math.floor(Number.isFinite(hour) ? hour : 12) % 24) + 24) % 24
  if (safeHour >= 6 && safeHour <= 10) return circadian.morningMultiplier
  if (safeHour >= 13 && safeHour <= 16) return circadian.afternoonMultiplier
  if (safeHour >= 23 || safeHour <= 2) return circadian.lateNightMultiplier
  if (safeHour >= 3 && safeHour <= 5) return circadian.deepNightMultiplier
  return 1.0
}

export interface NormalizedBoltzmannCandidate<T extends string = SpeciesIdleStateId> {
  state: T
  utility: number
}

/**
 * Numerically stable two-step Normalized Modified Boltzmann Sampling (Sims 3 + Log-Sum-Exp):
 * 1. Normalizes raw utility scores into [0, 1] and prunes outliers below U_max - cutoffDelta.
 * 2. Subtracts U_max inside Math.exp((U_i - U_max) / T) so exponents are always <= 0 (zero overflow/NaN).
 */
export function sampleModifiedBoltzmann<T extends string>(
  candidates: ReadonlyArray<NormalizedBoltzmannCandidate<T>>,
  temperature: number,
  cutoffDelta: number,
  rng: () => number
): T {
  if (candidates.length === 0) {
    throw new Error('sampleModifiedBoltzmann requires at least one candidate')
  }

  let rawMax = 0
  for (const item of candidates) {
    if (Number.isFinite(item.utility) && item.utility > rawMax) {
      rawMax = item.utility
    }
  }

  const divisor = rawMax > 1 ? rawMax : 1
  const normalized = candidates.map((item) => {
    const raw = Number.isFinite(item.utility) ? Math.max(0, item.utility) : 0
    return {
      state: item.state,
      u: Math.max(0, Math.min(1, raw / divisor))
    }
  })

  let uMax = 0
  for (const item of normalized) {
    if (item.u > uMax) uMax = item.u
  }

  const minAllowed = uMax - Math.max(0, cutoffDelta)
  const kept = normalized.filter((item) => item.u >= minAllowed - 1e-9)
  const pool = kept.length > 0 ? kept : normalized

  const safeTemp = Math.max(0.05, Number.isFinite(temperature) ? temperature : 0.5)
  const weights = pool.map((item) => Math.exp((item.u - uMax) / safeTemp))
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)

  if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
    return pool[0].state
  }

  const rawRand = rng()
  const clampedRand = Number.isFinite(rawRand) ? Math.max(0, Math.min(0.999999999, rawRand)) : 0
  let cursor = clampedRand * totalWeight
  for (let i = 0; i < pool.length; i += 1) {
    cursor -= weights[i]
    if (cursor <= 0) return pool[i].state
  }
  return pool[pool.length - 1].state
}

export function mapStateToSemanticBucket(state: SpeciesIdleStateId): SemanticIdleBucket {
  if (state === 'yawn' || state === 'mini_stretch') {
    return 'yawn_stretch'
  }
  if (
    state === 'look_side_eye' ||
    state === 'cat_ear_twitch_alert' ||
    state === 'look_full_head' ||
    state === 'dog_head_tilt_curious' ||
    state === 'look_core_drift'
  ) {
    return 'alert_or_curious'
  }
  if (
    state === 'cat_ignore_turnaway' ||
    state === 'cat_loaf_nap' ||
    state === 'dozing' ||
    state === 'dog_dream_run' ||
    state === 'slime_doze_puddle' ||
    state === 'slime_nap_puddle' ||
    state === 'slime_jiggle_settle'
  ) {
    return 'rest_or_sleep'
  }
  return 'groom_or_play'
}

export const DEEP_NAP_STATES: ReadonlySet<string> = new Set([
  'cat_loaf_nap',
  'dog_dream_run',
  'slime_nap_puddle'
])

export const DOZE_STATES: ReadonlySet<string> = new Set(['dozing', 'slime_doze_puddle'])

export const CALM_IDLE_STATES: ReadonlySet<string> = new Set([
  'dozing',
  'base_aloof',
  'base_eager',
  'base_jiggle',
  'slime_doze_puddle',
  'cat_ignore_turnaway'
])

export const PHYSICAL_STATES: ReadonlySet<string> = new Set([
  'drag_scruff_freeze',
  'drag_paddle',
  'drag_teardrop_stretch',
  'physics_fall',
  'physics_bounce',
  'physics_land'
])

export const DIRECT_INTERACTION_STATES: ReadonlySet<string> = new Set([
  'headpat_purr',
  'headpat_lean_in',
  'headpat_ripple',
  'poke_annoyed',
  'poke_play_bow',
  'poke_squish_boing',
  'poke_hiss',
  'poke_flustered',
  'poke_pancake_burst',
  'drop_bounce',
  'gravity_preview',
  'slime_jiggle_settle'
])

export const BASE_IDLE_STATES: ReadonlySet<string> = new Set([
  'base_aloof',
  'base_eager',
  'base_jiggle'
])

export function isDeepNapState(state: string): boolean {
  return DEEP_NAP_STATES.has(state)
}

export function isDozeState(state: string): boolean {
  return DOZE_STATES.has(state)
}

export function isSleepState(state: string): boolean {
  return DEEP_NAP_STATES.has(state) || DOZE_STATES.has(state)
}

export function isCalmIdleState(state: string): boolean {
  return CALM_IDLE_STATES.has(state)
}

export function isPhysicalIdleState(state: string): boolean {
  return PHYSICAL_STATES.has(state)
}

export function isDirectInteractionState(state: string): boolean {
  return DIRECT_INTERACTION_STATES.has(state)
}

export function isBaseIdleState(state: string): boolean {
  return BASE_IDLE_STATES.has(state)
}

export function normalizeMicroAction(raw: string | null | undefined): SupportedMicroAction {
  if (raw === 'nod' || raw === 'peek' || raw === 'cheer' || raw === 'sigh') {
    return raw
  }
  return 'none'
}

export function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2
}

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}
