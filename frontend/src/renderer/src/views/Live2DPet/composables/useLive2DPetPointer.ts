import { ref, type Ref } from 'vue'

import type { PetInteractionEvent, PetInteractiveBounds } from '@renderer/pet/rendererContract'

import {
  PetGestureTracker,
  hasExceededDragThreshold,
  resolveBoundsRect
} from './petPointerGestures'

const PET_MODEL_HIT_CENTER_X_RATIO = 0.5
const PET_MODEL_HIT_RADIUS_X_RATIO = 0.43
const PET_MODEL_HIT_RADIUS_Y_RATIO = 0.48
const DOUBLE_CLICK_MAX_INTERVAL_MS = 340
const DOUBLE_CLICK_MAX_DISTANCE_PX = 18

interface PendingPointerPress {
  pointerId: number
  startClientX: number
  startClientY: number
  startScreenX: number
  startScreenY: number
  lastScreenX: number
  startedOnBubble: boolean
  captureTarget: HTMLElement | null
}

interface UseLive2DPetPointerOptions {
  getBubbleElement: () => HTMLElement | null
  getExtraInteractiveElements?: () => ReadonlyArray<HTMLElement | null>
  getModelYOffset?: () => number
  hitTestPet?: (clientX: number, clientY: number) => boolean
  getInteractiveBounds?: () => PetInteractiveBounds | null
  isGravityEnabled?: () => boolean
  onInteraction?: (event: PetInteractionEvent) => void
  onBubbleClick?: () => void
  onPetDoubleClick?: () => void
}

export interface Live2DPetPointerController {
  isDragging: Ref<boolean>
  openContextMenu: (event: MouseEvent) => void
  handlePointerDown: (event: PointerEvent) => void
  setForceInteractive: (forced: boolean) => void
  start: () => void
  stop: () => void
}

export function useLive2DPetPointer(
  options: UseLive2DPetPointerOptions
): Live2DPetPointerController {
  const isDragging = ref(false)
  const gestureTracker = new PetGestureTracker()
  let pendingPress: PendingPointerPress | null = null
  let mouseEventsIgnored: boolean | null = null
  let forceInteractive = false
  let lastPetTap: { timeMs: number; clientX: number; clientY: number } | null = null

  function setForceInteractive(forced: boolean): void {
    forceInteractive = forced
    setMouseEventsIgnored(!forced)
  }

  function openContextMenu(event: MouseEvent): void {
    if (isDragging.value) return
    if (!isInteractivePoint(event.clientX, event.clientY)) {
      setMouseEventsIgnored(true)
      return
    }
    window.api.live2dPet.showContextMenu()
  }

  function handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0) return
    const onBubble = isPointInBubble(event.clientX, event.clientY)
    const onPet = !onBubble && isPointOnPet(event.clientX, event.clientY)
    if (!onBubble && !onPet) {
      setMouseEventsIgnored(true)
      return
    }

    event.preventDefault()
    setMouseEventsIgnored(false)
    const captureTarget = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    if (captureTarget) {
      captureTarget.setPointerCapture(event.pointerId)
    }

    pendingPress = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      lastScreenX: event.screenX,
      startedOnBubble: onBubble,
      captureTarget
    }

    window.addEventListener('pointermove', handleWindowPointerMove)
    window.addEventListener('pointerup', handleWindowPointerUp)
    window.addEventListener('pointercancel', handleWindowPointerUp)
  }

  function start(): void {
    setMouseEventsIgnored(true)
    window.addEventListener('mousemove', handleWindowMouseMove)
    window.addEventListener('mouseleave', handleWindowMouseLeave)
    window.addEventListener('blur', handleWindowBlur)
  }

  function stop(): void {
    cancelPendingPress()
    gestureTracker.resetAll()
    setMouseEventsIgnored(true)
    window.removeEventListener('mousemove', handleWindowMouseMove)
    window.removeEventListener('mouseleave', handleWindowMouseLeave)
    window.removeEventListener('blur', handleWindowBlur)
  }

  function cancelPendingPress(): void {
    const press = pendingPress
    pendingPress = null
    window.removeEventListener('pointermove', handleWindowPointerMove)
    window.removeEventListener('pointerup', handleWindowPointerUp)
    window.removeEventListener('pointercancel', handleWindowPointerUp)

    if (press?.captureTarget?.hasPointerCapture?.(press.pointerId)) {
      press.captureTarget.releasePointerCapture(press.pointerId)
    }

    if (isDragging.value) {
      isDragging.value = false
      window.api.live2dPet.endDrag()
      if (press && !press.startedOnBubble && !options.isGravityEnabled?.()) {
        options.onInteraction?.({ type: 'drag-end' })
      }
    }
  }

  function handleWindowBlur(): void {
    if (pendingPress || isDragging.value) {
      cancelPendingPress()
    }
    gestureTracker.resetHeadStroke()
    if (!forceInteractive) {
      setMouseEventsIgnored(true)
    }
    options.onInteraction?.({ type: 'pointer-clear' })
  }

  function setMouseEventsIgnored(ignored: boolean): void {
    const effective = forceInteractive ? false : ignored
    if (mouseEventsIgnored === effective) return
    mouseEventsIgnored = effective
    window.api.live2dPet.setIgnoreMouseEvents(effective)
  }

  function handleWindowMouseMove(event: MouseEvent): void {
    if (isDragging.value || pendingPress !== null) {
      setMouseEventsIgnored(false)
      return
    }

    const interactive = isInteractivePoint(event.clientX, event.clientY)
    setMouseEventsIgnored(!interactive)

    const rect = resolveBoundsRect(
      options.getInteractiveBounds?.(),
      window.innerWidth,
      window.innerHeight
    )
    const hoverResult = gestureTracker.recordHoverMove(
      event.clientX,
      event.clientY,
      rect,
      performance.now()
    )
    if (hoverResult.look) {
      options.onInteraction?.({
        type: 'pointer-look',
        dx: hoverResult.look.dx,
        dy: hoverResult.look.dy
      })
    }
    if (hoverResult.headpatTriggered && interactive) {
      options.onInteraction?.({ type: 'headpat' })
    }
  }

  function handleWindowMouseLeave(): void {
    gestureTracker.resetHeadStroke()
    if (!isDragging.value) {
      setMouseEventsIgnored(true)
      options.onInteraction?.({ type: 'pointer-clear' })
    }
  }

  function isInteractivePoint(clientX: number, clientY: number): boolean {
    if (isPointInBubble(clientX, clientY)) return true
    if (isPointInExtraElements(clientX, clientY)) return true
    return isPointOnPet(clientX, clientY)
  }

  function isPointInExtraElements(clientX: number, clientY: number): boolean {
    const extras = options.getExtraInteractiveElements?.()
    if (!extras?.length) return false
    return extras.some(
      (element) => !!element && isPointInRect(clientX, clientY, element.getBoundingClientRect())
    )
  }

  function isPointOnPet(clientX: number, clientY: number): boolean {
    if (options.hitTestPet) return options.hitTestPet(clientX, clientY)
    return isPointInPetModelRegion(clientX, clientY)
  }

  function isPointInBubble(clientX: number, clientY: number): boolean {
    const bubble = options.getBubbleElement()
    return !!bubble && isPointInRect(clientX, clientY, bubble.getBoundingClientRect())
  }

  function isPointInRect(clientX: number, clientY: number, rect: DOMRect): boolean {
    return (
      clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
    )
  }

  function isPointInPetModelRegion(clientX: number, clientY: number): boolean {
    const width = window.innerWidth
    const height = window.innerHeight
    if (width <= 0 || height <= 0) return false

    const normalizedX =
      (clientX - width * PET_MODEL_HIT_CENTER_X_RATIO) / (width * PET_MODEL_HIT_RADIUS_X_RATIO)
    const normalizedY =
      (clientY - height * (options.getModelYOffset?.() ?? 0.52)) /
      (height * PET_MODEL_HIT_RADIUS_Y_RATIO)
    return normalizedX * normalizedX + normalizedY * normalizedY <= 1
  }

  function beginWindowDrag(press: PendingPointerPress, emitDangle: boolean): void {
    isDragging.value = true
    window.api.live2dPet.startDrag({ screenX: press.startScreenX, screenY: press.startScreenY })
    if (emitDangle) {
      options.onInteraction?.({ type: 'drag-start' })
    }
  }

  function handleWindowPointerMove(event: PointerEvent): void {
    if (!pendingPress || event.pointerId !== pendingPress.pointerId) return

    if (!isDragging.value) {
      if (
        !hasExceededDragThreshold(
          pendingPress.startClientX,
          pendingPress.startClientY,
          event.clientX,
          event.clientY
        )
      ) {
        return
      }
      beginWindowDrag(pendingPress, !pendingPress.startedOnBubble)
    }

    const velocityX = event.screenX - pendingPress.lastScreenX
    pendingPress.lastScreenX = event.screenX
    window.api.live2dPet.moveDrag({ screenX: event.screenX, screenY: event.screenY })
    if (!pendingPress.startedOnBubble) {
      options.onInteraction?.({ type: 'drag-move', velocityX })
    }
  }

  function handleWindowPointerUp(event: PointerEvent): void {
    if (!pendingPress || event.pointerId !== pendingPress.pointerId) return

    const press = pendingPress
    pendingPress = null
    window.removeEventListener('pointermove', handleWindowPointerMove)
    window.removeEventListener('pointerup', handleWindowPointerUp)
    window.removeEventListener('pointercancel', handleWindowPointerUp)

    if (press.captureTarget?.hasPointerCapture?.(press.pointerId)) {
      press.captureTarget.releasePointerCapture(press.pointerId)
    }

    if (isDragging.value) {
      isDragging.value = false
      window.api.live2dPet.endDrag()
      if (!press.startedOnBubble && !options.isGravityEnabled?.()) {
        options.onInteraction?.({ type: 'drag-end' })
      }
    } else if (press.startedOnBubble && event.type === 'pointerup') {
      options.onBubbleClick?.()
    } else if (!press.startedOnBubble && event.type === 'pointerup') {
      const now = performance.now()
      const isDoubleClick =
        lastPetTap !== null &&
        now - lastPetTap.timeMs <= DOUBLE_CLICK_MAX_INTERVAL_MS &&
        Math.hypot(event.clientX - lastPetTap.clientX, event.clientY - lastPetTap.clientY) <=
          DOUBLE_CLICK_MAX_DISTANCE_PX

      if (options.onPetDoubleClick && isDoubleClick) {
        lastPetTap = null
        options.onPetDoubleClick()
      } else {
        lastPetTap = { timeMs: now, clientX: event.clientX, clientY: event.clientY }
        const comboCount = gestureTracker.recordPoke(now)
        options.onInteraction?.({ type: 'poke', comboCount })
      }
    }

    setMouseEventsIgnored(!isInteractivePoint(event.clientX, event.clientY))
  }

  return { isDragging, openContextMenu, handlePointerDown, setForceInteractive, start, stop }
}
