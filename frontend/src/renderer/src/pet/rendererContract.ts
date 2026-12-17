import type {
  Live2DExpressionId,
  Live2DModelId,
  Live2DMotionRequest
} from '@renderer/services/live2dModelRegistry'
import type { Live2DPetPhysicsPhase } from '@shared/electronIpcContract'
import type {
  PetActivity,
  PetEmotion,
  PetRendererType,
  PixelPetStyle
} from '@shared/petRendererContract'

export interface PetRendererCapabilities {
  supportsPixelHitMask: boolean
  supportsLipSync: boolean
  supportsCustomExpressions: boolean
  supportsMotions: boolean
}

export interface PetBubbleAnchor {
  /** Horizontal center ratio in viewport [0..1] */
  centerXRatio: number
  /** Top edge of the pet head/character bounding box in CSS pixels */
  headTopPx: number
  /** Recommended bottom boundary for the bubble (CSS px from viewport top) */
  maxBubbleBottomPx: number
}

export type PetInteractiveBounds =
  | {
      kind: 'rect'
      left: number
      top: number
      right: number
      bottom: number
    }
  | {
      kind: 'ellipse'
      centerXRatio: number
      centerYRatio: number
      radiusXRatio: number
      radiusYRatio: number
    }

export interface PetRenderState {
  variant: 'pet' | 'preview'
  renderer: PetRendererType
  modelId: Live2DModelId
  pixelStyle: PixelPetStyle
  emotion: PetEmotion
  activity: PetActivity
  /** Incrementing pulse or [0..1] energy updated on `reply_chunk` to drive talking sync */
  talkingSignal: { sequence: number; energy: number }
  /** Lightweight silent screen-observation indicator (renders thought_1 VFX without text bubble) */
  observing?: boolean
  /** Lightweight pet_reaction micro-action (nod | peek | cheer | sigh | none) */
  microAction?: string | null
  /** Incrementing pulse when a new pet_reaction arrives */
  reactionSequence?: number
  /** Optional scale multiplier from pet window settings (0.25..1.5) */
  scaleMultiplier: number
  /** Live2D-only passthrough props */
  expression: Live2DExpressionId | null
  motionRequest: Live2DMotionRequest | null
  showOverlay: boolean
  showStatusMessage: boolean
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
  readonly capabilities: PetRendererCapabilities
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
