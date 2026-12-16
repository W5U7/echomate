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
  private napZzzCooldownMs = 0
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
    this.napZzzCooldownMs = 0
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

    if (this.state === 'look_around' || this.state === 'yawn' || this.state === 'mini_stretch') {
      const duration = TIMED_STATE_DURATIONS_MS[this.state]
      if (!allowsMicroIdles || this.stateElapsedMs >= duration) {
        this.enterState('base')
        this.nextMicroIdleInMs = this.randomRange(14_000, 34_000)
      } else {
        return this.buildActiveMicroIdleOverlay(input.style)
      }
    }

    if (this.state === 'napping') {
      if (!allowsSleep) {
        this.enterState('base')
      } else {
        this.napZzzCooldownMs -= dt
        if (this.napZzzCooldownMs <= 0) {
          this.napZzzCooldownMs = 1550
          const zY = input.style === 'slime' ? 24 : 12
          this.spawnParticle({
            kind: 'zzz',
            x: 42,
            y: zY,
            phase: this.rng() * Math.PI * 2
          })
        }
        return this.buildNappingOverlay(input.style)
      }
    }

    if (this.state === 'dozing') {
      if (!allowsSleep) {
        this.enterState('base')
      } else if (this.inactivityMs >= this.napAfterMs) {
        this.enterState('napping')
        this.napZzzCooldownMs = 300
        return this.buildNappingOverlay(input.style)
      } else {
        return this.buildDozingOverlay(input.style)
      }
    }

    if (allowsSleep && this.inactivityMs >= this.dozeAfterMs) {
      this.enterState('dozing')
      return this.buildDozingOverlay(input.style)
    }

    if (allowsMicroIdles) {
      this.nextMicroIdleInMs -= dt
      if (this.nextMicroIdleInMs <= 0) {
        const picked = this.pickWeightedMicroIdle(input.hour)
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

  private pickWeightedMicroIdle(hour?: number): 'look_around' | 'yawn' | 'mini_stretch' {
    const localHour = hour ?? new Date().getHours()
    const isLateNight = localHour >= 23 || localHour < 6
    const isMorning = localHour >= 6 && localHour < 10

    const weights: Array<{ state: 'look_around' | 'yawn' | 'mini_stretch'; weight: number }> = [
      { state: 'look_around', weight: isLateNight ? 20 : 48 },
      { state: 'yawn', weight: isLateNight ? 58 : isMorning ? 28 : 26 },
      { state: 'mini_stretch', weight: isMorning ? 44 : 26 }
    ]

    const total = weights.reduce((sum, item) => sum + item.weight, 0)
    let cursor = this.rng() * total
    for (const item of weights) {
      cursor -= item.weight
      if (cursor <= 0) return item.state
    }
    return 'look_around'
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
    return {
      ...NEUTRAL_OVERLAY,
      state: 'napping',
      bodyFrameOverride: style === 'slime' ? 'sad' : 'disappointed',
      eyeStyleOverride: 'blink',
      mouthStyleOverride: deepBreath > 0.65 ? 'small-o' : 'flat',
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
