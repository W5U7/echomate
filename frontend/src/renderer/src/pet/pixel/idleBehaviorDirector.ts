import type { PixelPetBodyFrameKey } from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PetInteractionEvent } from '@renderer/pet/rendererContract'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

import type { PixelBrowStyle, PixelEyeStyle, PixelMouthStyle } from './pixelPetAnimation'
import {
  pushPixelParticle,
  stepPixelParticles,
  type PixelParticle,
  type SpawnPixelParticleInput
} from './pixelPetParticles'

export type IdleBehaviorState =
  | 'base'
  | 'look_around'
  | 'yawn'
  | 'mini_stretch'
  | 'species_a'
  | 'species_b'
  | 'dozing'
  | 'napping'
  | 'startled_wake'
  | 'headpat'
  | 'poke'
  | 'poke_angry'
  | 'drag_dangle'
  | 'drop_bounce'

export interface IdleBehaviorOverlay {
  state: IdleBehaviorState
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
  suppressAmbientVfx: boolean
}

export interface IdleDirectorTickInput {
  dtMs: number
  style: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  /** Optional local hour (0..23) used for circadian weighting */
  hour?: number
}

export interface IdleBehaviorDirectorOptions {
  rng?: () => number
  /** Inactivity threshold before entering dozing (default 75s) */
  dozeAfterMs?: number
  /** Inactivity threshold before entering deep napping with Zzz (default 90s) */
  napAfterMs?: number
}

const DEFAULT_DOZE_AFTER_MS = 75_000
const DEFAULT_NAP_AFTER_MS = 90_000
const CURSOR_DEADZONE_X = 0.22
const CURSOR_DEADZONE_Y = 0.28
const HEADPAT_HEART_INTERVAL_MS = 320

const NEUTRAL_OVERLAY: Readonly<IdleBehaviorOverlay> = Object.freeze({
  state: 'base',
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
})

const TIMED_STATE_DURATIONS_MS: Readonly<
  Record<
    | 'look_around'
    | 'yawn'
    | 'mini_stretch'
    | 'species_a'
    | 'species_b'
    | 'startled_wake'
    | 'headpat'
    | 'poke'
    | 'poke_angry'
    | 'drop_bounce',
    number
  >
> = {
  look_around: 2400,
  yawn: 2200,
  mini_stretch: 1700,
  species_a: 2400,
  species_b: 2500,
  startled_wake: 480,
  headpat: 1350,
  poke: 560,
  poke_angry: 1450,
  drop_bounce: 260
}

export class IdleBehaviorDirector {
  private readonly rng: () => number
  private readonly dozeAfterMs: number
  private readonly napAfterMs: number

  private state: IdleBehaviorState = 'base'
  private stateElapsedMs = 0
  private breathElapsedMs = 0
  private inactivityMs = 0
  private nextMicroIdleInMs = 0
  private nextBlinkInMs = 0
  private blinkRemainingMs = 0
  private doubleBlinkQueued = false
  private doubleBlinkGapMs = 0
  private lookAroundFirstDir: -1 | 1 = -1
  private yawnTearSpawned = false
  private speciesFxSpawned = false
  private nextSpeciesToggle: 'species_a' | 'species_b' = 'species_a'
  private napZzzCooldownMs = 0
  private napExtraCooldownMs = 0
  private headpatHeartCooldownMs = 0

  // Cursor Look-At & Drag physics state
  private cursorLookX = 0
  private cursorLookY = 0
  private hasCursorLook = false
  private dragVelocityX = 0
  private dragSwayX = 0

  private readonly particles: PixelParticle[] = []

  constructor(options: IdleBehaviorDirectorOptions = {}) {
    this.rng = options.rng ?? Math.random
    this.dozeAfterMs = options.dozeAfterMs ?? DEFAULT_DOZE_AFTER_MS
    this.napAfterMs = options.napAfterMs ?? DEFAULT_NAP_AFTER_MS
    this.nextMicroIdleInMs = this.randomRange(10_000, 22_000)
    this.nextBlinkInMs = this.randomRange(2200, 5200)
  }

  getState(): IdleBehaviorState {
    return this.state
  }

  getParticles(): readonly PixelParticle[] {
    return this.particles
  }

  /** Notify director of any direct user interaction (chat activity change, etc.) */
  notifyInteraction(): void {
    this.inactivityMs = 0
    if (this.state === 'napping' || this.state === 'dozing') {
      this.enterState('startled_wake')
      this.spawnParticle({ kind: 'sparkle', x: 46, y: 12 })
    }
  }

  /** Handle rich desktop pointer & workbench preview interactions */
  handleInteraction(event: PetInteractionEvent, style: PixelPetStyle): void {
    if (event.type === 'pointer-look') {
      this.hasCursorLook = true
      this.cursorLookX = Math.abs(event.dx) < CURSOR_DEADZONE_X ? 0 : event.dx > 0 ? 1 : -1
      this.cursorLookY = Math.abs(event.dy) < CURSOR_DEADZONE_Y ? 0 : event.dy > 0 ? 1 : -1
      return
    }

    if (event.type === 'pointer-clear') {
      this.hasCursorLook = false
      this.cursorLookX = 0
      this.cursorLookY = 0
      return
    }

    if (event.type === 'drag-start') {
      this.inactivityMs = 0
      this.dragVelocityX = 0
      this.dragSwayX = 0
      this.enterState('drag_dangle')
      return
    }

    if (event.type === 'drag-move') {
      this.inactivityMs = 0
      this.dragVelocityX = Math.max(-40, Math.min(40, event.velocityX))
      if (this.state !== 'drag_dangle') {
        this.enterState('drag_dangle')
      }
      return
    }

    if (event.type === 'drag-end') {
      this.inactivityMs = 0
      this.dragVelocityX = 0
      this.dragSwayX = 0
      this.enterState('drop_bounce')
      this.spawnParticle({ kind: 'sparkle', x: 16, y: 52 })
      return
    }

    if (event.type === 'headpat') {
      this.inactivityMs = 0
      if (this.state === 'drag_dangle') return
      const alreadyPatting = this.state === 'headpat'
      this.enterState('headpat')
      if (!alreadyPatting || this.headpatHeartCooldownMs <= 0) {
        this.spawnHeadpatHeart(style)
        this.headpatHeartCooldownMs = HEADPAT_HEART_INTERVAL_MS
      }
      return
    }

    if (event.type === 'poke') {
      this.inactivityMs = 0
      if (this.state === 'drag_dangle') return
      if (event.comboCount >= 3) {
        this.enterState('poke_angry')
        this.spawnParticle({
          kind: style === 'slime' ? 'bubble' : 'sparkle',
          x: 46,
          y: style === 'slime' ? 22 : 12
        })
      } else {
        this.enterState('poke')
        this.spawnParticle({
          kind: style === 'slime' ? 'bubble' : 'sparkle',
          x: 44,
          y: style === 'slime' ? 24 : 14
        })
      }
      return
    }

    if (event.type === 'preview-action') {
      if (event.action === 'headpat') {
        this.handleInteraction({ type: 'headpat' }, style)
      } else if (event.action === 'poke') {
        this.handleInteraction({ type: 'poke', comboCount: 1 }, style)
      } else if (event.action === 'poke_angry') {
        this.handleInteraction({ type: 'poke', comboCount: 4 }, style)
      } else if (event.action === 'napping') {
        this.triggerBehavior('napping')
      } else if (event.action === 'yawn') {
        this.triggerBehavior('yawn')
      } else if (event.action === 'mini_stretch') {
        this.triggerBehavior('mini_stretch')
      } else if (event.action === 'species_special') {
        const chosen = this.nextSpeciesToggle
        this.nextSpeciesToggle = chosen === 'species_a' ? 'species_b' : 'species_a'
        this.triggerBehavior(chosen)
      }
    }
  }

  /** Programmatically trigger a specific idle behavior (for preview tools or tests) */
  triggerBehavior(nextState: IdleBehaviorState): void {
    this.inactivityMs =
      nextState === 'napping' ? this.napAfterMs : nextState === 'dozing' ? this.dozeAfterMs : 0
    this.enterState(nextState)
    if (nextState === 'napping') {
      this.napZzzCooldownMs = 200
    }
  }

  spawnParticle(input: SpawnPixelParticleInput): void {
    pushPixelParticle(this.particles, input)
  }

  reset(): void {
    this.state = 'base'
    this.stateElapsedMs = 0
    this.breathElapsedMs = 0
    this.inactivityMs = 0
    this.nextMicroIdleInMs = this.randomRange(10_000, 22_000)
    this.nextBlinkInMs = this.randomRange(2200, 5200)
    this.blinkRemainingMs = 0
    this.doubleBlinkQueued = false
    this.doubleBlinkGapMs = 0
    this.yawnTearSpawned = false
    this.speciesFxSpawned = false
    this.nextSpeciesToggle = 'species_a'
    this.napZzzCooldownMs = 0
    this.napExtraCooldownMs = 0
    this.headpatHeartCooldownMs = 0
    this.cursorLookX = 0
    this.cursorLookY = 0
    this.hasCursorLook = false
    this.dragVelocityX = 0
    this.dragSwayX = 0
    this.particles.length = 0
  }

  tick(input: IdleDirectorTickInput): IdleBehaviorOverlay {
    const dt = Math.max(0, input.dtMs)
    stepPixelParticles(this.particles, dt)

    if (this.headpatHeartCooldownMs > 0) {
      this.headpatHeartCooldownMs = Math.max(0, this.headpatHeartCooldownMs - dt)
    }

    // Strict precedence: error / talking / thinking interrupt idle behaviors immediately
    // (except active drag_dangle so dragging while a message finishes still feels physical).
    if (input.activity !== 'idle') {
      const wasSleeping = this.state === 'napping' || this.state === 'dozing'
      this.inactivityMs = 0
      if (wasSleeping) {
        this.spawnParticle({ kind: 'sparkle', x: 46, y: 10 })
      }
      if (this.state !== 'base' && this.state !== 'drag_dangle') {
        this.enterState('base')
      }
      if (this.state === 'drag_dangle') {
        this.stateElapsedMs += dt
        return this.buildDragDangleOverlay(dt)
      }
      return NEUTRAL_OVERLAY
    }

    this.breathElapsedMs += dt
    this.stateElapsedMs += dt
    this.inactivityMs += dt

    // Interactive high-priority states run regardless of base emotion
    if (this.state === 'drag_dangle') {
      return this.buildDragDangleOverlay(dt)
    }

    if (this.state === 'drop_bounce') {
      if (this.stateElapsedMs >= TIMED_STATE_DURATIONS_MS.drop_bounce) {
        this.enterState('base')
      } else {
        return this.buildDropBounceOverlay()
      }
    }

    if (this.state === 'headpat') {
      if (this.stateElapsedMs >= TIMED_STATE_DURATIONS_MS.headpat) {
        this.enterState('base')
      } else {
        return this.buildHeadpatOverlay(input.style)
      }
    }

    if (this.state === 'poke') {
      if (this.stateElapsedMs >= TIMED_STATE_DURATIONS_MS.poke) {
        this.enterState('base')
      } else {
        return this.buildPokeOverlay(input.style)
      }
    }

    if (this.state === 'poke_angry') {
      if (this.stateElapsedMs >= TIMED_STATE_DURATIONS_MS.poke_angry) {
        this.enterState('base')
      } else {
        return this.buildPokeAngryOverlay(input.style)
      }
    }

    const allowsMicroIdles = input.emotion === 'calm' || input.emotion === 'disappointed'
    const allowsSleep = input.emotion === 'calm' || input.emotion === 'disappointed'

    this.stepBlinkClock(dt, input.emotion)

    if (this.state === 'startled_wake') {
      if (this.stateElapsedMs >= TIMED_STATE_DURATIONS_MS.startled_wake) {
        this.enterState('base')
      } else {
        return this.buildStartledWakeOverlay()
      }
    }

    if (
      this.state === 'look_around' ||
      this.state === 'yawn' ||
      this.state === 'mini_stretch' ||
      this.state === 'species_a' ||
      this.state === 'species_b'
    ) {
      const duration = TIMED_STATE_DURATIONS_MS[this.state]
      if (!allowsMicroIdles || this.stateElapsedMs >= duration) {
        this.enterState('base')
        this.nextMicroIdleInMs = this.randomRange(14_000, 34_000)
      } else {
        return this.buildActiveMicroIdleOverlay(input.style)
      }
    }

    const localHour = input.hour ?? new Date().getHours()
    const isLateNight = localHour >= 23 || localHour < 6
    const effectiveDozeMs = isLateNight ? this.dozeAfterMs * 0.65 : this.dozeAfterMs
    const effectiveNapMs = isLateNight ? this.napAfterMs * 0.65 : this.napAfterMs

    if (this.state === 'napping') {
      if (!allowsSleep) {
        this.enterState('base')
      } else {
        this.napZzzCooldownMs -= dt
        this.napExtraCooldownMs -= dt
        if (this.napZzzCooldownMs <= 0) {
          this.napZzzCooldownMs = 1550
          const zY = input.style === 'slime' ? 26 : 16
          this.spawnParticle({
            kind: 'zzz',
            x: 42,
            y: zY,
            phase: this.rng() * Math.PI * 2
          })
        }
        if (this.napExtraCooldownMs <= 0) {
          this.napExtraCooldownMs = 3600
          if (input.style === 'dog') {
            this.spawnParticle({ kind: 'bone', x: 10, y: 16 })
          } else if (input.style === 'slime') {
            this.spawnParticle({ kind: 'bubble', x: 14, y: 30 })
          }
        }
        return this.buildNappingOverlay(input.style)
      }
    }

    if (this.state === 'dozing') {
      if (!allowsSleep) {
        this.enterState('base')
      } else if (this.inactivityMs >= effectiveNapMs) {
        this.enterState('napping')
        this.napZzzCooldownMs = 300
        this.napExtraCooldownMs = 1600
        return this.buildNappingOverlay(input.style)
      } else {
        return this.buildDozingOverlay(input.style)
      }
    }

    if (allowsSleep && this.inactivityMs >= effectiveDozeMs) {
      this.enterState('dozing')
      return this.buildDozingOverlay(input.style)
    }

    if (allowsMicroIdles) {
      this.nextMicroIdleInMs -= dt
      if (this.nextMicroIdleInMs <= 0) {
        const picked = this.pickWeightedMicroIdle(localHour)
        this.enterState(picked)
        return this.buildActiveMicroIdleOverlay(input.style)
      }
    }

    return this.buildBaseIdleOverlay(input.style, input.emotion)
  }

  private enterState(next: IdleBehaviorState): void {
    this.state = next
    this.stateElapsedMs = 0
    this.yawnTearSpawned = false
    this.speciesFxSpawned = false
    if (next === 'look_around') {
      this.lookAroundFirstDir = this.rng() < 0.5 ? -1 : 1
    }
  }

  private spawnHeadpatHeart(style: PixelPetStyle): void {
    const baseY = style === 'slime' ? 18 : 8
    const jitterX = Math.round((this.rng() - 0.5) * 20)
    this.spawnParticle({
      kind: 'heart',
      x: 29 + jitterX,
      y: baseY,
      phase: this.rng() * Math.PI * 2
    })
  }

  private pickWeightedMicroIdle(
    hour?: number
  ): 'look_around' | 'yawn' | 'mini_stretch' | 'species_a' | 'species_b' {
    const localHour = hour ?? new Date().getHours()
    const isLateNight = localHour >= 23 || localHour < 6
    const isMorning = localHour >= 6 && localHour < 10

    const weights: Array<{
      state: 'look_around' | 'yawn' | 'mini_stretch' | 'species_a' | 'species_b'
      weight: number
    }> = [
      { state: 'look_around', weight: isLateNight ? 14 : 24 },
      { state: 'yawn', weight: isLateNight ? 48 : isMorning ? 18 : 16 },
      { state: 'mini_stretch', weight: isMorning ? 30 : 14 },
      { state: 'species_a', weight: isLateNight ? 14 : 24 },
      { state: 'species_b', weight: isLateNight ? 10 : isMorning ? 26 : 22 }
    ]

    const total = weights.reduce((sum, item) => sum + item.weight, 0)
    let cursor = this.rng() * total
    for (const item of weights) {
      cursor -= item.weight
      if (cursor <= 0) return item.state
    }
    return 'species_a'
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
        this.blinkRemainingMs = 110
      }
      return
    }

    this.nextBlinkInMs -= dtMs
    if (this.nextBlinkInMs <= 0) {
      this.blinkRemainingMs = 120
      if (this.rng() < 0.24) {
        this.doubleBlinkQueued = true
        this.doubleBlinkGapMs = 160
      }
      this.nextBlinkInMs = this.randomRange(2500, 6200)
    }
  }

  private buildBaseIdleOverlay(style: PixelPetStyle, emotion: PetEmotion): IdleBehaviorOverlay {
    const cycleMs = style === 'slime' ? 1650 : 1950
    const t = this.breathElapsedMs % cycleMs
    const inhaleEnd = cycleMs * 0.36
    const holdEnd = cycleMs * 0.51

    let breathPhase = 0
    if (t < inhaleEnd) {
      breathPhase = easeInOut(t / inhaleEnd)
    } else if (t < holdEnd) {
      breathPhase = 1
    } else {
      breathPhase = 1 - easeInOut((t - holdEnd) / (cycleMs - holdEnd))
    }

    const scaleAmp = style === 'slime' ? 0.045 : 0.024
    const scaleY = emotion === 'calm' ? 1 + breathPhase * scaleAmp : 1
    const scaleX = emotion === 'calm' ? 1 - breathPhase * (scaleAmp * 0.65) : 1

    const isBlinking = this.blinkRemainingMs > 0
    const bodyFrameOverride: PixelPetBodyFrameKey | null =
      emotion === 'calm' ? (breathPhase > 0.58 ? 'normal_1' : 'normal_0') : null

    return {
      ...NEUTRAL_OVERLAY,
      state: 'base',
      bodyFrameOverride,
      eyeStyleOverride: isBlinking ? 'blink' : null,
      pupilOffsetX: this.hasCursorLook && !isBlinking ? this.cursorLookX : 0,
      pupilOffsetY: this.hasCursorLook && !isBlinking ? this.cursorLookY : 0,
      scaleX,
      scaleY
    }
  }

  private buildHeadpatOverlay(style: PixelPetStyle): IdleBehaviorOverlay {
    const wobble = Math.sin(this.stateElapsedMs / 150)
    return {
      ...NEUTRAL_OVERLAY,
      state: 'headpat',
      bodyFrameOverride: style === 'slime' ? 'happy_1' : 'normal_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: style === 'dog' ? 'tongue' : style === 'slime' ? 'smile-d' : 'cat-w',
      showCheeksOverride: true,
      extraOffsetY: 1,
      scaleX: 1.07 + wobble * 0.02,
      scaleY: 0.93 - wobble * 0.02,
      suppressAmbientVfx: true
    }
  }

  private buildPokeOverlay(style: PixelPetStyle): IdleBehaviorOverlay {
    const p = Math.min(1, this.stateElapsedMs / TIMED_STATE_DURATIONS_MS.poke)
    if (p < 0.35) {
      const sq = easeInOut(p / 0.35)
      return {
        ...NEUTRAL_OVERLAY,
        state: 'poke',
        bodyFrameOverride: style === 'slime' ? 'happy_1' : 'normal_0',
        eyeStyleOverride: 'error-wide',
        mouthStyleOverride: 'small-o',
        scaleX: 1 + sq * (style === 'slime' ? 0.16 : 0.1),
        scaleY: 1 - sq * (style === 'slime' ? 0.16 : 0.09),
        suppressAmbientVfx: true
      }
    }
    const rebound = Math.sin(((p - 0.35) / 0.65) * Math.PI)
    return {
      ...NEUTRAL_OVERLAY,
      state: 'poke',
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: p < 0.72 ? 'normal' : 'happy',
      mouthStyleOverride: style === 'slime' ? 'smile-d' : 'cat-w',
      extraOffsetY: -Math.round(rebound * 2),
      scaleX: 1 - rebound * 0.06,
      scaleY: 1 + rebound * 0.08,
      suppressAmbientVfx: true
    }
  }

  private buildPokeAngryOverlay(style: PixelPetStyle): IdleBehaviorOverlay {
    const p = Math.min(1, this.stateElapsedMs / TIMED_STATE_DURATIONS_MS.poke_angry)

    if (style === 'slime') {
      // Pancake squish -> dramatic boing launch -> elastic wobble settle!
      if (p < 0.36) {
        return {
          ...NEUTRAL_OVERLAY,
          state: 'poke_angry',
          bodyFrameOverride: 'sad',
          eyeStyleOverride: 'error-x',
          mouthStyleOverride: 'small-o',
          scaleX: 1.22,
          scaleY: 0.74,
          suppressAmbientVfx: true
        }
      }
      if (p < 0.75) {
        const hop = Math.sin(((p - 0.36) / 0.39) * Math.PI)
        return {
          ...NEUTRAL_OVERLAY,
          state: 'poke_angry',
          bodyFrameOverride: 'happy_0',
          eyeStyleOverride: 'error-wide',
          mouthStyleOverride: 'talk-open',
          extraOffsetY: -Math.round(hop * 4),
          scaleX: 1 - hop * 0.12,
          scaleY: 1 + hop * 0.16,
          suppressAmbientVfx: true
        }
      }
      const settle = Math.sin(((p - 0.75) / 0.25) * Math.PI)
      return {
        ...NEUTRAL_OVERLAY,
        state: 'poke_angry',
        bodyFrameOverride: 'happy_1',
        eyeStyleOverride: 'angry',
        browStyleOverride: 'angry',
        mouthStyleOverride: 'fang',
        scaleX: 1 + settle * 0.09,
        scaleY: 1 - settle * 0.08,
        suppressAmbientVfx: true
      }
    }

    if (style === 'dog') {
      // Sheepish flustered ear-fold wobble
      const shake = Math.floor(this.stateElapsedMs / 90) % 2 === 0 ? -1 : 1
      return {
        ...NEUTRAL_OVERLAY,
        state: 'poke_angry',
        bodyFrameOverride: p < 0.7 ? 'sad' : 'disappointed',
        eyeStyleOverride: p < 0.5 ? 'error-wide' : 'sad',
        browStyleOverride: 'sad',
        mouthStyleOverride: 'small-o',
        extraOffsetX: p < 0.6 ? shake : 0,
        scaleX: 1.05,
        scaleY: 0.95,
        suppressAmbientVfx: true
      }
    }

    // Cat: puffed hiss with angry brows + fang!
    const jitter = p < 0.55 ? (Math.floor(this.stateElapsedMs / 80) % 2 === 0 ? -1 : 1) : 0
    return {
      ...NEUTRAL_OVERLAY,
      state: 'poke_angry',
      bodyFrameOverride: 'angry',
      eyeStyleOverride: 'angry',
      browStyleOverride: 'angry',
      mouthStyleOverride: 'fang',
      extraOffsetX: jitter,
      scaleX: 1.05,
      scaleY: 1.04,
      suppressAmbientVfx: true
    }
  }

  private buildDragDangleOverlay(dtMs: number): IdleBehaviorOverlay {
    // Damped spring sway responding to horizontal drag velocity
    const targetSway = Math.max(-3, Math.min(3, -this.dragVelocityX * 0.14))
    const blend = Math.min(1, dtMs / 90)
    this.dragSwayX += (targetSway - this.dragSwayX) * blend
    this.dragVelocityX *= Math.max(0, 1 - dtMs / 160)
    const swing = Math.sin(this.stateElapsedMs / 140) * 0.8

    return {
      ...NEUTRAL_OVERLAY,
      state: 'drag_dangle',
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: 'error-wide',
      mouthStyleOverride: 'small-o',
      extraOffsetX: Math.round(this.dragSwayX + swing),
      extraOffsetY: -2,
      scaleX: 0.93,
      scaleY: 1.09,
      suppressAmbientVfx: true
    }
  }

  private buildDropBounceOverlay(): IdleBehaviorOverlay {
    const p = Math.min(1, this.stateElapsedMs / TIMED_STATE_DURATIONS_MS.drop_bounce)
    if (p < 0.45) {
      const impact = Math.sin((p / 0.45) * Math.PI)
      return {
        ...NEUTRAL_OVERLAY,
        state: 'drop_bounce',
        bodyFrameOverride: 'normal_1',
        eyeStyleOverride: 'blink',
        scaleX: 1 + impact * 0.16,
        scaleY: 1 - impact * 0.16,
        suppressAmbientVfx: true
      }
    }
    const rebound = Math.sin(((p - 0.45) / 0.55) * Math.PI)
    return {
      ...NEUTRAL_OVERLAY,
      state: 'drop_bounce',
      bodyFrameOverride: 'normal_0',
      scaleX: 1 - rebound * 0.06,
      scaleY: 1 + rebound * 0.07,
      suppressAmbientVfx: true
    }
  }

  private buildActiveMicroIdleOverlay(style: PixelPetStyle): IdleBehaviorOverlay {
    if (this.state === 'look_around') {
      const t = this.stateElapsedMs
      const first = this.lookAroundFirstDir
      const second = (first * -1) as -1 | 1
      let pupilOffsetX = 0
      if (t >= 180 && t < 950) {
        pupilOffsetX = first
      } else if (t >= 1200 && t < 2050) {
        pupilOffsetX = second
      }
      return {
        ...NEUTRAL_OVERLAY,
        state: 'look_around',
        bodyFrameOverride: t >= 180 && t < 2050 ? 'normal_1' : 'normal_0',
        eyeStyleOverride: this.blinkRemainingMs > 0 ? 'blink' : 'normal',
        pupilOffsetX
      }
    }

    if (this.state === 'yawn') {
      const t = this.stateElapsedMs
      if (!this.yawnTearSpawned && t >= 700) {
        this.yawnTearSpawned = true
        const tearY = style === 'slime' ? 43 : 29
        this.spawnParticle({ kind: 'tear', x: 18, y: tearY })
      }

      if (t < 350) {
        return {
          ...NEUTRAL_OVERLAY,
          state: 'yawn',
          bodyFrameOverride: 'normal_0',
          eyeStyleOverride: 'disappointed',
          mouthStyleOverride: 'small-o',
          scaleX: 0.98,
          scaleY: 1.03
        }
      }
      if (t < 1350) {
        const peak = Math.sin(((t - 350) / 1000) * Math.PI)
        return {
          ...NEUTRAL_OVERLAY,
          state: 'yawn',
          bodyFrameOverride: 'normal_1',
          eyeStyleOverride: 'happy',
          mouthStyleOverride: 'talk-open',
          scaleX: 1 - peak * 0.05,
          scaleY: 1 + peak * 0.07
        }
      }
      if (t < 1800) {
        return {
          ...NEUTRAL_OVERLAY,
          state: 'yawn',
          bodyFrameOverride: 'normal_0',
          eyeStyleOverride: 'blink',
          mouthStyleOverride: 'small-o',
          scaleX: 1.03,
          scaleY: 0.96
        }
      }
      return {
        ...NEUTRAL_OVERLAY,
        state: 'yawn',
        bodyFrameOverride: 'normal_0',
        eyeStyleOverride: 'disappointed',
        mouthStyleOverride: null
      }
    }

    if (this.state === 'species_a' || this.state === 'species_b') {
      return this.buildSpeciesEasterEggOverlay(style, this.state)
    }

    // mini_stretch
    const t = this.stateElapsedMs
    if (t < 380) {
      const p = easeInOut(t / 380)
      return {
        ...NEUTRAL_OVERLAY,
        state: 'mini_stretch',
        bodyFrameOverride: 'normal_0',
        eyeStyleOverride: 'blink',
        scaleX: 1 + p * 0.08,
        scaleY: 1 - p * 0.08
      }
    }
    if (t < 1180) {
      const p = Math.sin(((t - 380) / 800) * Math.PI)
      return {
        ...NEUTRAL_OVERLAY,
        state: 'mini_stretch',
        bodyFrameOverride: 'happy_0',
        eyeStyleOverride: 'happy',
        mouthStyleOverride: style === 'slime' ? 'smile-d' : 'cat-w',
        scaleX: 1 - p * 0.07,
        scaleY: 1 + p * 0.1
      }
    }
    const settle = 1 - (t - 1180) / 520
    return {
      ...NEUTRAL_OVERLAY,
      state: 'mini_stretch',
      bodyFrameOverride: 'normal_0',
      scaleX: 1 + settle * 0.04,
      scaleY: 1 - settle * 0.04
    }
  }

  private buildSpeciesEasterEggOverlay(
    style: PixelPetStyle,
    which: 'species_a' | 'species_b'
  ): IdleBehaviorOverlay {
    const t = this.stateElapsedMs

    if (style === 'cat') {
      if (which === 'species_a') {
        // Grooming: lift right paw to wash cheek 3 times with content happy eyes!
        const rubCycle = Math.floor(t / 320) % 2 === 0
        if (!this.speciesFxSpawned && t >= 900) {
          this.speciesFxSpawned = true
          this.spawnParticle({ kind: 'sparkle', x: 48, y: 16 })
        }
        return {
          ...NEUTRAL_OVERLAY,
          state: 'species_a',
          bodyFrameOverride: rubCycle ? 'special_0' : 'normal_0',
          eyeStyleOverride: 'happy',
          mouthStyleOverride: 'cat-w',
          showCheeksOverride: true,
          scaleX: rubCycle ? 1.03 : 0.99,
          scaleY: rubCycle ? 0.97 : 1.01,
          suppressAmbientVfx: true
        }
      }

      // Cat species_b: Pixel yellow butterfly flutters overhead while Cat tracks & bats playfully!
      if (!this.speciesFxSpawned) {
        this.speciesFxSpawned = true
        this.spawnParticle({
          kind: 'butterfly',
          x: 6,
          y: 8,
          vx: 19,
          vy: -0.5,
          maxAgeMs: 2400
        })
      }
      const gazeX = t < 800 ? -1 : t < 1500 ? 0 : 1
      const pounce = t >= 1100 && t < 1750
      return {
        ...NEUTRAL_OVERLAY,
        state: 'species_b',
        bodyFrameOverride: pounce ? 'special_1' : 'normal_1',
        eyeStyleOverride: pounce ? 'happy' : 'normal',
        mouthStyleOverride: pounce ? 'small-o' : 'cat-w',
        pupilOffsetX: gazeX,
        pupilOffsetY: -1,
        extraOffsetY: pounce ? -2 : 0,
        scaleX: pounce ? 0.95 : 1,
        scaleY: pounce ? 1.07 : 1,
        suppressAmbientVfx: true
      }
    }

    if (style === 'dog') {
      if (which === 'species_a') {
        // Classic Shiba curious head-tilt with floating '?' particle!
        if (!this.speciesFxSpawned && t >= 260) {
          this.speciesFxSpawned = true
          this.spawnParticle({ kind: 'question', x: 48, y: 10 })
        }
        return {
          ...NEUTRAL_OVERLAY,
          state: 'species_a',
          bodyFrameOverride: 'special_0',
          eyeStyleOverride: 'normal',
          mouthStyleOverride: 'small-o',
          pupilOffsetX: 1,
          scaleX: 0.99,
          scaleY: 1.02,
          suppressAmbientVfx: true
        }
      }

      // Dog species_b: Excited happy panting with tongue out + rapid tail wag!
      if (!this.speciesFxSpawned && t >= 400) {
        this.speciesFxSpawned = true
        this.spawnParticle({ kind: 'sparkle', x: 48, y: 12 })
      }
      const wag = Math.floor(t / 140) % 2 === 0
      return {
        ...NEUTRAL_OVERLAY,
        state: 'species_b',
        bodyFrameOverride: wag ? 'special_1' : 'happy_0',
        eyeStyleOverride: 'happy',
        mouthStyleOverride: 'tongue',
        showCheeksOverride: true,
        extraOffsetY: wag ? -1 : 0,
        scaleX: wag ? 0.96 : 1.04,
        scaleY: wag ? 1.05 : 0.96,
        suppressAmbientVfx: true
      }
    }

    // Slime easter eggs!
    if (which === 'species_a') {
      // Crown slips jauntily to the right -> squish -> boing hop pops crown back center!
      if (t < 1150) {
        return {
          ...NEUTRAL_OVERLAY,
          state: 'species_a',
          bodyFrameOverride: 'special_0',
          eyeStyleOverride: 'error-wide',
          mouthStyleOverride: 'small-o',
          pupilOffsetX: 1,
          pupilOffsetY: -1,
          scaleX: 1.05,
          scaleY: 0.95,
          suppressAmbientVfx: true
        }
      }
      if (t < 1450) {
        return {
          ...NEUTRAL_OVERLAY,
          state: 'species_a',
          bodyFrameOverride: 'happy_1',
          eyeStyleOverride: 'blink',
          mouthStyleOverride: 'flat',
          scaleX: 1.15,
          scaleY: 0.84,
          suppressAmbientVfx: true
        }
      }
      if (!this.speciesFxSpawned) {
        this.speciesFxSpawned = true
        this.spawnParticle({ kind: 'sparkle', x: 29, y: 8 })
      }
      const hop = t < 2000 ? Math.sin(((t - 1450) / 550) * Math.PI) : 0
      return {
        ...NEUTRAL_OVERLAY,
        state: 'species_a',
        bodyFrameOverride: t < 2000 ? 'happy_0' : 'normal_0',
        eyeStyleOverride: 'happy',
        mouthStyleOverride: 'smile-d',
        showCheeksOverride: true,
        extraOffsetY: -Math.round(hop * 3),
        scaleX: 1 - hop * 0.08,
        scaleY: 1 + hop * 0.12,
        suppressAmbientVfx: true
      }
    }

    // Slime species_b: Glowing star suspended inside translucent belly -> pops star + bubble out!
    const wobble = Math.sin(t / 180)
    if (t < 1550) {
      return {
        ...NEUTRAL_OVERLAY,
        state: 'species_b',
        bodyFrameOverride: 'special_1',
        eyeStyleOverride: 'happy',
        mouthStyleOverride: 'smile-d',
        showCheeksOverride: true,
        scaleX: 1 + wobble * 0.04,
        scaleY: 1 - wobble * 0.04,
        suppressAmbientVfx: true
      }
    }
    if (!this.speciesFxSpawned) {
      this.speciesFxSpawned = true
      this.spawnParticle({ kind: 'star', x: 38, y: 20 })
      this.spawnParticle({ kind: 'bubble', x: 20, y: 22 })
    }
    const pop = Math.sin(Math.min(1, (t - 1550) / 950) * Math.PI)
    return {
      ...NEUTRAL_OVERLAY,
      state: 'species_b',
      bodyFrameOverride: t < 2050 ? 'happy_0' : 'normal_0',
      eyeStyleOverride: 'happy',
      mouthStyleOverride: 'small-o',
      showCheeksOverride: true,
      scaleX: 1 - pop * 0.06,
      scaleY: 1 + pop * 0.09,
      suppressAmbientVfx: true
    }
  }

  private buildDozingOverlay(style: PixelPetStyle): IdleBehaviorOverlay {
    const slowBreath = 0.5 + 0.5 * Math.sin(this.stateElapsedMs / 520)
    const isHeavyBlink = this.stateElapsedMs % 2800 > 1900
    return {
      ...NEUTRAL_OVERLAY,
      state: 'dozing',
      bodyFrameOverride: style === 'slime' ? 'normal_1' : 'normal_0',
      eyeStyleOverride: isHeavyBlink ? 'blink' : 'disappointed',
      mouthStyleOverride: 'flat',
      scaleX: 1 + slowBreath * 0.03,
      scaleY: 1 - slowBreath * 0.03,
      suppressAmbientVfx: true
    }
  }

  private buildNappingOverlay(style: PixelPetStyle): IdleBehaviorOverlay {
    const deepBreath = 0.5 + 0.5 * Math.sin(this.stateElapsedMs / 680)
    // Shiba occasionally twitches slightly during bone dreams!
    const dogDreamTwitch =
      style === 'dog' && this.stateElapsedMs % 4200 > 3950
        ? Math.floor(this.stateElapsedMs / 70) % 2 === 0
          ? 1
          : -1
        : 0
    return {
      ...NEUTRAL_OVERLAY,
      state: 'napping',
      bodyFrameOverride: 'sleep',
      eyeStyleOverride: 'blink',
      mouthStyleOverride: deepBreath > 0.65 ? 'small-o' : 'flat',
      extraOffsetX: dogDreamTwitch,
      scaleX: 1 + deepBreath * 0.045,
      scaleY: 1 - deepBreath * 0.045,
      suppressAmbientVfx: true
    }
  }

  private buildStartledWakeOverlay(): IdleBehaviorOverlay {
    const p = Math.min(1, this.stateElapsedMs / TIMED_STATE_DURATIONS_MS.startled_wake)
    const hop = Math.sin(p * Math.PI)
    return {
      ...NEUTRAL_OVERLAY,
      state: 'startled_wake',
      bodyFrameOverride: 'happy_0',
      eyeStyleOverride: p < 0.65 ? 'error-wide' : 'normal',
      mouthStyleOverride: 'small-o',
      extraOffsetY: -Math.round(hop * 3),
      scaleX: 1 - hop * 0.07,
      scaleY: 1 + hop * 0.09,
      suppressAmbientVfx: true
    }
  }

  private randomRange(min: number, max: number): number {
    return min + this.rng() * (max - min)
  }
}

function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2
}
