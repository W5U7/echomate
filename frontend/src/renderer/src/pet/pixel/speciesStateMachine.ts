import type {
  CompanionBehaviorSignal,
  CompanionBondHydration,
  DesktopWorkRhythmPayload,
  PetBodyHitZone,
  PetInteractionEvent,
  PetInteractionOutcome
} from '@renderer/pet/rendererContract'
import type { DesktopPerchSurfaceKind } from '@shared/electronIpcContract'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

import {
  pushPixelParticle,
  stepPixelParticles,
  type PixelParticle,
  type SpawnPixelParticleInput
} from './pixelPetParticles'
import { getSpeciesProfile } from './species/registry'
import {
  clamp01,
  createNeutralSpeciesOverlay,
  isBaseIdleState,
  isDeepNapState,
  isDirectInteractionState,
  isDozeState,
  isPhysicalIdleState,
  isSleepState,
  normalizeMicroAction,
  resolveCircadianMultiplier,
  sampleModifiedBoltzmann,
  type ActiveMicroAction,
  type OverlayBuildContext,
  type SessionAffinitySnapshot,
  type SpeciesBehaviorOverlay,
  type SpeciesIdleStateId,
  type SpeciesProfile
} from './species/speciesProfile'

export interface SpeciesStateTickInput {
  dtMs: number
  emotion: PetEmotion
  activity: PetActivity
  /** Optional local hour (0..23) used for circadian weighting */
  hour?: number
  /** Optional active SSE pet_reaction microAction */
  microAction?: string | null
  /** Optional incrementing pulse when a new pet_reaction arrives */
  reactionSequence?: number
  /** When true for cat, non-urgent background proactive bubbles do not break back-facing turnaway */
  preserveCatSulking?: boolean
  /** Optional zero-privacy-risk desktop work rhythm snapshot */
  desktopWorkRhythm?: DesktopWorkRhythmPayload | null
  /** Optional active foreground window perch surface */
  desktopPerchSurface?: DesktopPerchSurfaceKind
}

export interface SpeciesStateMachineOptions {
  rng?: () => number
  now?: () => number
  /** Inactivity threshold before entering dozing (default 75s) */
  dozeAfterMs?: number
  /** Inactivity threshold before entering deep napping (default 90s) */
  napAfterMs?: number
  /** Optional listener for high-level companion ecosystem events (sulking, thawing, stress bounce) */
  onCompanionSignal?: (signal: CompanionBehaviorSignal) => void
}

const DEFAULT_DOZE_AFTER_MS = 75_000
const DEFAULT_NAP_AFTER_MS = 90_000
const MAX_PHYSICS_FALL_MS = 9000
const MAX_MICRO_REACTION_MS = 4000
const POWER_WAKE_THRESHOLD_MS = 5 * 60_000
const DOG_ATTENTION_BEG_AFTER_MS = 45_000
const DOG_ATTENTION_BEG_COOLDOWN_MS = 30_000
const CAT_IGNORE_THAW_REQUIRED_MS = 600
const CAT_IGNORE_PAT_GAP_RESET_MS = 550
const CAT_SULKING_LOCK_WINDOW_MS = 20_000
const CAT_SUSTAINED_HEADPAT_POSITIVE_MS = 800
const SLIME_STRESS_BOUNCE_THRESHOLD = 0.85
const SLIME_STRESS_BOUNCE_SIGNAL_COOLDOWN_MS = 15_000
const HEADPAT_SUSTAINED_GAP_RESET_MS = 750
const SLIME_MICRO_PUDDLE_DURATION_MS = 2400

export class SpeciesStateMachine {
  private readonly profile: SpeciesProfile
  private readonly rng: () => number
  private readonly now: () => number
  private readonly dozeAfterMs: number
  private readonly napAfterMs: number
  private onCompanionSignal: ((signal: CompanionBehaviorSignal) => void) | null = null

  private state: SpeciesIdleStateId
  private stateElapsedMs = 0
  private breathElapsedMs = 0
  private inactivityMs = 0
  private nextMicroIdleInMs = 0

  // Blink clock (species-configured interval, duration, double-blink chance)
  private nextBlinkInMs = 0
  private blinkRemainingMs = 0
  private doubleBlinkQueued = false
  private doubleBlinkGapMs = 0

  private lookAroundFirstDir: -1 | 1 = -1
  private nextSpeciesToggle: 'specialA' | 'specialB' = 'specialA'
  private napZzzCooldownMs = 0
  private napExtraCooldownMs = 0
  private headpatHeartCooldownMs = 0
  private headpatSustainedMs = 0
  private headpatSinceLastPatMs = Infinity
  private headpatPatCount = 0
  private lastHeadpatZone: PetBodyHitZone | null = null
  private lastPokeZone: PetBodyHitZone | null = null
  private attentionBegCooldownMs = 0

  // Cat turnaway hysteresis thawing tracker
  private ignoreThawAccumMs = 0
  private ignoreThawSinceLastPatMs = Infinity
  private catSulkingLockUntilMs = 0
  private catSustainedHeadpatSignaled = false
  private lastSlimeStressBounceSignalMs = -Infinity

  // Explicit preview/programmatic flags
  private triggeredExplicitly = false
  private previewForcedSleep = false
  private sleepRetainedThroughEmotion = false
  private microIdlePuddleActive = false

  // Per-state one-shot particle guard
  private readonly spawnedOnceKeys = new Set<string>()

  // Session Affinity / Annoyance / Bounce Energy Tracker (in-memory only)
  private affinity = 0.2
  private annoyance = 0
  private recentBounceEnergy = 0

  // SSE pet_reaction microAction arbitration state
  private activeMicroAction: ActiveMicroAction | null = null
  private sleepMicroAction: ActiveMicroAction | null = null
  private suspendedMicroAction: ActiveMicroAction | null = null
  private sleepMicroActionElapsedMs = 0
  private lastHandledReactionSequence: number | null = null
  private lastEmotion: PetEmotion = 'calm'

  // Visibility & Power Pause clocks
  private powerPaused = false
  private powerPausedAtMs: number | null = null
  private hiddenAtMs: number | null = null

  // Phase 3 Desktop environment resonance (zero-privacy-risk work rhythm + window perch)
  private desktopWorkRhythm: DesktopWorkRhythmPayload | null = null
  private desktopPerchSurface: DesktopPerchSurfaceKind = 'none'

  // Cursor Look-At (raw target + viscous filtered state)
  private hasCursorLook = false
  private targetLookX = 0
  private targetLookY = 0
  private filteredLookX = 0
  private filteredLookY = 0

  // Drag & Gravity Physics state (with flight-level wall/floor impulse tracking)
  private dragVelocityX = 0
  private dragSwayX = 0
  private physicsVx = 0
  private physicsVy = 0
  private physicsImpactSpeed = 0
  private physicsImpactKind: 'floor' | 'wall' | 'ceiling' = 'floor'
  private physicsOnFloorSlide = false
  private physicsPeakImpactSpeed = 0
  private physicsWallImpulseSpeed = 0
  private physicsWallSide: -1 | 0 | 1 = 0
  private physicsLandImpulseSpeed = 0
  private physicsSettleImpulseSpeed = 0
  private physicsSettleWallImpulseSpeed = 0
  private physicsSettleWallSide: -1 | 0 | 1 = 0
  private hadSignificantPhysicsImpact = false

  // Workbench gravity_drop preview state
  private previewDropY = 0
  private previewDropVy = 0
  private previewBounceFlashMs = 0
  private previewDropSettledMs = -1

  private readonly particles: PixelParticle[] = []
  private cachedLocalHour = -1
  private cachedLocalHourAtMs = 0

  constructor(style: PixelPetStyle, options: SpeciesStateMachineOptions = {}) {
    this.profile = getSpeciesProfile(style)
    this.rng = options.rng ?? Math.random
    this.now = options.now ?? (() => Date.now())
    this.dozeAfterMs = options.dozeAfterMs ?? DEFAULT_DOZE_AFTER_MS
    this.napAfterMs = options.napAfterMs ?? DEFAULT_NAP_AFTER_MS
    this.onCompanionSignal = options.onCompanionSignal ?? null
    this.state = this.profile.roles.base
    this.nextMicroIdleInMs = this.randomRange(10_000, 22_000)
    const [blinkMin, blinkMax] = this.profile.motion.blinkIntervalRangeMs
    this.nextBlinkInMs = this.randomRange(blinkMin, blinkMax)
  }

  getStyle(): PixelPetStyle {
    return this.profile.style
  }

  getProfile(): SpeciesProfile {
    return this.profile
  }

  getState(): SpeciesIdleStateId {
    return this.state
  }

  getParticles(): readonly PixelParticle[] {
    return this.particles
  }

  getAffinitySnapshot(): SessionAffinitySnapshot {
    return {
      affinity: this.affinity,
      annoyance: this.annoyance,
      recentBounceEnergy: this.recentBounceEnergy
    }
  }

  setCompanionSignalListener(listener: ((signal: CompanionBehaviorSignal) => void) | null): void {
    this.onCompanionSignal = listener
  }

  isSulkingLocked(): boolean {
    if (this.profile.style !== 'cat') return false
    return (
      this.state === 'cat_ignore_turnaway' ||
      this.state === 'poke_hiss' ||
      this.catSulkingLockUntilMs > this.now()
    )
  }

  hydrateCompanionBond(bond: CompanionBondHydration): void {
    if (typeof bond.petAffinity === 'number' && Number.isFinite(bond.petAffinity)) {
      this.affinity = clamp01(bond.petAffinity)
    }
    if (
      this.profile.style === 'cat' &&
      bond.moodStance === 'sulking' &&
      typeof bond.coolDownRemainingMs === 'number' &&
      bond.coolDownRemainingMs > 0
    ) {
      this.catSulkingLockUntilMs = Math.max(
        this.catSulkingLockUntilMs,
        this.now() + bond.coolDownRemainingMs
      )
      this.activeMicroAction = null
      this.suspendedMicroAction = null
      this.sleepMicroAction = null
      if (
        !isPhysicalIdleState(this.state) &&
        this.state !== 'cat_ignore_turnaway' &&
        this.state !== 'poke_hiss'
      ) {
        this.state = 'cat_ignore_turnaway'
        this.stateElapsedMs = 0
        this.triggeredExplicitly = false
        this.spawnedOnceKeys.clear()
      }
    }
  }

  hasActiveReaction(): boolean {
    return this.state === 'micro_reaction' || this.sleepMicroAction !== null
  }

  /** True while a pet_reaction microAction is either playing or suspended under P4 direct interaction */
  isMicroActionActive(): boolean {
    return (
      this.state === 'micro_reaction' ||
      this.sleepMicroAction !== null ||
      this.suspendedMicroAction !== null
    )
  }

  isPowerPaused(): boolean {
    return this.powerPaused
  }

  getDesktopPerchSurface(): DesktopPerchSurfaceKind {
    return this.desktopPerchSurface
  }

  getDesktopWorkRhythm(): DesktopWorkRhythmPayload | null {
    return this.desktopWorkRhythm ? { ...this.desktopWorkRhythm } : null
  }

  setDesktopPerchSurface(surface: DesktopPerchSurfaceKind): void {
    this.desktopPerchSurface = surface
  }

  /**
   * Applies zero-privacy-risk desktop work rhythm (`active` | `focused` | `idle`)
   * and triggers gentle non-intrusive species micro-cues in base idle (or wakes gracefully
   * from autonomous doze/nap when the user returns via `idle -> active`).
   */
  setDesktopWorkRhythm(
    next: DesktopWorkRhythmPayload | null,
    options: { suppressCue?: boolean } = {}
  ): void {
    const prev = this.desktopWorkRhythm
    this.desktopWorkRhythm = next && next.enabled ? { ...next } : null
    if (!this.desktopWorkRhythm || options.suppressCue) return

    // Strictly non-intrusive: never interrupt power pause or cat cold-war sulking!
    if (this.powerPaused || (this.profile.style === 'cat' && this.isSulkingLocked())) return

    const style = this.profile.style
    const prevState = prev?.enabled ? prev.state : null
    const nextState = this.desktopWorkRhythm.state

    // Graceful wake when user returns to the computer (`idle -> active`) while pet dozed/napped
    if (
      prevState === 'idle' &&
      nextState === 'active' &&
      isSleepState(this.state) &&
      !this.previewForcedSleep
    ) {
      this.inactivityMs = 0
      this.sleepRetainedThroughEmotion = false
      this.microIdlePuddleActive = false
      this.sleepMicroAction = null
      this.sleepMicroActionElapsedMs = 0
      const welcomeState: SpeciesIdleStateId =
        style === 'cat'
          ? 'cat_ear_twitch_alert'
          : style === 'dog'
            ? 'dog_happy_panting'
            : 'slime_crown_slip_recover'
      this.enterState(welcomeState, { explicit: true })
      return
    }

    // Never interrupt physical motion, direct interactions, active speech, or sleep for other cues
    if (!isBaseIdleState(this.state)) return

    if (this.desktopWorkRhythm.sedentaryReminderDue) {
      const stretchState: SpeciesIdleStateId =
        style === 'slime' ? 'slime_belly_star_pop' : 'mini_stretch'
      this.enterState(stretchState, { explicit: true })
      return
    }

    if (prevState === 'idle' && nextState === 'active') {
      this.inactivityMs = 0
      const welcomeState: SpeciesIdleStateId =
        style === 'cat'
          ? 'cat_ear_twitch_alert'
          : style === 'dog'
            ? 'dog_happy_panting'
            : 'slime_crown_slip_recover'
      this.enterState(welcomeState, { explicit: true })
    } else if (prevState === 'active' && nextState === 'focused') {
      const focusState: SpeciesIdleStateId =
        style === 'cat'
          ? 'look_side_eye'
          : style === 'dog'
            ? 'dog_head_tilt_curious'
            : 'look_core_drift'
      this.enterState(focusState, { explicit: true })
    }
  }

  private resolveWorkRhythmSleepMultiplier(): number {
    if (!this.desktopWorkRhythm?.enabled) return 1
    if (this.desktopWorkRhythm.state === 'active') return 3
    if (this.desktopWorkRhythm.state === 'focused') return 2
    if (this.desktopWorkRhythm.state === 'idle') return 0.75
    return 1
  }

  getEffectiveDozeThresholdMs(hour: number): number {
    return (
      this.dozeAfterMs *
      resolveCircadianMultiplier(this.profile.motion.circadian, hour) *
      this.resolveWorkRhythmSleepMultiplier()
    )
  }

  getEffectiveNapThresholdMs(hour: number): number {
    return (
      this.napAfterMs *
      resolveCircadianMultiplier(this.profile.motion.circadian, hour) *
      this.resolveWorkRhythmSleepMultiplier()
    )
  }

  /** Direct Boltzmann micro-idle sampler (exposed for deterministic statistical testing) */
  pickNextMicroIdle(hour: number, emotion: PetEmotion = 'calm'): SpeciesIdleStateId {
    const candidates = this.profile.computeIdleUtilities({
      hour,
      emotion,
      inactivityMs: this.inactivityMs,
      affinity: this.affinity,
      annoyance: this.annoyance,
      recentBounceEnergy: this.recentBounceEnergy,
      attentionBegCooldownMs: this.attentionBegCooldownMs,
      workRhythm: this.desktopWorkRhythm,
      perchSurface: this.desktopPerchSurface
    })
    return sampleModifiedBoltzmann(
      candidates,
      this.profile.motion.boltzmannTemperature,
      this.profile.motion.boltzmannCutoffDelta,
      this.rng
    )
  }

  /**
   * Resets session-level emotional memory (affinity, annoyance, turnaway cooldown) without
   * tearing down layout — used when switching between two characters sharing the same pixelStyle.
   */
  resetSession(reason: 'character-changed' | 'style-changed' | 'manual' = 'manual'): void {
    this.affinity = 0.2
    this.annoyance = 0
    this.recentBounceEnergy = 0
    this.inactivityMs = 0
    this.ignoreThawAccumMs = 0
    this.ignoreThawSinceLastPatMs = Infinity
    this.catSulkingLockUntilMs = 0
    this.catSustainedHeadpatSignaled = false
    this.lastSlimeStressBounceSignalMs = -Infinity
    this.headpatSustainedMs = 0
    this.headpatSinceLastPatMs = Infinity
    this.headpatPatCount = 0
    this.lastHeadpatZone = null
    this.lastPokeZone = null
    this.attentionBegCooldownMs = 0
    this.activeMicroAction = null
    this.sleepMicroAction = null
    this.suspendedMicroAction = null
    this.sleepMicroActionElapsedMs = 0
    this.sleepRetainedThroughEmotion = false
    this.previewForcedSleep = false
    this.microIdlePuddleActive = false
    this.lastHandledReactionSequence = null

    if (reason === 'style-changed') {
      this.reset()
      return
    }

    // Clear lingering irritation, sleep, or interaction states so character A never leaks into character B
    if (!isPhysicalIdleState(this.state)) {
      this.clearAllPhysicsImpactMemory()
      if (this.state !== this.profile.roles.base) {
        this.enterState(this.profile.roles.base)
      }
    }
  }

  /** Freeze autonomous clocks on tab/window hide without wiping current state */
  onVisibilityHidden(): void {
    if (this.hiddenAtMs === null) {
      this.hiddenAtMs = this.now()
    }
  }

  /** Purge particles that expired while hidden; preserve inactivityMs & current state */
  onVisibilityRestored(): void {
    if (this.hiddenAtMs !== null) {
      const hiddenDuration = Math.max(0, this.now() - this.hiddenAtMs)
      this.hiddenAtMs = null
      if (hiddenDuration > 0) {
        stepPixelParticles(this.particles, hiddenDuration)
      }
    }
  }

  /** Handle OS sleep / lock-screen suspension & gentle species wake after >5min pause */
  setPowerPaused(paused: boolean): void {
    if (paused) {
      if (!this.powerPaused) {
        this.powerPaused = true
        this.powerPausedAtMs = this.now()
      }
      return
    }

    if (!this.powerPaused) return
    const pausedDurationMs =
      this.powerPausedAtMs !== null ? Math.max(0, this.now() - this.powerPausedAtMs) : 0
    this.powerPaused = false
    this.powerPausedAtMs = null

    if (pausedDurationMs > 0) {
      stepPixelParticles(this.particles, pausedDurationMs)
    }

    if (pausedDurationMs > POWER_WAKE_THRESHOLD_MS) {
      this.inactivityMs = 0
      this.previewForcedSleep = false
      this.sleepRetainedThroughEmotion = false
      this.sleepMicroAction = null
      this.clearAllPhysicsImpactMemory()
      const wakeState = this.profile.roles.powerWakeAction
      if (wakeState) {
        this.enterState(wakeState, { explicit: true })
      } else {
        this.enterState(this.profile.roles.base)
      }
    }
  }

  /**
   * Explicit SSE pet_reaction microAction arbitration (Layer 0 P5):
   * - Never interrupts P0 physical (drag/physics) or P4 direct interactions (headpat/poke/settle).
   * - During sleep: 'none' keeps sleep intact (even if companion emotion changed);
   *   'nod'/'peek' play directly on top of sleep without startled_wake;
   *   'sigh' gently wakes into sigh reaction; 'cheer' wakes joyfully without startled_wake.
   */
  handlePetReaction(
    rawMicroAction: string | null | undefined,
    emotion: PetEmotion,
    reactionSequence?: number
  ): void {
    this.lastEmotion = emotion
    if (reactionSequence !== undefined) {
      this.lastHandledReactionSequence = reactionSequence
    }
    // OPT-CAT-E1: cold-war sulking hysteresis resists background proactive micro-actions / pet_reactions
    if (this.profile.style === 'cat' && this.isSulkingLocked()) {
      return
    }
    const microAction = normalizeMicroAction(rawMicroAction)
    if (microAction === 'none') {
      this.sleepMicroAction = null
      this.sleepMicroActionElapsedMs = 0
      this.suspendedMicroAction = null
      if (this.state === 'micro_reaction') {
        this.activeMicroAction = null
        this.enterState(this.profile.roles.base)
      } else {
        this.activeMicroAction = null
      }
      if (isSleepState(this.state)) {
        this.sleepRetainedThroughEmotion = true
      }
      return
    }

    if (microAction === 'cheer') {
      this.affinity = clamp01(this.affinity + 0.12)
      this.annoyance = clamp01(this.annoyance - 0.1)
    }

    // P0 & P4 strictly preempt microAction displacement/mouth overrides; keep suspended badge & subtle cue
    if (isPhysicalIdleState(this.state) || isDirectInteractionState(this.state)) {
      this.suspendedMicroAction = microAction
      if (microAction === 'cheer' && isDirectInteractionState(this.state)) {
        this.spawnParticle({
          kind: this.profile.style === 'slime' ? 'bubble' : 'sparkle',
          x: 46,
          y: this.profile.style === 'slime' ? 22 : 12
        })
      }
      return
    }

    // Sleep arbitration (P5 vs Sleep): NEVER trigger startled_wake!
    if (isSleepState(this.state)) {
      this.suspendedMicroAction = null
      if (microAction === 'nod' || microAction === 'peek') {
        this.sleepRetainedThroughEmotion = true
        this.sleepMicroAction = microAction
        this.sleepMicroActionElapsedMs = 0
        this.spawnedOnceKeys.delete(`sleep_react_${microAction}`)
        return
      }
      // 'sigh' or 'cheer': exit sleep gracefully into species-specific micro_reaction
      this.inactivityMs = 0
      this.previewForcedSleep = false
      this.sleepRetainedThroughEmotion = false
      this.microIdlePuddleActive = false
      this.sleepMicroAction = null
      this.activeMicroAction = microAction
      this.enterState('micro_reaction', { explicit: true })
      return
    }

    // Autonomous idle (base or micro-idle): smoothly interrupt into species micro_reaction
    this.inactivityMs = 0
    this.microIdlePuddleActive = false
    this.suspendedMicroAction = null
    this.activeMicroAction = microAction
    this.enterState('micro_reaction', { explicit: true })
  }

  clearPetReaction(): void {
    this.sleepMicroAction = null
    this.sleepMicroActionElapsedMs = 0
    this.suspendedMicroAction = null
    if (this.state === 'micro_reaction') {
      const completedAction = this.activeMicroAction
      this.activeMicroAction = null
      if (
        completedAction === 'cheer' &&
        this.profile.style === 'dog' &&
        this.lastEmotion === 'happy' &&
        this.rng() < 0.35
      ) {
        this.enterState('dog_spin_zoomies', { explicit: false })
        return
      }
      this.enterState(this.profile.roles.base)
    } else {
      this.activeMicroAction = null
    }
  }

  /** Notify state machine of direct non-reaction interaction (chat activity change, manual emotion change) */
  notifyInteraction(): void {
    this.inactivityMs = 0
    this.previewForcedSleep = false
    this.sleepRetainedThroughEmotion = false
    this.microIdlePuddleActive = false
    this.sleepMicroAction = null
    this.suspendedMicroAction = null
    if (isSleepState(this.state)) {
      this.enterState('startled_wake')
      this.spawnParticle({
        kind: this.profile.style === 'slime' ? 'bubble' : 'sparkle',
        x: 46,
        y: this.profile.style === 'slime' ? 24 : 12
      })
    }
  }

  /**
   * Prompts species-specific celebratory idles (dog_spin_zoomies / slime_bubble_split_preview)
   * shortly after a cross-channel main-chat or proactive emotion sync lands on 'happy'.
   */
  notifyEmotionSync(emotion: PetEmotion): void {
    this.lastEmotion = emotion
    if (emotion !== 'happy') return
    if (this.profile.style !== 'dog' && this.profile.style !== 'slime') return
    if (isPhysicalIdleState(this.state) || isDirectInteractionState(this.state)) return
    this.nextMicroIdleInMs = Math.min(this.nextMicroIdleInMs, 300)
  }

  private buildInteractionOutcome(
    handled: boolean,
    sentiment: PetInteractionOutcome['sentiment'] = 'neutral'
  ): PetInteractionOutcome {
    return {
      handled,
      style: this.profile.style,
      resultingState: this.state,
      sentiment
    }
  }

  handleInteraction(event: PetInteractionEvent): PetInteractionOutcome {
    if (event.type === 'pointer-look') {
      this.hasCursorLook = true
      const { gazeDeadzoneX, gazeDeadzoneY, gazeFilterTauMs } = this.profile.motion
      this.targetLookX = Math.abs(event.dx) < gazeDeadzoneX ? 0 : event.dx > 0 ? 1 : -1
      this.targetLookY = Math.abs(event.dy) < gazeDeadzoneY ? 0 : event.dy > 0 ? 1 : -1
      if (gazeFilterTauMs <= 0) {
        this.filteredLookX = this.targetLookX
        this.filteredLookY = this.targetLookY
      }
      return this.buildInteractionOutcome(true)
    }

    if (event.type === 'pointer-clear') {
      this.hasCursorLook = false
      this.targetLookX = 0
      this.targetLookY = 0
      this.ignoreThawAccumMs = 0
      this.ignoreThawSinceLastPatMs = Infinity
      if (this.profile.motion.gazeFilterTauMs <= 0) {
        this.filteredLookX = 0
        this.filteredLookY = 0
      }
      return this.buildInteractionOutcome(true)
    }

    if (event.type === 'drag-start') {
      this.inactivityMs = 0
      this.previewForcedSleep = false
      this.sleepRetainedThroughEmotion = false
      this.microIdlePuddleActive = false
      this.sleepMicroAction = null
      this.activeMicroAction = null
      this.suspendedMicroAction = null
      this.clearAllPhysicsImpactMemory()
      this.dragVelocityX = 0
      this.dragSwayX = 0
      this.enterState(this.profile.roles.drag)
      return this.buildInteractionOutcome(true)
    }

    if (event.type === 'drag-move') {
      this.inactivityMs = 0
      this.dragVelocityX = Math.max(-40, Math.min(40, event.velocityX))
      if (this.state !== this.profile.roles.drag) {
        this.enterState(this.profile.roles.drag)
      }
      return this.buildInteractionOutcome(true)
    }

    if (event.type === 'drag-end') {
      this.inactivityMs = 0
      this.clearAllPhysicsImpactMemory()
      this.dragVelocityX = 0
      this.dragSwayX = 0
      this.enterState('drop_bounce')
      this.profile.spawnImpactParticles('floor', 0, (p) => this.spawnParticle(p))
      return this.buildInteractionOutcome(true)
    }

    if (event.type === 'physics-event') {
      const prevPhysicsVx = this.physicsVx
      this.inactivityMs = 0
      this.previewForcedSleep = false
      this.sleepRetainedThroughEmotion = false
      this.microIdlePuddleActive = false
      this.sleepMicroAction = null
      this.activeMicroAction = null
      this.suspendedMicroAction = null
      this.dragVelocityX = 0
      this.dragSwayX = 0
      this.physicsVx = event.vx
      this.physicsVy = event.vy
      this.physicsImpactSpeed = event.impactSpeed

      if (event.phase === 'fall') {
        if (this.state !== 'physics_fall' && this.state !== 'physics_bounce') {
          this.resetPhysicsFlightMemory()
        }
        this.physicsOnFloorSlide = false
        this.enterState('physics_fall')
        return this.buildInteractionOutcome(true)
      }
      if (event.phase === 'bounce') {
        this.physicsImpactKind = 'floor'
        this.physicsOnFloorSlide = false
        this.physicsPeakImpactSpeed = Math.max(this.physicsPeakImpactSpeed, event.impactSpeed)
        this.hadSignificantPhysicsImpact = true
        this.recentBounceEnergy = clamp01(
          Math.max(this.recentBounceEnergy, 0.3 + (event.impactSpeed / 1100) * 0.7)
        )
        this.enterState('physics_bounce')
        this.profile.spawnImpactParticles(
          'floor',
          event.vx,
          (p) => this.spawnParticle(p),
          event.impactSpeed
        )
        return this.buildInteractionOutcome(true)
      }
      if (event.phase === 'wall-bonk') {
        const expectedCeilingVy = event.impactSpeed * this.profile.motion.ceilingRestitution
        const expectedWallAbsVx = event.impactSpeed * this.profile.motion.wallRestitution
        const matchesCeilingVy =
          event.vy > 0 &&
          Math.abs(event.vy - expectedCeilingVy) <= Math.max(4, event.impactSpeed * 0.03)
        const deviatesFromWallVx =
          Math.abs(Math.abs(event.vx) - expectedWallAbsVx) > Math.max(12, event.impactSpeed * 0.05)
        const preservesHorizontalDir =
          prevPhysicsVx !== 0 && event.vx !== 0 && Math.sign(event.vx) === Math.sign(prevPhysicsVx)
        const isCeiling =
          event.impactSpeed > 0 &&
          event.vy > 0 &&
          (Math.abs(event.vx) < 45 ||
            (matchesCeilingVy && (deviatesFromWallVx || preservesHorizontalDir)))
        this.physicsImpactKind = isCeiling ? 'ceiling' : 'wall'
        this.physicsOnFloorSlide = !isCeiling && Math.abs(event.vy) < 1
        this.physicsPeakImpactSpeed = Math.max(this.physicsPeakImpactSpeed, event.impactSpeed)
        if (!isCeiling) {
          this.physicsWallImpulseSpeed = Math.max(this.physicsWallImpulseSpeed, event.impactSpeed)
          this.physicsWallSide = event.vx > 0 ? -1 : event.vx < 0 ? 1 : 0
        }
        this.hadSignificantPhysicsImpact = true
        this.recentBounceEnergy = clamp01(
          Math.max(this.recentBounceEnergy, 0.35 + (event.impactSpeed / 1100) * 0.65)
        )
        this.maybeEmitSlimeStressBounce()
        this.enterState('physics_bounce')
        this.profile.spawnImpactParticles(
          this.physicsImpactKind,
          event.vx,
          (p) => this.spawnParticle(p),
          event.impactSpeed
        )
        return this.buildInteractionOutcome(true)
      }
      this.physicsOnFloorSlide = false
      const effectiveLandImpulse = Math.max(
        event.impactSpeed,
        Math.round(this.physicsPeakImpactSpeed * 0.72),
        Math.round(this.physicsWallImpulseSpeed * 0.85)
      )
      this.physicsLandImpulseSpeed = effectiveLandImpulse
      this.physicsSettleImpulseSpeed = effectiveLandImpulse
      this.physicsSettleWallImpulseSpeed = this.physicsWallImpulseSpeed
      this.physicsSettleWallSide = this.physicsWallSide
      if (effectiveLandImpulse >= 60) {
        this.hadSignificantPhysicsImpact = true
        this.recentBounceEnergy = clamp01(
          Math.max(this.recentBounceEnergy, 0.25 + (effectiveLandImpulse / 1100) * 0.75)
        )
        this.maybeEmitSlimeStressBounce()
      }
      if (event.impactSpeed >= 60) {
        this.profile.spawnImpactParticles(
          'floor',
          0,
          (p) => this.spawnParticle(p),
          event.impactSpeed
        )
      }
      this.enterState('physics_land')
      return this.buildInteractionOutcome(true)
    }

    if (event.type === 'headpat') {
      this.inactivityMs = 0
      this.previewForcedSleep = false
      this.sleepRetainedThroughEmotion = false
      this.microIdlePuddleActive = false
      this.sleepMicroAction = null
      if (this.state === this.profile.roles.drag || isPhysicalIdleState(this.state)) {
        return this.buildInteractionOutcome(false)
      }
      if (
        this.profile.roles.postImpactSettle !== null &&
        this.state === this.profile.roles.postImpactSettle
      ) {
        return this.buildInteractionOutcome(false)
      }

      // Cat turnaway hysteresis: requires sustained headpat >= 600ms to thaw early!
      if (
        this.profile.roles.postAngryCooldown !== null &&
        this.state === this.profile.roles.postAngryCooldown
      ) {
        const wasContinuouslyPatting = this.ignoreThawSinceLastPatMs <= CAT_IGNORE_PAT_GAP_RESET_MS
        if (!wasContinuouslyPatting) {
          this.ignoreThawAccumMs = 0
        }
        this.ignoreThawSinceLastPatMs = 0
        if (this.ignoreThawAccumMs < CAT_IGNORE_THAW_REQUIRED_MS) {
          return this.buildInteractionOutcome(false)
        }
        // Thawed!
        this.ignoreThawAccumMs = 0
        this.ignoreThawSinceLastPatMs = Infinity
        this.catSulkingLockUntilMs = 0
        this.emitCompanionSignal({ kind: 'cat_sulking_thawed' })
      }

      const alreadyPatting = this.state === this.profile.roles.headpat
      this.affinity = clamp01(this.affinity + 0.18)
      this.annoyance = clamp01(this.annoyance - 0.35)
      if (!alreadyPatting) {
        this.headpatSustainedMs = 0
        this.headpatPatCount = 1
        this.catSustainedHeadpatSignaled = false
      } else {
        this.headpatPatCount += 1
      }
      this.headpatSinceLastPatMs = 0
      this.lastHeadpatZone = event.hitZone ?? null
      this.enterState(this.profile.roles.headpat)
      if (!alreadyPatting || this.headpatHeartCooldownMs <= 0) {
        this.profile.spawnHeadpatParticles(
          { rng: this.rng, sustainedMs: this.headpatSustainedMs },
          (p) => this.spawnParticle(p)
        )
        this.headpatHeartCooldownMs = this.profile.motion.headpatHeartIntervalMs
      }
      return this.buildInteractionOutcome(true, 'positive')
    }

    if (event.type === 'poke') {
      this.inactivityMs = 0
      this.previewForcedSleep = false
      this.sleepRetainedThroughEmotion = false
      this.microIdlePuddleActive = false
      this.sleepMicroAction = null
      if (isPhysicalIdleState(this.state)) return this.buildInteractionOutcome(false)

      // Slime viscoelastic aftershock guard: block opposite deformations during 480ms settle period
      if (
        this.profile.roles.postImpactSettle !== null &&
        this.state === this.profile.roles.postImpactSettle
      ) {
        return this.buildInteractionOutcome(false)
      }

      this.lastPokeZone = event.hitZone ?? null
      const angryThreshold = this.profile.gesture.pokeAngryComboThreshold
      // OPT-CAT-P4: Touching a cat's sensitive tail immediately bristles into poke_hiss!
      const isTailEscalation = this.profile.style === 'cat' && event.hitZone === 'tail_rear'
      const isAngry = event.comboCount >= angryThreshold || isTailEscalation

      if (isAngry) {
        this.annoyance = clamp01(this.annoyance + (isTailEscalation ? 0.45 : 0.55))
        this.affinity = clamp01(this.affinity - 0.12)
        if (this.profile.style === 'slime') {
          this.recentBounceEnergy = 1
          this.maybeEmitSlimeStressBounce()
        }
        this.enterState(this.profile.roles.pokeAngry)
        this.profile.spawnPokeParticles(true, (p) => this.spawnParticle(p))
        // Slime treats rapid poking as squishy stress-relief bounce energy, never annoyance
        return this.buildInteractionOutcome(
          true,
          this.profile.style === 'slime' ? 'neutral' : 'negative'
        )
      } else {
        let sentiment: PetInteractionOutcome['sentiment'] = 'neutral'
        if (this.profile.style === 'slime' && event.hitZone === 'crown_ear') {
          // Tapping slime's miniature crown makes it slip and pop cleanly back into place!
          this.recentBounceEnergy = clamp01(this.recentBounceEnergy + 0.25)
          this.enterState('slime_crown_slip_recover', { explicit: true })
          this.profile.spawnPokeParticles(false, (p) => this.spawnParticle(p))
          return this.buildInteractionOutcome(true, 'neutral')
        }
        if (this.profile.style === 'dog') {
          // Dog treats combos 1..3 as positive playful invitations (extra boost on belly rubs!)
          this.affinity = clamp01(this.affinity + (event.hitZone === 'belly' ? 0.12 : 0.08))
          sentiment = 'positive'
        } else if (this.profile.style === 'cat') {
          this.annoyance = clamp01(this.annoyance + 0.25)
          sentiment = 'negative'
        } else {
          this.recentBounceEnergy = clamp01(this.recentBounceEnergy + 0.35)
          this.maybeEmitSlimeStressBounce()
        }
        this.enterState(this.profile.roles.poke)
        this.profile.spawnPokeParticles(false, (p) => this.spawnParticle(p))
        return this.buildInteractionOutcome(true, sentiment)
      }
    }

    if (event.type === 'preview-action') {
      const clearSettleForPreview = (): void => {
        if (
          this.profile.roles.postImpactSettle !== null &&
          this.state === this.profile.roles.postImpactSettle
        ) {
          this.clearAllPhysicsImpactMemory()
          this.enterState(this.profile.roles.base)
        }
      }
      if (event.action === 'headpat') {
        clearSettleForPreview()
        if (
          this.profile.roles.postAngryCooldown !== null &&
          this.state === this.profile.roles.postAngryCooldown
        ) {
          this.ignoreThawAccumMs = CAT_IGNORE_THAW_REQUIRED_MS
          this.ignoreThawSinceLastPatMs = 0
        }
        return this.handleInteraction({ type: 'headpat' })
      } else if (event.action === 'poke') {
        clearSettleForPreview()
        return this.handleInteraction({ type: 'poke', comboCount: 1 })
      } else if (event.action === 'poke_angry') {
        clearSettleForPreview()
        return this.handleInteraction({
          type: 'poke',
          comboCount: this.profile.gesture.pokeAngryComboThreshold
        })
      } else if (event.action === 'napping') {
        this.triggerBehavior(this.profile.roles.nap, { previewSleep: true })
      } else if (event.action === 'yawn') {
        this.triggerBehavior('yawn')
      } else if (event.action === 'mini_stretch') {
        this.triggerBehavior('mini_stretch')
      } else if (event.action === 'species_special') {
        const chosen =
          this.nextSpeciesToggle === 'specialA'
            ? this.profile.roles.specialA
            : this.profile.roles.specialB
        this.nextSpeciesToggle = this.nextSpeciesToggle === 'specialA' ? 'specialB' : 'specialA'
        this.triggerBehavior(chosen)
      } else if (event.action === 'gravity_drop') {
        this.inactivityMs = 0
        this.previewForcedSleep = false
        this.previewDropY = -18
        this.previewDropVy = -14
        this.previewBounceFlashMs = 0
        this.previewDropSettledMs = -1
        this.enterState('gravity_preview', { explicit: true })
      }
      return this.buildInteractionOutcome(true)
    }

    return this.buildInteractionOutcome(false)
  }

  /** Programmatically trigger a specific state belonging to this species (for preview tools or tests) */
  triggerBehavior(nextState: SpeciesIdleStateId, options?: { previewSleep?: boolean }): void {
    const resolvedState = this.profile.stateSet.has(nextState) ? nextState : this.profile.roles.base
    this.previewForcedSleep = Boolean(options?.previewSleep)
    this.microIdlePuddleActive = false
    this.sleepMicroAction = null
    this.inactivityMs = isDeepNapState(resolvedState)
      ? this.napAfterMs
      : isDozeState(resolvedState)
        ? this.dozeAfterMs
        : 0
    this.enterState(resolvedState, { explicit: true })
    if (isDeepNapState(resolvedState)) {
      this.napZzzCooldownMs = 200
      this.napExtraCooldownMs = 1200
    }
  }

  spawnParticle(input: SpawnPixelParticleInput): void {
    pushPixelParticle(this.particles, input)
  }

  reset(): void {
    this.state = this.profile.roles.base
    this.stateElapsedMs = 0
    this.breathElapsedMs = 0
    this.inactivityMs = 0
    this.nextMicroIdleInMs = this.randomRange(10_000, 22_000)
    const [blinkMin, blinkMax] = this.profile.motion.blinkIntervalRangeMs
    this.nextBlinkInMs = this.randomRange(blinkMin, blinkMax)
    this.blinkRemainingMs = 0
    this.doubleBlinkQueued = false
    this.doubleBlinkGapMs = 0
    this.nextSpeciesToggle = 'specialA'
    this.napZzzCooldownMs = 0
    this.napExtraCooldownMs = 0
    this.headpatHeartCooldownMs = 0
    this.headpatSustainedMs = 0
    this.headpatSinceLastPatMs = Infinity
    this.headpatPatCount = 0
    this.lastHeadpatZone = null
    this.lastPokeZone = null
    this.attentionBegCooldownMs = 0
    this.ignoreThawAccumMs = 0
    this.ignoreThawSinceLastPatMs = Infinity
    this.catSulkingLockUntilMs = 0
    this.catSustainedHeadpatSignaled = false
    this.lastSlimeStressBounceSignalMs = -Infinity
    this.triggeredExplicitly = false
    this.previewForcedSleep = false
    this.sleepRetainedThroughEmotion = false
    this.microIdlePuddleActive = false
    this.spawnedOnceKeys.clear()
    this.affinity = 0.2
    this.annoyance = 0
    this.recentBounceEnergy = 0
    this.activeMicroAction = null
    this.sleepMicroAction = null
    this.suspendedMicroAction = null
    this.sleepMicroActionElapsedMs = 0
    this.lastHandledReactionSequence = null
    this.lastEmotion = 'calm'
    this.powerPaused = false
    this.powerPausedAtMs = null
    this.hiddenAtMs = null
    this.desktopWorkRhythm = null
    this.desktopPerchSurface = 'none'
    this.hasCursorLook = false
    this.targetLookX = 0
    this.targetLookY = 0
    this.filteredLookX = 0
    this.filteredLookY = 0
    this.dragVelocityX = 0
    this.dragSwayX = 0
    this.physicsVx = 0
    this.physicsVy = 0
    this.physicsImpactSpeed = 0
    this.clearAllPhysicsImpactMemory()
    this.previewDropY = 0
    this.previewDropVy = 0
    this.previewBounceFlashMs = 0
    this.previewDropSettledMs = -1
    this.particles.length = 0
  }

  tick(input: SpeciesStateTickInput): SpeciesBehaviorOverlay {
    const dt = Math.max(0, input.dtMs)
    this.lastEmotion = input.emotion

    if (input.desktopPerchSurface !== undefined) {
      this.desktopPerchSurface = input.desktopPerchSurface
    }
    if (input.desktopWorkRhythm !== undefined) {
      const prevState = this.desktopWorkRhythm?.enabled ? this.desktopWorkRhythm.state : null
      const nextEnabled = Boolean(input.desktopWorkRhythm?.enabled)
      const nextState = nextEnabled ? input.desktopWorkRhythm!.state : null
      const newlySedentary =
        nextEnabled &&
        Boolean(input.desktopWorkRhythm!.sedentaryReminderDue) &&
        !this.desktopWorkRhythm?.sedentaryReminderDue
      this.setDesktopWorkRhythm(input.desktopWorkRhythm, {
        suppressCue: input.activity !== 'idle' || (prevState === nextState && !newlySedentary)
      })
    }

    if (
      input.reactionSequence !== undefined &&
      input.reactionSequence !== this.lastHandledReactionSequence
    ) {
      if (this.lastHandledReactionSequence === null && input.reactionSequence === 0) {
        this.lastHandledReactionSequence = 0
      } else {
        this.handlePetReaction(input.microAction, input.emotion, input.reactionSequence)
      }
    } else if (
      this.isMicroActionActive() &&
      input.microAction !== undefined &&
      (input.microAction === null || input.microAction === 'none')
    ) {
      this.clearPetReaction()
    }

    if (this.powerPaused) {
      return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
    }

    stepPixelParticles(this.particles, dt)

    if (this.headpatHeartCooldownMs > 0) {
      this.headpatHeartCooldownMs = Math.max(0, this.headpatHeartCooldownMs - dt)
    }
    if (this.attentionBegCooldownMs > 0) {
      this.attentionBegCooldownMs = Math.max(0, this.attentionBegCooldownMs - dt)
    }

    // Gradual session memory decay
    if (dt > 0) {
      this.annoyance = clamp01(this.annoyance - dt / 30_000)
      this.recentBounceEnergy = clamp01(this.recentBounceEnergy - dt / 15_000)
      if (this.inactivityMs > 30_000) {
        this.affinity += (0.2 - this.affinity) * Math.min(1, dt / 90_000)
      }
      this.stepGazeFilter(dt)
    }

    // Layer 0 P1..P3: error / talking / thinking strictly preempt idle (except P0 physical motion
    // and OPT-CAT-E1 cat cold-war sulking lock during routine background proactive bubbles)
    if (input.activity !== 'idle') {
      if (
        this.profile.style === 'cat' &&
        input.preserveCatSulking === true &&
        input.activity !== 'error' &&
        (this.state === 'cat_ignore_turnaway' ||
          this.state === 'poke_hiss' ||
          this.catSulkingLockUntilMs > this.now())
      ) {
        if (this.state !== 'cat_ignore_turnaway' && this.state !== 'poke_hiss') {
          this.state = 'cat_ignore_turnaway'
          this.stateElapsedMs = 0
          this.spawnedOnceKeys.clear()
        }
        this.breathElapsedMs += dt
        this.stateElapsedMs += dt
        if (this.state === 'poke_hiss') {
          const hissDur = this.profile.stateDurationsMs.poke_hiss ?? 1400
          if (this.stateElapsedMs >= hissDur) {
            this.enterState('cat_ignore_turnaway')
          }
        } else if (this.state === 'cat_ignore_turnaway') {
          // Keep back-turned / side-glance sulk active throughout background speech without flipping front-facing mid-sentence
          this.stateElapsedMs = Math.min(this.stateElapsedMs, 1450)
        }
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
      const wasSleeping = isSleepState(this.state)
      this.inactivityMs = 0
      this.previewForcedSleep = false
      this.sleepRetainedThroughEmotion = false
      this.microIdlePuddleActive = false
      this.sleepMicroAction = null
      this.activeMicroAction = null
      this.suspendedMicroAction = null
      if (wasSleeping) {
        this.spawnParticle({
          kind: this.profile.style === 'slime' ? 'bubble' : 'sparkle',
          x: 46,
          y: this.profile.style === 'slime' ? 24 : 10
        })
      }
      if (!isPhysicalIdleState(this.state) && this.state !== this.profile.roles.base) {
        if (this.state === this.profile.roles.postImpactSettle) {
          this.clearAllPhysicsImpactMemory()
        }
        this.enterState(this.profile.roles.base)
      }
      if (this.state === this.profile.roles.drag) {
        this.stateElapsedMs += dt
        this.stepDragSway(dt)
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
      if (isPhysicalIdleState(this.state)) {
        this.stateElapsedMs += dt
        return this.stepActivePhysicsOverlay(dt, input.emotion, input.activity)
      }
      return createNeutralSpeciesOverlay(this.profile.roles.base)
    }

    this.breathElapsedMs += dt
    this.stateElapsedMs += dt
    this.inactivityMs += dt

    // P0: Active drag & desktop gravity physics
    if (this.state === this.profile.roles.drag) {
      this.stepDragSway(dt)
      return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
    }

    if (
      this.state === 'physics_fall' ||
      this.state === 'physics_bounce' ||
      this.state === 'physics_land'
    ) {
      return this.stepActivePhysicsOverlay(dt, input.emotion, input.activity)
    }

    if (this.state === 'gravity_preview') {
      return this.stepGravityPreviewOverlay(dt, input.emotion, input.activity)
    }

    // P4: Direct interactions (drop_bounce, headpat, poke, pokeAngry, slime_jiggle_settle)
    if (this.state === 'drop_bounce') {
      const dur = this.profile.stateDurationsMs.drop_bounce ?? 280
      if (this.stateElapsedMs >= dur) {
        this.enterBaseOrSuspendedReaction()
      } else {
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    if (this.state === this.profile.roles.headpat) {
      this.headpatSinceLastPatMs += dt
      if (this.headpatSinceLastPatMs <= HEADPAT_SUSTAINED_GAP_RESET_MS) {
        if (this.headpatPatCount >= 2) {
          this.headpatSustainedMs += dt
        } else {
          this.headpatSustainedMs = Math.min(799, this.headpatSustainedMs + dt)
        }
      }
      if (
        this.profile.style === 'cat' &&
        !this.catSustainedHeadpatSignaled &&
        this.headpatSustainedMs >= CAT_SUSTAINED_HEADPAT_POSITIVE_MS
      ) {
        this.catSustainedHeadpatSignaled = true
        this.emitCompanionSignal({
          kind: 'cat_sustained_headpat',
          sustainedMs: this.headpatSustainedMs
        })
      }
      const dur = this.profile.stateDurationsMs[this.state] ?? 1350
      if (this.stateElapsedMs >= dur) {
        this.headpatSustainedMs = 0
        this.headpatPatCount = 0
        this.headpatSinceLastPatMs = Infinity
        if (this.profile.style === 'dog' && input.emotion === 'happy' && this.rng() < 0.35) {
          this.suspendedMicroAction = null
          this.enterState('dog_spin_zoomies', { explicit: false })
          return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
        }
        this.enterBaseOrSuspendedReaction()
      } else {
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    if (this.state === this.profile.roles.poke) {
      const dur = this.profile.stateDurationsMs[this.state] ?? 560
      if (this.stateElapsedMs >= dur) {
        this.enterBaseOrSuspendedReaction()
      } else {
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    if (this.state === this.profile.roles.pokeAngry) {
      const dur = this.profile.stateDurationsMs[this.state] ?? 1400
      if (this.stateElapsedMs >= dur) {
        const nextAfterAngry =
          this.profile.roles.postAngryCooldown ?? this.profile.roles.postImpactSettle
        if (nextAfterAngry) {
          if (nextAfterAngry === this.profile.roles.postImpactSettle) {
            this.physicsSettleImpulseSpeed = 720
            this.physicsSettleWallImpulseSpeed = 0
            this.physicsSettleWallSide = 0
          }
          this.enterState(nextAfterAngry)
        } else {
          this.enterBaseOrSuspendedReaction()
        }
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
      return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
    }

    if (
      this.profile.roles.postImpactSettle !== null &&
      this.state === this.profile.roles.postImpactSettle
    ) {
      const dur = this.resolvePostImpactSettleDurationMs()
      if (this.stateElapsedMs >= dur) {
        this.physicsSettleImpulseSpeed = 0
        this.physicsSettleWallImpulseSpeed = 0
        this.physicsSettleWallSide = 0
        this.resetPhysicsFlightMemory()
        this.enterBaseOrSuspendedReaction()
      } else {
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    // Cat ignore turnaway hysteresis cooldown (tracks sustained patting to thaw early)
    if (
      this.profile.roles.postAngryCooldown !== null &&
      this.state === this.profile.roles.postAngryCooldown
    ) {
      this.ignoreThawSinceLastPatMs += dt
      if (this.ignoreThawSinceLastPatMs <= CAT_IGNORE_PAT_GAP_RESET_MS) {
        this.ignoreThawAccumMs += dt
      } else {
        this.ignoreThawAccumMs = 0
      }

      const dur = this.profile.stateDurationsMs[this.state] ?? 2200
      if (this.stateElapsedMs >= dur) {
        this.ignoreThawAccumMs = 0
        this.ignoreThawSinceLastPatMs = Infinity
        this.nextMicroIdleInMs = this.randomRange(14_000, 32_000)
        this.enterBaseOrSuspendedReaction()
      } else {
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    this.stepBlinkClock(dt, input.emotion)

    // P5: Active SSE micro_reaction
    if (this.state === 'micro_reaction') {
      if (!this.activeMicroAction || this.stateElapsedMs >= MAX_MICRO_REACTION_MS) {
        this.activeMicroAction = null
        this.enterState(this.profile.roles.base)
      } else {
        const ctx = this.buildOverlayContext(dt, input.emotion, input.activity)
        return this.profile.buildMicroReactionOverlay(
          this.activeMicroAction,
          this.stateElapsedMs,
          ctx
        )
      }
    }

    // P6: startled_wake
    if (this.state === 'startled_wake') {
      const dur = this.profile.stateDurationsMs.startled_wake ?? 460
      if (this.stateElapsedMs >= dur) {
        this.enterState(this.profile.roles.base)
      } else {
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    // P7: Active finite-duration autonomous/preview micro-idles
    const allowsAutoMicroIdles = input.emotion === 'calm' || input.emotion === 'disappointed'
    const allowsAutoSleep = input.emotion === 'calm' || input.emotion === 'disappointed'

    if (this.isTimedAutonomousMicroIdle(this.state)) {
      const duration = this.profile.stateDurationsMs[this.state] ?? 2200
      const emotionPermitted =
        this.triggeredExplicitly ||
        allowsAutoMicroIdles ||
        (input.emotion === 'happy' &&
          (this.state === 'dog_spin_zoomies' || this.state === 'slime_bubble_split_preview'))
      if (!emotionPermitted || this.stateElapsedMs >= duration) {
        this.enterState(this.profile.roles.base)
        this.nextMicroIdleInMs = this.randomRange(14_000, 32_000)
      } else {
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    const localHour = input.hour ?? this.getCachedLocalHour()
    const effectiveDozeMs = this.getEffectiveDozeThresholdMs(localHour)
    const effectiveNapMs = this.getEffectiveNapThresholdMs(localHour)

    // Sleep states (Deep nap & Doze, including seamless slime_doze_puddle micro-idle handoff)
    const canRemainSleeping =
      allowsAutoSleep ||
      this.previewForcedSleep ||
      this.sleepMicroAction !== null ||
      this.sleepRetainedThroughEmotion

    if (this.state === this.profile.roles.nap) {
      if (!canRemainSleeping) {
        this.enterState(this.profile.roles.base)
      } else {
        if (this.sleepMicroAction) {
          this.sleepMicroActionElapsedMs += dt
          if (this.sleepMicroActionElapsedMs >= MAX_MICRO_REACTION_MS) {
            this.sleepMicroAction = null
          } else {
            const ctx = this.buildOverlayContext(dt, input.emotion, input.activity)
            return this.profile.buildSleepMicroActionOverlay(
              this.state,
              this.sleepMicroAction,
              this.sleepMicroActionElapsedMs,
              ctx
            )
          }
        }
        this.napZzzCooldownMs -= dt
        this.napExtraCooldownMs -= dt
        if (this.napZzzCooldownMs <= 0) {
          this.napZzzCooldownMs = 1550
          const zY = this.profile.style === 'slime' ? 26 : 16
          this.spawnParticle({
            kind: 'zzz',
            x: 42,
            y: zY,
            phase: this.rng() * Math.PI * 2
          })
        }
        if (this.napExtraCooldownMs <= 0) {
          this.napExtraCooldownMs = 3600
          this.profile.spawnNapExtraParticle(this.rng, (p) => this.spawnParticle(p))
        }
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    if (this.state === this.profile.roles.doze) {
      if (this.sleepMicroAction) {
        this.sleepMicroActionElapsedMs += dt
        if (this.sleepMicroActionElapsedMs >= MAX_MICRO_REACTION_MS) {
          this.sleepMicroAction = null
        } else {
          const ctx = this.buildOverlayContext(dt, input.emotion, input.activity)
          return this.profile.buildSleepMicroActionOverlay(
            this.state,
            this.sleepMicroAction,
            this.sleepMicroActionElapsedMs,
            ctx
          )
        }
      }

      if (this.microIdlePuddleActive) {
        // Seamless handoff: if inactivity crosses doze threshold mid-micro-puddle, promote without popping back to base!
        if (allowsAutoSleep && this.inactivityMs >= effectiveDozeMs) {
          this.microIdlePuddleActive = false
          if (this.inactivityMs >= effectiveNapMs) {
            this.enterState(this.profile.roles.nap)
            this.napZzzCooldownMs = 300
            this.napExtraCooldownMs = 1600
          }
          return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
        }
        if (
          (!allowsAutoMicroIdles &&
            !this.triggeredExplicitly &&
            !this.sleepRetainedThroughEmotion) ||
          this.stateElapsedMs >= SLIME_MICRO_PUDDLE_DURATION_MS
        ) {
          this.microIdlePuddleActive = false
          this.enterState(this.profile.roles.base)
          this.nextMicroIdleInMs = this.randomRange(14_000, 32_000)
        } else {
          return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
        }
      } else if (!canRemainSleeping) {
        this.enterState(this.profile.roles.base)
      } else if (this.inactivityMs >= effectiveNapMs) {
        this.enterState(this.profile.roles.nap)
        this.napZzzCooldownMs = 300
        this.napExtraCooldownMs = 1600
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      } else {
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    // Automatic inactivity -> doze transition (respecting species circadian multiplier)
    if (allowsAutoSleep && this.inactivityMs >= effectiveDozeMs) {
      this.microIdlePuddleActive = false
      this.enterState(this.profile.roles.doze)
      return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
    }

    // Dog daytime proactive attention-beg (>= 45s without click, 30s cooldown)
    // Suppressed during sustained deep focus unless a 60-min sedentary stretch reminder is due.
    const safeHour = ((Math.floor(localHour) % 24) + 24) % 24
    const dogFocusSuppressed =
      this.desktopWorkRhythm?.enabled === true &&
      this.desktopWorkRhythm.state === 'focused' &&
      !this.desktopWorkRhythm.sedentaryReminderDue
    if (
      this.profile.style === 'dog' &&
      allowsAutoMicroIdles &&
      !dogFocusSuppressed &&
      safeHour >= 6 &&
      safeHour <= 22 &&
      this.inactivityMs >= DOG_ATTENTION_BEG_AFTER_MS &&
      this.attentionBegCooldownMs <= 0
    ) {
      this.attentionBegCooldownMs = DOG_ATTENTION_BEG_COOLDOWN_MS
      this.enterState('dog_attention_beg')
      return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
    }

    // Autonomous Boltzmann micro-idle selection (plus emotion-specific species idles)
    if (allowsAutoMicroIdles) {
      this.nextMicroIdleInMs -= dt
      if (this.nextMicroIdleInMs <= 0) {
        const picked = this.pickNextMicroIdle(localHour, input.emotion)
        if (picked === 'dog_attention_beg') {
          this.attentionBegCooldownMs = DOG_ATTENTION_BEG_COOLDOWN_MS
        }
        this.microIdlePuddleActive = picked === 'slime_doze_puddle'
        this.enterState(picked)
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    } else if (this.profile.style === 'dog' && input.emotion === 'happy') {
      this.nextMicroIdleInMs -= dt
      if (this.nextMicroIdleInMs <= 0) {
        this.enterState('dog_spin_zoomies')
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    } else if (this.profile.style === 'slime' && input.emotion === 'happy') {
      this.nextMicroIdleInMs -= dt
      if (this.nextMicroIdleInMs <= 0) {
        this.enterState('slime_bubble_split_preview')
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    } else if (this.profile.style === 'cat' && input.emotion === 'angry') {
      this.nextMicroIdleInMs -= dt
      if (this.nextMicroIdleInMs <= 0) {
        this.enterState('cat_ignore_turnaway')
        return this.buildOverlayForState(this.state, dt, input.emotion, input.activity)
      }
    }

    return this.buildOverlayForState(this.profile.roles.base, dt, input.emotion, input.activity)
  }

  private enterBaseOrSuspendedReaction(): void {
    if (this.suspendedMicroAction) {
      const pending = this.suspendedMicroAction
      this.suspendedMicroAction = null
      this.activeMicroAction = pending
      this.enterState('micro_reaction', { explicit: true })
      return
    }
    this.enterState(this.profile.roles.base)
  }

  private isTimedAutonomousMicroIdle(state: SpeciesIdleStateId): boolean {
    if (
      isBaseIdleState(state) ||
      isSleepState(state) ||
      isPhysicalIdleState(state) ||
      isDirectInteractionState(state) ||
      state === 'startled_wake' ||
      state === 'micro_reaction'
    ) {
      return false
    }
    return this.profile.stateDurationsMs[state] !== undefined
  }

  private enterState(next: SpeciesIdleStateId, options?: { explicit?: boolean }): void {
    this.state = next
    this.stateElapsedMs = 0
    this.triggeredExplicitly = Boolean(options?.explicit)
    this.spawnedOnceKeys.clear()
    if (next === this.profile.roles.look) {
      this.lookAroundFirstDir = this.rng() < 0.5 ? -1 : 1
    }
    if (this.profile.style === 'cat' && next === 'poke_hiss') {
      this.activeMicroAction = null
      this.suspendedMicroAction = null
      this.sleepMicroAction = null
    } else if (this.profile.style === 'cat' && next === 'cat_ignore_turnaway') {
      this.activeMicroAction = null
      this.suspendedMicroAction = null
      this.sleepMicroAction = null
      this.catSulkingLockUntilMs = Math.max(
        this.catSulkingLockUntilMs,
        this.now() + CAT_SULKING_LOCK_WINDOW_MS
      )
      this.emitCompanionSignal({ kind: 'cat_sulking_entered' })
    } else if (this.profile.style === 'slime' && next === 'slime_belly_star_pop') {
      this.maybeEmitSlimeStressBounce()
    }
  }

  private maybeEmitSlimeStressBounce(): void {
    if (this.profile.style !== 'slime') return
    if (this.recentBounceEnergy < SLIME_STRESS_BOUNCE_THRESHOLD) return
    const nowMs = this.now()
    if (nowMs - this.lastSlimeStressBounceSignalMs < SLIME_STRESS_BOUNCE_SIGNAL_COOLDOWN_MS) return
    this.lastSlimeStressBounceSignalMs = nowMs
    this.emitCompanionSignal({
      kind: 'slime_stress_bounce',
      bounceEnergy: this.recentBounceEnergy
    })
  }

  private emitCompanionSignal(signal: CompanionBehaviorSignal): void {
    this.onCompanionSignal?.(signal)
  }

  private stepGazeFilter(dtMs: number): void {
    const tau = this.profile.motion.gazeFilterTauMs
    if (tau <= 0) {
      this.filteredLookX = this.hasCursorLook ? this.targetLookX : 0
      this.filteredLookY = this.hasCursorLook ? this.targetLookY : 0
      return
    }
    const goalX = this.hasCursorLook ? this.targetLookX : 0
    const goalY = this.hasCursorLook ? this.targetLookY : 0
    const alpha = 1 - Math.exp(-dtMs / tau)
    this.filteredLookX += (goalX - this.filteredLookX) * alpha
    this.filteredLookY += (goalY - this.filteredLookY) * alpha
  }

  private getQuantizedLook(): { x: number; y: number } {
    if (this.profile.motion.gazeFilterTauMs <= 0) {
      return {
        x: this.hasCursorLook ? this.targetLookX : 0,
        y: this.hasCursorLook ? this.targetLookY : 0
      }
    }
    const q = (v: number): number => (Math.abs(v) >= 0.45 ? (v > 0 ? 1 : -1) : 0)
    return { x: q(this.filteredLookX), y: q(this.filteredLookY) }
  }

  private stepDragSway(dtMs: number): void {
    const { dragDangleSwayBlendMs, dragDangleMaxSwayPx } = this.profile.motion
    const targetSway = Math.max(
      -dragDangleMaxSwayPx,
      Math.min(dragDangleMaxSwayPx, -this.dragVelocityX * 0.14)
    )
    const blend = Math.min(1, dtMs / Math.max(1, dragDangleSwayBlendMs))
    this.dragSwayX += (targetSway - this.dragSwayX) * blend
    this.dragVelocityX *= Math.max(0, 1 - dtMs / 160)
  }

  private stepActivePhysicsOverlay(
    dtMs: number,
    emotion: PetEmotion,
    activity: PetActivity
  ): SpeciesBehaviorOverlay {
    if (this.state === 'physics_bounce') {
      const dur = this.profile.stateDurationsMs.physics_bounce ?? 190
      if (this.stateElapsedMs >= dur) {
        this.enterState('physics_fall')
      } else {
        return this.buildOverlayForState('physics_bounce', dtMs, emotion, activity)
      }
    }

    if (this.state === 'physics_land') {
      const dur =
        this.profile.stateDurationsMs.physics_land ?? this.profile.motion.landSettleDurationMs
      if (this.stateElapsedMs >= dur) {
        const shouldSettle =
          activity === 'idle' &&
          this.hadSignificantPhysicsImpact &&
          this.profile.roles.postImpactSettle !== null
        this.hadSignificantPhysicsImpact = false
        if (shouldSettle && this.profile.roles.postImpactSettle) {
          this.enterState(this.profile.roles.postImpactSettle)
          return this.buildOverlayForState(this.state, dtMs, emotion, activity)
        }
        this.clearAllPhysicsImpactMemory()
        this.enterState(this.profile.roles.base)
        return createNeutralSpeciesOverlay(this.profile.roles.base)
      }
      return this.buildOverlayForState('physics_land', dtMs, emotion, activity)
    }

    if (this.stateElapsedMs >= MAX_PHYSICS_FALL_MS) {
      this.resetPhysicsFlightMemory()
      this.enterState(this.profile.roles.base)
      return createNeutralSpeciesOverlay(this.profile.roles.base)
    }
    return this.buildOverlayForState('physics_fall', dtMs, emotion, activity)
  }

  private stepGravityPreviewOverlay(
    dtMs: number,
    emotion: PetEmotion,
    activity: PetActivity
  ): SpeciesBehaviorOverlay {
    const dt = Math.min(0.035, Math.max(0.001, dtMs / 1000))
    const gravity = this.profile.motion.gravityPreviewAccel
    const restitution = this.profile.motion.floorRestitution
    const style = this.profile.style
    const neutral = createNeutralSpeciesOverlay('gravity_preview')

    if (this.previewBounceFlashMs > 0) {
      this.previewBounceFlashMs = Math.max(0, this.previewBounceFlashMs - dtMs)
    }

    if (this.previewDropSettledMs >= 0) {
      this.previewDropSettledMs += dtMs
      const settleDur = this.profile.motion.landSettleDurationMs
      if (this.previewDropSettledMs >= settleDur) {
        if (this.profile.roles.postImpactSettle) {
          this.recentBounceEnergy = 1
          this.physicsSettleImpulseSpeed = 680
          this.physicsSettleWallImpulseSpeed = 0
          this.physicsSettleWallSide = 0
          this.enterState(this.profile.roles.postImpactSettle)
          return this.buildOverlayForState(this.state, dtMs, emotion, activity)
        }
        this.enterState(this.profile.roles.base)
        return createNeutralSpeciesOverlay(this.profile.roles.base)
      }
      const p = Math.min(1, this.previewDropSettledMs / settleDur)
      const wave =
        Math.sin(p * Math.PI * this.profile.motion.landOscillationHalfCycles) * Math.exp(-p * 3.6)
      const amp = style === 'slime' ? 0.17 : 0.1
      return {
        ...neutral,
        bodyFrameOverride: p < 0.35 ? (style === 'slime' ? 'action_0' : 'action_1') : 'normal_0',
        eyeStyleOverride: p < 0.3 ? 'blink' : 'happy',
        mouthStyleOverride:
          style === 'dog' ? 'dog-smile' : style === 'slime' ? 'slime-grin' : 'cat-w',
        showCheeksOverride: true,
        scaleX: 1 + wave * amp,
        scaleY: 1 - wave * amp,
        suppressAmbientVfx: true
      }
    }

    this.previewDropVy += gravity * dt
    this.previewDropY += this.previewDropVy * dt

    if (this.previewDropY >= 0) {
      const impact = Math.abs(this.previewDropVy)
      this.previewDropY = 0
      if (impact > 24) {
        this.previewDropVy = -impact * restitution
        this.previewBounceFlashMs = 150
        this.profile.spawnImpactParticles('floor', 0, (p) => this.spawnParticle(p))
      } else {
        this.previewDropVy = 0
        this.previewDropSettledMs = 0
        this.profile.spawnImpactParticles('floor', 0, (p) => this.spawnParticle(p))
      }
    }

    if (this.previewBounceFlashMs > 0) {
      const pulse = Math.sin((1 - this.previewBounceFlashMs / 150) * Math.PI)
      const amp = style === 'slime' ? 0.22 : 0.15
      return {
        ...neutral,
        bodyFrameOverride: style === 'slime' ? 'action_0' : 'action_1',
        eyeStyleOverride: 'happy',
        mouthStyleOverride:
          style === 'dog' ? 'dog-muzzle-o' : style === 'slime' ? 'slime-wavy' : 'small-o',
        extraOffsetY: Math.round(this.previewDropY),
        scaleX: 1 + pulse * amp,
        scaleY: 1 - pulse * amp,
        suppressAmbientVfx: true
      }
    }

    const stretch = Math.min(0.14, 0.04 + (Math.abs(this.previewDropVy) / 110) * 0.09)
    return {
      ...neutral,
      bodyFrameOverride: style === 'slime' || style === 'cat' ? 'action_1' : 'happy_0',
      eyeStyleOverride: 'error-wide',
      mouthStyleOverride:
        style === 'dog' ? 'dog-muzzle-o' : style === 'slime' ? 'slime-o-jelly' : 'small-o',
      pupilOffsetY: this.previewDropVy < -10 ? -1 : 1,
      extraOffsetY: Math.round(this.previewDropY),
      scaleX: 1 - stretch * 0.7,
      scaleY: 1 + stretch,
      suppressAmbientVfx: true,
      ...(style === 'cat'
        ? { anatomyStateOverride: 'ears-airplane:whiskers-bristle:pupil-dilated:air-righting' }
        : {})
    }
  }

  private stepBlinkClock(dtMs: number, emotion: PetEmotion): void {
    if (emotion === 'happy') {
      this.blinkRemainingMs = 0
      return
    }
    if (this.blinkRemainingMs > 0) {
      this.blinkRemainingMs = Math.max(0, this.blinkRemainingMs - dtMs)
      return
    }
    if (this.doubleBlinkQueued) {
      this.doubleBlinkGapMs -= dtMs
      if (this.doubleBlinkGapMs <= 0) {
        this.doubleBlinkQueued = false
        this.blinkRemainingMs = Math.max(70, Math.round(this.profile.motion.blinkDurationMs * 0.9))
      }
      return
    }
    this.nextBlinkInMs -= dtMs
    if (this.nextBlinkInMs <= 0) {
      this.blinkRemainingMs = this.profile.motion.blinkDurationMs
      if (this.rng() < this.profile.motion.doubleBlinkProbability) {
        this.doubleBlinkQueued = true
        this.doubleBlinkGapMs = 155
      }
      const [minMs, maxMs] = this.profile.motion.blinkIntervalRangeMs
      this.nextBlinkInMs = this.randomRange(minMs, maxMs)
    }
  }

  private resetPhysicsFlightMemory(): void {
    this.physicsPeakImpactSpeed = 0
    this.physicsWallImpulseSpeed = 0
    this.physicsWallSide = 0
    this.physicsLandImpulseSpeed = 0
    this.physicsOnFloorSlide = false
    this.hadSignificantPhysicsImpact = false
  }

  private clearAllPhysicsImpactMemory(): void {
    this.physicsImpactKind = 'floor'
    this.resetPhysicsFlightMemory()
    this.physicsSettleImpulseSpeed = 0
    this.physicsSettleWallImpulseSpeed = 0
    this.physicsSettleWallSide = 0
  }

  private resolvePostImpactSettleDurationMs(): number {
    const settleState = this.profile.roles.postImpactSettle
    const baseDur = (settleState ? this.profile.stateDurationsMs[settleState] : undefined) ?? 480
    if (this.physicsSettleWallImpulseSpeed <= 0) {
      return baseDur
    }
    const wallBonus = Math.round(clamp01(this.physicsSettleWallImpulseSpeed / 1000) * 140)
    return baseDur + wallBonus
  }

  private buildOverlayContext(
    dtMs: number,
    emotion: PetEmotion,
    activity: PetActivity
  ): OverlayBuildContext {
    const quantizedLook = this.getQuantizedLook()
    const isSettle =
      this.profile.roles.postImpactSettle !== null &&
      this.state === this.profile.roles.postImpactSettle
    const effectiveImpulseSpeed =
      this.state === 'physics_bounce'
        ? this.physicsImpactSpeed
        : this.state === 'physics_land'
          ? this.physicsLandImpulseSpeed
          : isSettle
            ? this.physicsSettleImpulseSpeed
            : this.physicsPeakImpactSpeed
    const effectiveWallImpulse = isSettle
      ? this.physicsSettleWallImpulseSpeed
      : this.physicsWallImpulseSpeed
    const effectiveWallSide = isSettle ? this.physicsSettleWallSide : this.physicsWallSide

    return {
      dtMs,
      emotion,
      activity,
      breathElapsedMs: this.breathElapsedMs,
      isBlinking: this.blinkRemainingMs > 0,
      hasCursorLook: this.hasCursorLook || quantizedLook.x !== 0 || quantizedLook.y !== 0,
      cursorLookX: quantizedLook.x,
      cursorLookY: quantizedLook.y,
      lookAroundFirstDir: this.lookAroundFirstDir,
      dragSwayX: this.dragSwayX,
      dragVelocityX: this.dragVelocityX,
      physicsVx: this.physicsVx,
      physicsVy: this.physicsVy,
      physicsImpactSpeed: this.physicsImpactSpeed,
      physicsImpactKind: this.physicsImpactKind,
      physicsOnFloorSlide: this.physicsOnFloorSlide,
      physicsImpulseNormalized: clamp01(effectiveImpulseSpeed / 950),
      physicsWallImpulseSpeed: effectiveWallImpulse,
      physicsWallSide: effectiveWallSide,
      physicsSettleDurationMs: this.resolvePostImpactSettleDurationMs(),
      headpatSustainedMs: this.headpatSustainedMs,
      lastHeadpatZone: this.lastHeadpatZone,
      lastPokeZone: this.lastPokeZone,
      affinity: this.getAffinitySnapshot(),
      workRhythm: this.desktopWorkRhythm,
      perchSurface: this.desktopPerchSurface,
      spawnOnce: (key, particle) => {
        if (this.spawnedOnceKeys.has(key)) return
        this.spawnedOnceKeys.add(key)
        this.spawnParticle(particle)
      },
      spawnParticle: (particle) => this.spawnParticle(particle)
    }
  }

  private buildOverlayForState(
    state: SpeciesIdleStateId,
    dtMs: number,
    emotion: PetEmotion,
    activity: PetActivity
  ): SpeciesBehaviorOverlay {
    const ctx = this.buildOverlayContext(dtMs, emotion, activity)
    return this.profile.buildStateOverlay(state, this.stateElapsedMs, ctx)
  }

  private getCachedLocalHour(): number {
    const current = this.now()
    if (this.cachedLocalHour < 0 || current - this.cachedLocalHourAtMs >= 60_000) {
      this.cachedLocalHour = new Date(current).getHours()
      this.cachedLocalHourAtMs = current
    }
    return this.cachedLocalHour
  }

  private randomRange(min: number, max: number): number {
    return min + this.rng() * (max - min)
  }
}
