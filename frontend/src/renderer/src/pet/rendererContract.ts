import type { Live2DPetPhysicsPhase } from '@shared/electronIpcContract'
import type { PetActivity, PetEmotion, PixelPetStyle } from '@shared/petRendererContract'

export type PetStageBackdropMode = 'studio' | 'dark' | 'checker'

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
  /** Optional 64x64 sprite grid top/bottom rows covered by [top, bottom] */
  gridTop?: number
  gridBottom?: number
  /** Optional facial anchor Y shift for the active body frame in 64x64 grid coordinates */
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
  /** Optional character identifier so same-style character switches reset session affinity/annoyance */
  characterKey?: string | null
  /** Optional system power suspension flag (sleep / lock screen) */
  powerPaused?: boolean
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
  | { type: 'headpat' }
  | { type: 'poke'; comboCount: number }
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

export interface PetRendererAdapter {
  mount(host: HTMLElement, initialState: PetRenderState): Promise<void> | void
  updateState(nextState: PetRenderState): void
  resize(width: number, height: number, dpr: number): void
  hitTest(clientX: number, clientY: number): boolean
  getInteractiveBounds(): PetInteractiveBounds
  getBubbleAnchor(): PetBubbleAnchor
  handleInteraction?(event: PetInteractionEvent): void
  setPowerPaused?(paused: boolean): void
  resetSession?(reason?: 'character-changed' | 'style-changed' | 'manual'): void
  setBubbleAnchorListener?(listener: ((anchor: PetBubbleAnchor) => void) | null): void
  unmount(): void
}
