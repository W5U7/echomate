import { nextTick, ref, type Ref } from 'vue'

import type {
  PetBodyHitZone,
  PetInteractionEvent,
  PetInteractiveBounds
} from '@renderer/pet/rendererContract'
import type { PixelPetStyle } from '@shared/petRendererContract'

import {
  PetGestureTracker,
  hasExceededDragThreshold,
  resolveBoundsRect
} from './petPointerGestures'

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
  hitTestPet: (clientX: number, clientY: number) => boolean
  resolveHitZone?: (clientX: number, clientY: number) => PetBodyHitZone | null
  getInteractiveBounds?: () => PetInteractiveBounds | null
  getPixelStyle?: () => PixelPetStyle | undefined
  isGravityEnabled?: () => boolean
  onInteraction?: (event: PetInteractionEvent) => void
  onBubbleClick?: () => void
}

export interface Live2DPetPointerController {
  isDragging: Ref<boolean>
  openContextMenu: (event: MouseEvent) => void
  handlePointerDown: (event: PointerEvent) => void
  setForceInteractive: (forced: boolean) => void
  syncInteractiveState: () => void
  setPixelStyle: (style?: PixelPetStyle) => void
  resetGestures: () => void
  start: () => void
  stop: () => void
}

export function useLive2DPetPointer(
  options: UseLive2DPetPointerOptions
): Live2DPetPointerController {
  const isDragging = ref(false)
  const gestureTracker = new PetGestureTracker(options.getPixelStyle?.())
  let pendingPress: PendingPointerPress | null = null
  let mouseEventsIgnored: boolean | null = null
  let forceInteractive = false
  let hoverRafId: number | null = null
  let pendingHoverPoint: { clientX: number; clientY: number } | null = null
  let lastPointerPoint: { clientX: number; clientY: number } | null = null
  let dragRafId: number | null = null
  let pendingDragMove: { screenX: number; screenY: number; startedOnBubble: boolean } | null = null

  function cancelHoverRaf(): void {
    pendingHoverPoint = null
    if (hoverRafId !== null) {
      cancelAnimationFrame(hoverRafId)
      hoverRafId = null
    }
  }

  function cancelDragRaf(flush = false): void {
    if (dragRafId !== null) {
      cancelAnimationFrame(dragRafId)
      dragRafId = null
    }
    const pending = pendingDragMove
    pendingDragMove = null
    if (flush && pending && pendingPress) {
      const velocityX = pending.screenX - pendingPress.lastScreenX
      pendingPress.lastScreenX = pending.screenX
      window.api.live2dPet.moveDrag({ screenX: pending.screenX, screenY: pending.screenY })
      if (!pending.startedOnBubble) {
        options.onInteraction?.({ type: 'drag-move', velocityX })
      }
    }
  }

  function syncInteractiveState(): void {
    if (forceInteractive || isDragging.value || pendingPress !== null) {
      setMouseEventsIgnored(false)
      return
    }
    if (!lastPointerPoint) {
      setMouseEventsIgnored(true)
      return
    }
    setMouseEventsIgnored(!isInteractivePoint(lastPointerPoint.clientX, lastPointerPoint.clientY))
  }

  function setForceInteractive(forced: boolean): void {
    forceInteractive = forced
    if (forced) {
      setMouseEventsIgnored(false)
      return
    }
    syncInteractiveState()
  }

  function setPixelStyle(style?: PixelPetStyle): void {
    gestureTracker.setPixelStyle(style)
  }

  function resetGestures(): void {
    gestureTracker.resetAll()
  }

  function syncGestureStyle(): void {
    if (!options.getPixelStyle) return
    gestureTracker.setPixelStyle(options.getPixelStyle())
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
    lastPointerPoint = { clientX: event.clientX, clientY: event.clientY }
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
      captureTarget.setPointerCapture?.(event.pointerId)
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
    cancelHoverRaf()
    lastPointerPoint = null
    cancelPendingPress()
    gestureTracker.resetAll()
    setMouseEventsIgnored(true)
    window.removeEventListener('mousemove', handleWindowMouseMove)
    window.removeEventListener('mouseleave', handleWindowMouseLeave)
    window.removeEventListener('blur', handleWindowBlur)
  }

  function cancelPendingPress(): void {
    cancelDragRaf(false)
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
    cancelHoverRaf()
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

  function flushHoverMove(): void {
    hoverRafId = null
    const point = pendingHoverPoint
    pendingHoverPoint = null
    if (!point || isDragging.value || pendingPress !== null) return

    const interactive = isInteractivePoint(point.clientX, point.clientY)
    setMouseEventsIgnored(!interactive)

    syncGestureStyle()
    const rect = resolveBoundsRect(options.getInteractiveBounds?.())
    const hoverResult = gestureTracker.recordHoverMove(
      point.clientX,
      point.clientY,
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
      const hitZone = options.resolveHitZone?.(point.clientX, point.clientY) ?? null
      options.onInteraction?.(hitZone ? { type: 'headpat', hitZone } : { type: 'headpat' })
    }
  }

  function handleWindowMouseMove(event: MouseEvent): void {
    lastPointerPoint = { clientX: event.clientX, clientY: event.clientY }
    if (isDragging.value || pendingPress !== null) {
      cancelHoverRaf()
      setMouseEventsIgnored(false)
      return
    }
    pendingHoverPoint = { clientX: event.clientX, clientY: event.clientY }
    if (hoverRafId === null) {
      hoverRafId = requestAnimationFrame(flushHoverMove)
    }
  }

  function handleWindowMouseLeave(): void {
    cancelHoverRaf()
    lastPointerPoint = null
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
    return options.hitTestPet(clientX, clientY)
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

  function beginWindowDrag(press: PendingPointerPress, emitDangle: boolean): void {
    isDragging.value = true
    window.api.live2dPet.startDrag({ screenX: press.startScreenX, screenY: press.startScreenY })
    if (emitDangle) {
      options.onInteraction?.({ type: 'drag-start' })
    }
  }

  function handleWindowPointerMove(event: PointerEvent): void {
    if (!pendingPress || event.pointerId !== pendingPress.pointerId) return
    lastPointerPoint = { clientX: event.clientX, clientY: event.clientY }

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

    pendingDragMove = {
      screenX: event.screenX,
      screenY: event.screenY,
      startedOnBubble: pendingPress.startedOnBubble
    }
    if (dragRafId === null) {
      dragRafId = requestAnimationFrame(() => cancelDragRaf(true))
    }
  }

  function handleWindowPointerUp(event: PointerEvent): void {
    if (!pendingPress || event.pointerId !== pendingPress.pointerId) return

    lastPointerPoint = { clientX: event.clientX, clientY: event.clientY }
    cancelDragRaf(isDragging.value)
    const press = pendingPress
    pendingPress = null
    window.removeEventListener('pointermove', handleWindowPointerMove)
    window.removeEventListener('pointerup', handleWindowPointerUp)
    window.removeEventListener('pointercancel', handleWindowPointerUp)

    if (press.captureTarget?.hasPointerCapture?.(press.pointerId)) {
      press.captureTarget.releasePointerCapture(press.pointerId)
    }

    let triggeredBubbleClick = false
    if (isDragging.value) {
      isDragging.value = false
      window.api.live2dPet.endDrag()
      if (!press.startedOnBubble && !options.isGravityEnabled?.()) {
        options.onInteraction?.({ type: 'drag-end' })
      }
    } else if (press.startedOnBubble && event.type === 'pointerup') {
      triggeredBubbleClick = true
      options.onBubbleClick?.()
    } else if (!press.startedOnBubble && event.type === 'pointerup') {
      syncGestureStyle()
      const comboCount = gestureTracker.recordPoke(performance.now())
      const hitZone = options.resolveHitZone?.(event.clientX, event.clientY) ?? null
      options.onInteraction?.(
        hitZone ? { type: 'poke', comboCount, hitZone } : { type: 'poke', comboCount }
      )
    }

    setMouseEventsIgnored(!isInteractivePoint(event.clientX, event.clientY))
    if (triggeredBubbleClick) {
      void nextTick(() => syncInteractiveState())
    }
  }

  return {
    isDragging,
    openContextMenu,
    handlePointerDown,
    setForceInteractive,
    syncInteractiveState,
    setPixelStyle,
    resetGestures,
    start,
    stop
  }
}
