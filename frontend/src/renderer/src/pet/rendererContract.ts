import type { Live2DPetPhysicsPhase } from '@shared/electronIpcContract'
import type { Live2DModelId } from '@shared/live2dModelContract'
import type {
  PetActivity,
  PetEmotion,
  PetRendererType,
  PixelPetStyle
} from '@shared/petRendererContract'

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
}

export interface PetRenderState {
  variant: 'pet' | 'preview'
  renderer: PetRendererType
  modelId: Live2DModelId
  pixelStyle: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  /** Incrementing pulse updated on `reply_chunk` to drive talking lip-sync */
  talkingSequence: number
  /** Lightweight pet_reaction micro-action (nod | peek | cheer | sigh | none) */
  microAction?: string | null
  /** Incrementing pulse when a new pet_reaction arrives */
  reactionSequence?: number
}

export interface PetRendererStatus {
  ready: boolean
  activity: PetActivity
  statusMessage: string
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
  readonly type: PetRendererType
  mount(host: HTMLElement, initialState: PetRenderState): Promise<void> | void
  updateState(nextState: PetRenderState): void
  resize(width: number, height: number, dpr: number): void
  hitTest(clientX: number, clientY: number): boolean
  getInteractiveBounds(): PetInteractiveBounds
  getBubbleAnchor(): PetBubbleAnchor
  getStatus(): PetRendererStatus
  handleInteraction?(event: PetInteractionEvent): void
  unmount(): void
}
