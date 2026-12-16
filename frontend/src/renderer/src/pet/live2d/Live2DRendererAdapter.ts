import { tryResolveLive2DModelConfig } from '@renderer/services/live2dModelRegistry'
import type {
  PetBubbleAnchor,
  PetInteractiveBounds,
  PetRenderState,
  PetRendererAdapter,
  PetRendererCapabilities,
  PetRendererStatus
} from '@renderer/pet/rendererContract'

const LIVE2D_HIT_CENTER_X_RATIO = 0.5
const LIVE2D_HIT_RADIUS_X_RATIO = 0.43
const LIVE2D_HIT_RADIUS_Y_RATIO = 0.48
const DEFAULT_LIVE2D_PET_Y_OFFSET = 0.52

const LIVE2D_RENDERER_CAPABILITIES: Readonly<PetRendererCapabilities> = Object.freeze({
  supportsPixelHitMask: false,
  supportsLipSync: false,
  supportsCustomExpressions: true,
  supportsMotions: true
})

export function hitTestLive2DEllipse(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
  modelYOffset: number = DEFAULT_LIVE2D_PET_Y_OFFSET
): boolean {
  if (viewportWidth <= 0 || viewportHeight <= 0) return false
  const normalizedX =
    (clientX - viewportWidth * LIVE2D_HIT_CENTER_X_RATIO) /
    (viewportWidth * LIVE2D_HIT_RADIUS_X_RATIO)
  const normalizedY =
    (clientY - viewportHeight * modelYOffset) / (viewportHeight * LIVE2D_HIT_RADIUS_Y_RATIO)
  return normalizedX * normalizedX + normalizedY * normalizedY <= 1
}

export class Live2DRendererAdapter implements PetRendererAdapter {
  readonly type = 'live2d' as const
  readonly capabilities: PetRendererCapabilities = { ...LIVE2D_RENDERER_CAPABILITIES }

  private state: PetRenderState | null = null
  private width = 360
  private height = 520
  private mounted = false

  mount(host: HTMLElement, initialState: PetRenderState): void {
    this.state = { ...initialState }
    this.width = host.clientWidth || 360
    this.height = host.clientHeight || 520
    this.mounted = true
  }

  updateState(nextState: PetRenderState): void {
    this.state = { ...nextState }
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width)
    this.height = Math.max(1, height)
  }

  hitTest(clientX: number, clientY: number): boolean {
    const modelYOffset = this.resolveModelYOffset()
    const viewportWidth =
      typeof window !== 'undefined' ? window.innerWidth || this.width : this.width
    const viewportHeight =
      typeof window !== 'undefined' ? window.innerHeight || this.height : this.height
    return hitTestLive2DEllipse(clientX, clientY, viewportWidth, viewportHeight, modelYOffset)
  }

  getInteractiveBounds(): PetInteractiveBounds {
    return {
      kind: 'ellipse',
      centerXRatio: LIVE2D_HIT_CENTER_X_RATIO,
      centerYRatio: this.resolveModelYOffset(),
      radiusXRatio: LIVE2D_HIT_RADIUS_X_RATIO,
      radiusYRatio: LIVE2D_HIT_RADIUS_Y_RATIO
    }
  }

  getBubbleAnchor(): PetBubbleAnchor {
    return {
      centerXRatio: 0.5,
      headTopPx: 10,
      maxBubbleBottomPx: 110
    }
  }

  getStatus(): PetRendererStatus {
    const model = this.state ? tryResolveLive2DModelConfig(this.state.modelId) : null
    return {
      ready: this.mounted && !!model,
      activity: this.state?.activity ?? 'idle',
      statusMessage: model ? '' : '未安装 Live2D 模型'
    }
  }

  unmount(): void {
    this.mounted = false
    this.state = null
  }

  private resolveModelYOffset(): number {
    if (!this.state) return DEFAULT_LIVE2D_PET_Y_OFFSET
    return (
      tryResolveLive2DModelConfig(this.state.modelId)?.petYOffset ?? DEFAULT_LIVE2D_PET_Y_OFFSET
    )
  }
}
