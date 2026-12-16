import { ref, type Ref } from 'vue'

const PET_MODEL_HIT_CENTER_X_RATIO = 0.5
const PET_MODEL_HIT_RADIUS_X_RATIO = 0.43
const PET_MODEL_HIT_RADIUS_Y_RATIO = 0.48

interface UseLive2DPetPointerOptions {
  getBubbleElement: () => HTMLElement | null
  getModelYOffset?: () => number
  hitTestPet?: (clientX: number, clientY: number) => boolean
}

export interface Live2DPetPointerController {
  isDragging: Ref<boolean>
  openContextMenu: (event: MouseEvent) => void
  handlePointerDown: (event: PointerEvent) => void
  start: () => void
  stop: () => void
}

export function useLive2DPetPointer(
  options: UseLive2DPetPointerOptions
): Live2DPetPointerController {
  const isDragging = ref(false)
  const activePointerId = ref<number | null>(null)
  let mouseEventsIgnored: boolean | null = null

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
    if (!isInteractivePoint(event.clientX, event.clientY)) {
      setMouseEventsIgnored(true)
      return
    }

    event.preventDefault()
    setMouseEventsIgnored(false)
    isDragging.value = true
    activePointerId.value = event.pointerId
    if (event.currentTarget instanceof HTMLElement) {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    window.api.live2dPet.startDrag({ screenX: event.screenX, screenY: event.screenY })
    window.addEventListener('pointermove', handleWindowPointerMove)
    window.addEventListener('pointerup', handleWindowPointerUp, { once: true })
    window.addEventListener('pointercancel', handleWindowPointerUp, { once: true })
  }

  function start(): void {
    setMouseEventsIgnored(true)
    window.addEventListener('mousemove', handleWindowMouseMove)
    window.addEventListener('mouseleave', handleWindowMouseLeave)
  }

  function stop(): void {
    setMouseEventsIgnored(true)
    window.removeEventListener('mousemove', handleWindowMouseMove)
    window.removeEventListener('mouseleave', handleWindowMouseLeave)
    window.removeEventListener('pointermove', handleWindowPointerMove)
    window.removeEventListener('pointerup', handleWindowPointerUp)
    window.removeEventListener('pointercancel', handleWindowPointerUp)
  }

  function setMouseEventsIgnored(ignored: boolean): void {
    if (mouseEventsIgnored === ignored) return
    mouseEventsIgnored = ignored
    window.api.live2dPet.setIgnoreMouseEvents(ignored)
  }

  function handleWindowMouseMove(event: MouseEvent): void {
    if (isDragging.value) {
      setMouseEventsIgnored(false)
      return
    }
    setMouseEventsIgnored(!isInteractivePoint(event.clientX, event.clientY))
  }

  function handleWindowMouseLeave(): void {
    if (!isDragging.value) {
      setMouseEventsIgnored(true)
    }
  }

  function isInteractivePoint(clientX: number, clientY: number): boolean {
    if (isPointInBubble(clientX, clientY)) return true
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

  function handleWindowPointerMove(event: PointerEvent): void {
    if (!isDragging.value) return
    window.api.live2dPet.moveDrag({ screenX: event.screenX, screenY: event.screenY })
  }

  function handleWindowPointerUp(event: PointerEvent): void {
    if (!isDragging.value) return
    isDragging.value = false
    activePointerId.value = null
    window.removeEventListener('pointermove', handleWindowPointerMove)
    window.removeEventListener('pointercancel', handleWindowPointerUp)
    window.api.live2dPet.endDrag()
    setMouseEventsIgnored(!isInteractivePoint(event.clientX, event.clientY))
  }

  return { isDragging, openContextMenu, handlePointerDown, start, stop }
}
