import type {
  DesktopPerchSurfaceKind,
  DesktopWorkRhythmState,
  Live2DPetPhysicsPhase
} from '@shared/electronIpcContract'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

export type PetStageBackdropMode = 'studio' | 'dark' | 'checker'

export type PetBodyHitZone = 'crown_ear' | 'head_cheek' | 'belly' | 'tail_rear'

export interface DesktopWorkRhythmPayload {
  enabled: boolean
  state: DesktopWorkRhythmState
  idleSeconds: number
  continuousActiveMinutes: number
  windowSwitchesPerMin: number
  sedentaryReminderDue: boolean
}

export interface PetBubbleAnchor {
  /** Horizontal center ratio in viewport [0..1] */
  centerXRatio: number
  /** Top edge of the pet head/character bounding box in CSS pixels */
  headTopPx: number
  /** Recommended bottom boundary for the bubble (CSS px from viewport top) */
  maxBubbleBottomPx: number
}

export interface PetInteractiveBounds {
  kind: 'rect'
  left: number
  top: number
  right: number
  bottom: number
  /** Optional 64x64 sprite grid left/right columns covered by [left, right] */
  gridLeft?: number
  gridRight?: number
  /** Optional 64x64 sprite grid top/bottom rows covered by [top, bottom] */
  gridTop?: number
  gridBottom?: number
  /** Optional facial anchor X/Y shift for the active body frame in 64x64 grid coordinates */
  faceXShift?: number
  faceYShift?: number
}

export interface PetRenderState {
  variant: 'pet' | 'preview'
  pixelStyle: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  /** Incrementing pulse updated on `reply_chunk` to drive talking lip-sync */
  talkingSequence: number
  /** Lightweight pet_reaction micro-action (nod | peek | cheer | sigh | none) */
  microAction?: string | null
  /** Incrementing pulse when a new pet_reaction arrives */
  reactionSequence?: number
  /** Incrementing pulse when main-chat or proactive replies sync emotion */
  emotionSyncSequence?: number
  /** Optional character identifier so same-style character switches reset session affinity/annoyance */
  characterKey?: string | null
  /** Optional system power suspension flag (sleep / lock screen) */
  powerPaused?: boolean
  /** True when a cat cold-war sulking lock should resist interruption by routine background bubbles */
  preserveCatSulking?: boolean
  /** Optional zero-privacy-risk desktop work rhythm snapshot (active | focused | idle) */
  desktopWorkRhythm?: DesktopWorkRhythmPayload | null
  /** Optional active foreground window perch / side-cling surface */
  desktopPerchSurface?: DesktopPerchSurfaceKind
}

export type CompanionBehaviorSignal =
  | { kind: 'cat_sulking_entered' }
  | { kind: 'cat_sulking_thawed' }
  | { kind: 'cat_sustained_headpat'; sustainedMs: number }
  | { kind: 'slime_stress_bounce'; bounceEnergy: number }

export interface CompanionBondHydration {
  petAffinity?: number
  moodStance?: 'neutral' | 'sulking' | 'playful' | 'soothed'
  coolDownRemainingMs?: number
}

export type PetPreviewAction =
  | 'headpat'
  | 'poke'
  | 'poke_angry'
  | 'napping'
  | 'yawn'
  | 'mini_stretch'
  | 'species_special'
  | 'gravity_drop'

export type PetInteractionEvent =
  | { type: 'pointer-look'; dx: number; dy: number }
  | { type: 'pointer-clear' }
  | { type: 'headpat'; hitZone?: PetBodyHitZone }
  | { type: 'poke'; comboCount: number; hitZone?: PetBodyHitZone }
  | { type: 'drag-start' }
  | { type: 'drag-move'; velocityX: number }
  | { type: 'drag-end' }
  | {
      type: 'physics-event'
      phase: Live2DPetPhysicsPhase
      impactSpeed: number
      vx: number
      vy: number
    }
  | { type: 'preview-action'; action: PetPreviewAction }

export type PetInteractionSentiment = 'positive' | 'negative' | 'neutral'

export interface PetInteractionOutcome {
  handled: boolean
  style: PixelPetStyle
  resultingState: string
  sentiment: PetInteractionSentiment
}
