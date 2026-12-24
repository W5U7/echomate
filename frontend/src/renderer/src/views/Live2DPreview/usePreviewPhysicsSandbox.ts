import { readonly, ref, type Ref } from 'vue'

import { computePixelPetLayout } from '@renderer/pet/pixel/pixelPetHitMask'
import type { PetInteractionEvent } from '@renderer/pet/rendererContract'
import type { Live2DPetPhysicsPhase } from '@shared/electronIpcContract'
import {
  DragVelocityTracker,
  getGravityPhysicsProfile,
  needsGravitySimulation,
  stepGravityBody,
  type GravityBodyState,
  type GravityPlayBounds
} from '@shared/petGravityPhysics'
import type { PixelPetStyle } from '@shared/petRendererContract'

export type PreviewSandboxThrowPreset = 'toss_left' | 'toss_right' | 'drop'
export type SandboxWallSide = 'left' | 'right' | 'top' | 'bottom'

export interface PreviewSandboxStats {
  bounces: number
  wallBonks: number
  lastPhase: Live2DPetPhysicsPhase | null
  lastImpactSpeed: number
}

interface UsePreviewPhysicsSandboxOptions {
  getPixelStyle: () => PixelPetStyle
  getArenaSize: () => { width: number; height: number }
  onInteraction: (event: PetInteractionEvent) => void
  onBeforeLaunch?: () => void
}

export interface PreviewPhysicsSandboxController {
  sandboxActive: Readonly<Ref<boolean>>
  isSimulating: Readonly<Ref<boolean>>
  isDragging: Readonly<Ref<boolean>>
  offsetX: Readonly<Ref<number>>
  offsetY: Readonly<Ref<number>>
  wallFlash: Readonly<Ref<SandboxWallSide | null>>
  stats: Readonly<Ref<PreviewSandboxStats>>
  setSandboxActive: (enabled: boolean) => void
  toggleSandbox: () => void
  launchThrow: (preset: PreviewSandboxThrowPreset) => void
  resetSandbox: () => void
  handlePointerDown: (event: PointerEvent) => boolean
  handlePointerMove: (event: PointerEvent) => boolean
  handlePointerUp: (event: PointerEvent) => boolean
  handlePointerCancel: (event: PointerEvent) => boolean
  cancelActiveDrag: () => boolean
  stepForTesting: (dtSec: number) => void
  dispose: () => void
}

const SANDBOX_MARGIN_X = 12
const SANDBOX_MARGIN_TOP = 12
const SANDBOX_MARGIN_BOTTOM = 16
const WALL_FLASH_DURATION_MS = 220

export function computeSandboxBounds(arenaWidth: number, arenaHeight: number): GravityPlayBounds {
  const safeW = Math.max(160, Math.round(arenaWidth))
  const safeH = Math.max(160, Math.round(arenaHeight))
  const layout = computePixelPetLayout(safeW, safeH, 'preview')
  const minX = Math.min(0, SANDBOX_MARGIN_X - layout.spriteLeftCss)
  const maxX = Math.max(0, safeW - SANDBOX_MARGIN_X - (layout.spriteLeftCss + layout.spriteSizeCss))
  const minY = Math.min(0, SANDBOX_MARGIN_TOP - layout.spriteTopCss)
  const maxY = Math.max(
    0,
    safeH - SANDBOX_MARGIN_BOTTOM - (layout.spriteTopCss + layout.spriteSizeCss)
  )
  return { minX, maxX, minY, maxY }
}

export function usePreviewPhysicsSandbox(
  options: UsePreviewPhysicsSandboxOptions
): PreviewPhysicsSandboxController {
  const sandboxActive = ref(false)
  const isSimulating = ref(false)
  const isDragging = ref(false)
  const offsetX = ref(0)
  const offsetY = ref(0)
  const wallFlash = ref<SandboxWallSide | null>(null)
  const stats = ref<PreviewSandboxStats>({
    bounces: 0,
    wallBonks: 0,
    lastPhase: null,
    lastImpactSpeed: 0
  })

  const velocityTracker = new DragVelocityTracker()
  let body: GravityBodyState = { x: 0, y: 0, vx: 0, vy: 0, elapsedMs: 0 }
  let rafId: number | null = null
  let lastFrameMs: number | null = null
  let wallFlashTimer: ReturnType<typeof setTimeout> | null = null
  let activePointerId: number | null = null
  let dragStartClientX = 0
  let dragStartClientY = 0
  let dragStartOffsetX = 0
  let dragStartOffsetY = 0
  let lastDragClientX = 0

  function stopLoop(): void {
    if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(rafId)
    }
    rafId = null
    lastFrameMs = null
    isSimulating.value = false
  }

  function clearWallFlashTimer(): void {
    if (wallFlashTimer !== null) {
      clearTimeout(wallFlashTimer)
      wallFlashTimer = null
    }
    wallFlash.value = null
  }

  function flashWall(side: SandboxWallSide): void {
    clearWallFlashTimer()
    wallFlash.value = side
    wallFlashTimer = setTimeout(() => {
      wallFlash.value = null
      wallFlashTimer = null
    }, WALL_FLASH_DURATION_MS)
  }

  function resolveCurrentBounds(): GravityPlayBounds {
    const { width, height } = options.getArenaSize()
    return computeSandboxBounds(width, height)
  }

  function syncOffsetFromBody(): void {
    offsetX.value = Math.round(body.x)
    offsetY.value = Math.round(body.y)
  }

  function resetStats(): void {
    stats.value = {
      bounces: 0,
      wallBonks: 0,
      lastPhase: null,
      lastImpactSpeed: 0
    }
  }

  function resetSandbox(): void {
    const wasDragging = isDragging.value
    stopLoop()
    clearWallFlashTimer()
    activePointerId = null
    isDragging.value = false
    body = { x: 0, y: 0, vx: 0, vy: 0, elapsedMs: 0 }
    offsetX.value = 0
    offsetY.value = 0
    resetStats()
    if (wasDragging) {
      options.onInteraction({ type: 'drag-end' })
    }
  }

  function setSandboxActive(enabled: boolean): void {
    if (sandboxActive.value === enabled) return
    sandboxActive.value = enabled
    if (!enabled) {
      resetSandbox()
    } else {
      resetStats()
    }
  }

  function toggleSandbox(): void {
    setSandboxActive(!sandboxActive.value)
  }

  function stepSimulationOnce(dtSec: number): void {
    const bounds = resolveCurrentBounds()
    const profile = getGravityPhysicsProfile(options.getPixelStyle())
    const prevX = body.x
    const prevY = body.y
    const step = stepGravityBody(body, bounds, profile, dtSec)
    body = step.body
    syncOffsetFromBody()

    for (const evt of step.events) {
      if (evt.phase === 'bounce') {
        stats.value = {
          ...stats.value,
          bounces: stats.value.bounces + 1,
          lastPhase: 'bounce',
          lastImpactSpeed: evt.impactSpeed
        }
        flashWall('bottom')
      } else if (evt.phase === 'wall-bonk') {
        stats.value = {
          ...stats.value,
          wallBonks: stats.value.wallBonks + 1,
          lastPhase: 'wall-bonk',
          lastImpactSpeed: evt.impactSpeed
        }
        if (body.y <= bounds.minY + 0.5 && prevY > bounds.minY) {
          flashWall('top')
        } else if (body.x <= bounds.minX + 0.5 && prevX >= bounds.minX) {
          flashWall('left')
        } else {
          flashWall('right')
        }
      } else if (evt.phase === 'land') {
        stats.value = {
          ...stats.value,
          lastPhase: 'land',
          lastImpactSpeed: evt.impactSpeed
        }
        flashWall('bottom')
      }

      options.onInteraction({
        type: 'physics-event',
        phase: evt.phase,
        impactSpeed: evt.impactSpeed,
        vx: evt.vx,
        vy: evt.vy
      })
    }

    if (step.settled) {
      stopLoop()
    }
  }

  function scheduleTick(): void {
    if (typeof requestAnimationFrame === 'undefined') return
    rafId = requestAnimationFrame((timestamp) => {
      rafId = null
      if (!isSimulating.value) return
      const dtSec = lastFrameMs === null ? 0.016 : (timestamp - lastFrameMs) / 1000
      lastFrameMs = timestamp
      stepSimulationOnce(dtSec)
      if (isSimulating.value) {
        scheduleTick()
      }
    })
  }

  function startSimulationFromBody(): void {
    const bounds = resolveCurrentBounds()
    const profile = getGravityPhysicsProfile(options.getPixelStyle())
    if (!needsGravitySimulation(body, bounds, profile)) {
      syncOffsetFromBody()
      return
    }
    stopLoop()
    isSimulating.value = true
    stats.value = {
      ...stats.value,
      lastPhase: 'fall',
      lastImpactSpeed: 0
    }
    options.onInteraction({
      type: 'physics-event',
      phase: 'fall',
      impactSpeed: 0,
      vx: body.vx,
      vy: body.vy
    })
    scheduleTick()
  }

  function launchThrow(preset: PreviewSandboxThrowPreset): void {
    options.onBeforeLaunch?.()
    sandboxActive.value = true
    activePointerId = null
    isDragging.value = false
    clearWallFlashTimer()
    resetStats()

    const bounds = resolveCurrentBounds()
    const launchY = Math.round(bounds.minY + (bounds.maxY - bounds.minY) * 0.25)
    if (preset === 'toss_right') {
      body = { x: Math.round(bounds.minX * 0.45), y: launchY, vx: 960, vy: -460, elapsedMs: 0 }
    } else if (preset === 'toss_left') {
      body = { x: Math.round(bounds.maxX * 0.45), y: launchY, vx: -960, vy: -460, elapsedMs: 0 }
    } else {
      body = { x: 0, y: bounds.minY, vx: 220, vy: -120, elapsedMs: 0 }
    }
    syncOffsetFromBody()
    startSimulationFromBody()
  }

  function handlePointerDown(event: PointerEvent): boolean {
    if (!sandboxActive.value || event.button !== 0) return false
    stopLoop()
    activePointerId = event.pointerId
    isDragging.value = true
    dragStartClientX = event.clientX
    dragStartClientY = event.clientY
    dragStartOffsetX = body.x
    dragStartOffsetY = body.y
    lastDragClientX = event.clientX
    velocityTracker.reset({ x: event.clientX, y: event.clientY, timestampMs: performance.now() })
    options.onBeforeLaunch?.()
    options.onInteraction({ type: 'drag-start' })
    return true
  }

  function handlePointerMove(event: PointerEvent): boolean {
    if (!isDragging.value || activePointerId !== event.pointerId) return false
    const bounds = resolveCurrentBounds()
    const nextX = clamp(
      dragStartOffsetX + (event.clientX - dragStartClientX),
      bounds.minX,
      bounds.maxX
    )
    const nextY = clamp(
      dragStartOffsetY + (event.clientY - dragStartClientY),
      bounds.minY,
      bounds.maxY
    )
    const velocityX = event.clientX - lastDragClientX
    lastDragClientX = event.clientX
    body = { x: nextX, y: nextY, vx: 0, vy: 0, elapsedMs: 0 }
    syncOffsetFromBody()
    velocityTracker.record(event.clientX, event.clientY, performance.now())
    options.onInteraction({ type: 'drag-move', velocityX })
    return true
  }

  function handlePointerUp(event: PointerEvent): boolean {
    if (!isDragging.value || activePointerId !== event.pointerId) return false
    activePointerId = null
    isDragging.value = false
    const { vx, vy } = velocityTracker.computeReleaseVelocity(performance.now())
    body = { x: body.x, y: body.y, vx, vy, elapsedMs: 0 }
    const bounds = resolveCurrentBounds()
    const profile = getGravityPhysicsProfile(options.getPixelStyle())
    if (needsGravitySimulation(body, bounds, profile)) {
      startSimulationFromBody()
    } else {
      options.onInteraction({ type: 'drag-end' })
    }
    return true
  }

  function cancelActiveDrag(): boolean {
    if (!isDragging.value) return false
    activePointerId = null
    isDragging.value = false
    body = { x: body.x, y: body.y, vx: 0, vy: 0, elapsedMs: 0 }
    const bounds = resolveCurrentBounds()
    const profile = getGravityPhysicsProfile(options.getPixelStyle())
    if (needsGravitySimulation(body, bounds, profile)) {
      startSimulationFromBody()
    } else {
      options.onInteraction({ type: 'drag-end' })
    }
    return true
  }

  function handlePointerCancel(event: PointerEvent): boolean {
    if (!isDragging.value || activePointerId !== event.pointerId) return false
    return cancelActiveDrag()
  }

  function stepForTesting(dtSec: number): void {
    if (!isSimulating.value) return
    stepSimulationOnce(dtSec)
  }

  function dispose(): void {
    stopLoop()
    clearWallFlashTimer()
    activePointerId = null
    isDragging.value = false
  }

  return {
    sandboxActive: readonly(sandboxActive),
    isSimulating: readonly(isSimulating),
    isDragging: readonly(isDragging),
    offsetX: readonly(offsetX),
    offsetY: readonly(offsetY),
    wallFlash: readonly(wallFlash),
    stats: readonly(stats),
    setSandboxActive,
    toggleSandbox,
    launchThrow,
    resetSandbox,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    cancelActiveDrag,
    stepForTesting,
    dispose
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
