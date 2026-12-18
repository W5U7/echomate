import { markRaw, ref, shallowRef, type VNode } from 'vue'

export type ToastType = 'info' | 'success' | 'warning' | 'error'

export interface ToastOptions {
  message: string
  type?: ToastType
  duration?: number
  grouping?: boolean
  customClass?: string
}

export interface ToastItem {
  id: number
  message: string
  type: ToastType
  duration: number
  customClass: string
  count: number
}

export interface ConfirmDialogOptions {
  confirmButtonText?: string
  cancelButtonText?: string
  type?: 'info' | 'warning' | 'danger'
  confirmTone?: 'primary' | 'danger'
  customClass?: string
  closeOnClickModal?: boolean
  closeOnPressEscape?: boolean
  autofocus?: boolean
}

export interface ActiveConfirmDialog {
  id: number
  title: string
  message: string | VNode
  confirmButtonText: string
  cancelButtonText: string
  type: 'info' | 'warning' | 'danger'
  confirmTone: 'primary' | 'danger'
  customClass: string
  closeOnClickModal: boolean
  closeOnPressEscape: boolean
  autofocus: boolean
}

type ConfirmAction = 'confirm' | 'cancel' | 'close'

interface QueuedConfirmDialog {
  dialog: ActiveConfirmDialog
  resolve: (value: 'confirm') => void
  reject: (reason: 'cancel' | 'close') => void
}

const DEFAULT_TOAST_DURATION_MS = 3000
const MAX_VISIBLE_TOASTS = 5

let nextToastId = 1
let nextDialogId = 1
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>()
const confirmQueue: QueuedConfirmDialog[] = []
let activeConfirmEntry: QueuedConfirmDialog | null = null

export const toastItems = ref<ToastItem[]>([])
export const activeConfirmDialog = shallowRef<ActiveConfirmDialog | null>(null)

function scheduleToastDismiss(id: number, duration: number): void {
  clearToastTimer(id)
  if (duration <= 0) return
  const timer = setTimeout(() => {
    dismissToast(id)
  }, duration)
  toastTimers.set(id, timer)
}

function clearToastTimer(id: number): void {
  const existing = toastTimers.get(id)
  if (existing !== undefined) {
    clearTimeout(existing)
    toastTimers.delete(id)
  }
}

export function dismissToast(id: number): void {
  clearToastTimer(id)
  const index = toastItems.value.findIndex((item) => item.id === id)
  if (index !== -1) {
    toastItems.value.splice(index, 1)
  }
}

export function clearToasts(): void {
  for (const timer of toastTimers.values()) {
    clearTimeout(timer)
  }
  toastTimers.clear()
  toastItems.value = []
}

function pushToast(input: string | ToastOptions, fallbackType: ToastType = 'info'): number {
  const options: ToastOptions = typeof input === 'string' ? { message: input } : input
  const message = options.message.trim()
  if (!message) return 0

  const type = options.type ?? fallbackType
  const duration = options.duration ?? DEFAULT_TOAST_DURATION_MS
  const customClass = options.customClass?.trim() ?? ''

  if (options.grouping) {
    const existing = toastItems.value.find(
      (item) => item.type === type && item.message === message && item.customClass === customClass
    )
    if (existing) {
      existing.count += 1
      existing.duration = duration
      scheduleToastDismiss(existing.id, duration)
      return existing.id
    }
  }

  const id = nextToastId++
  toastItems.value.push({
    id,
    message,
    type,
    duration,
    customClass,
    count: 1
  })

  while (toastItems.value.length > MAX_VISIBLE_TOASTS) {
    const oldest = toastItems.value.shift()
    if (oldest) {
      clearToastTimer(oldest.id)
    }
  }

  scheduleToastDismiss(id, duration)
  return id
}

export interface NotifyApi {
  (input: string | ToastOptions): number
  info: (message: string, options?: Omit<ToastOptions, 'message' | 'type'>) => number
  success: (message: string, options?: Omit<ToastOptions, 'message' | 'type'>) => number
  warning: (message: string, options?: Omit<ToastOptions, 'message' | 'type'>) => number
  error: (message: string, options?: Omit<ToastOptions, 'message' | 'type'>) => number
}

const notifyCallable = ((input: string | ToastOptions) => pushToast(input, 'info')) as NotifyApi
notifyCallable.info = (message, options) => pushToast({ ...options, message, type: 'info' })
notifyCallable.success = (message, options) => pushToast({ ...options, message, type: 'success' })
notifyCallable.warning = (message, options) => pushToast({ ...options, message, type: 'warning' })
notifyCallable.error = (message, options) => pushToast({ ...options, message, type: 'error' })

export const notify: NotifyApi = notifyCallable

function pumpConfirmQueue(): void {
  if (activeConfirmEntry !== null) return
  const next = confirmQueue.shift() ?? null
  activeConfirmEntry = next
  activeConfirmDialog.value = next ? next.dialog : null
}

export function confirmDialog(
  message: string | VNode,
  title: string,
  options: ConfirmDialogOptions = {}
): Promise<'confirm'> {
  const safeMessage = typeof message === 'string' ? message : markRaw(message)
  const dialog: ActiveConfirmDialog = {
    id: nextDialogId++,
    title,
    message: safeMessage,
    confirmButtonText: options.confirmButtonText ?? '确定',
    cancelButtonText: options.cancelButtonText ?? '取消',
    type: options.type ?? 'info',
    confirmTone: options.confirmTone ?? 'primary',
    customClass: options.customClass?.trim() ?? '',
    closeOnClickModal: options.closeOnClickModal ?? true,
    closeOnPressEscape: options.closeOnPressEscape ?? true,
    autofocus: options.autofocus ?? true
  }

  return new Promise<'confirm'>((resolve, reject) => {
    confirmQueue.push({ dialog, resolve, reject })
    pumpConfirmQueue()
  })
}

export function resolveActiveConfirmDialog(action: ConfirmAction): void {
  const current = activeConfirmEntry
  if (!current) return
  activeConfirmEntry = null
  activeConfirmDialog.value = null

  if (action === 'confirm') {
    current.resolve('confirm')
  } else {
    current.reject(action)
  }

  pumpConfirmQueue()
}

export function resetConfirmDialogs(): void {
  const pending: QueuedConfirmDialog[] = []
  if (activeConfirmEntry) {
    pending.push(activeConfirmEntry)
    activeConfirmEntry = null
  }
  activeConfirmDialog.value = null
  while (confirmQueue.length > 0) {
    const item = confirmQueue.shift()
    if (item) pending.push(item)
  }
  for (const item of pending) {
    item.reject('close')
  }
}
