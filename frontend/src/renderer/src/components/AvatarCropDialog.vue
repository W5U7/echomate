<template>
  <Teleport to="body">
    <div v-if="modelValue" class="crop-overlay" @click.self="close">
      <section class="crop-dialog" role="dialog" aria-modal="true" :aria-label="title">
        <header class="crop-header">
          <div>
            <h2>{{ title }}</h2>
            <p>拖动图片调整位置，使用滑块缩放，头像会保存为正方形。</p>
          </div>
          <button class="close-btn" type="button" :disabled="busy" aria-label="关闭" @click="close">
            ×
          </button>
        </header>

        <div class="crop-body">
          <div
            ref="cropBoxRef"
            class="crop-box"
            @pointerdown="handlePointerDown"
            @pointermove="handlePointerMove"
            @pointerup="handlePointerUp"
            @pointercancel="handlePointerUp"
            @wheel.prevent="handleWheel"
          >
            <img
              v-if="previewUrl"
              ref="imageRef"
              class="crop-image"
              :src="previewUrl"
              :style="imageStyle"
              draggable="false"
              alt=""
              @load="handleImageLoad"
              @error="handleImageError"
            />
            <div class="crop-grid"></div>
          </div>

          <div class="crop-controls">
            <label class="zoom-control">
              <span>缩放</span>
              <input
                v-model.number="zoom"
                type="range"
                min="1"
                max="4"
                step="0.01"
                @input="constrainOffset"
              />
            </label>
            <p v-if="errorMessage" class="crop-error">{{ errorMessage }}</p>
          </div>
        </div>

        <footer class="crop-actions">
          <button class="secondary-btn" type="button" :disabled="isSubmitting" @click="close">
            取消
          </button>
          <button
            class="primary-btn"
            type="button"
            :disabled="isSubmitting || !canConfirm"
            @click="confirmCrop"
          >
            {{ isSubmitting ? '处理中...' : '使用头像' }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'

const MAX_AVATAR_BYTES = 2 * 1024 * 1024

interface Props {
  modelValue: boolean
  file?: File | null
  title?: string
  busy?: boolean
  autoClose?: boolean
  outputSize?: number
}

const props = withDefaults(defineProps<Props>(), {
  file: null,
  title: '裁剪头像',
  busy: false,
  autoClose: true,
  outputSize: 512
})

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void
  (event: 'confirm', value: File): void
}>()

const cropBoxRef = ref<HTMLElement | null>(null)
const imageRef = ref<HTMLImageElement | null>(null)
const previewUrl = ref('')
const naturalWidth = ref(0)
const naturalHeight = ref(0)
const boxSize = ref(320)
const baseScale = ref(1)
const zoom = ref(1)
const exporting = ref(false)
const errorMessage = ref('')
const offset = reactive({ x: 0, y: 0 })
const dragState = reactive({
  active: false,
  pointerId: 0,
  lastX: 0,
  lastY: 0
})

const isSubmitting = computed(() => props.busy || exporting.value)

const canConfirm = computed(() =>
  Boolean(props.file && imageRef.value && naturalWidth.value && naturalHeight.value)
)

const imageStyle = computed(() => ({
  width: `${naturalWidth.value * baseScale.value}px`,
  height: `${naturalHeight.value * baseScale.value}px`,
  left: `calc(50% + ${offset.x}px)`,
  top: `calc(50% + ${offset.y}px)`,
  transform: `translate(-50%, -50%) scale(${zoom.value})`
}))

watch(
  () => props.file,
  async (file) => {
    releasePreviewUrl()
    resetImageState()
    if (!file) return
    previewUrl.value = URL.createObjectURL(file)
    await nextTick()
    updateBoxSize()
  },
  { immediate: true }
)

function handleWindowKeyDown(event: KeyboardEvent): void {
  if (!props.modelValue) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
  }
}

watch(
  () => props.modelValue,
  async (visible) => {
    if (!visible) {
      window.removeEventListener('keydown', handleWindowKeyDown)
      stopDragging()
      return
    }
    window.addEventListener('keydown', handleWindowKeyDown)
    await nextTick()
    updateBoxSize()
    resetCrop()
  },
  { immediate: true }
)

watch(zoom, () => {
  constrainOffset()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleWindowKeyDown)
  releasePreviewUrl()
})

function close(): void {
  if (isSubmitting.value) return
  emit('update:modelValue', false)
}

function handleImageLoad(event: Event): void {
  const image = event.target as HTMLImageElement
  naturalWidth.value = image.naturalWidth
  naturalHeight.value = image.naturalHeight
  errorMessage.value = ''
  resetCrop()
}

function handleImageError(): void {
  naturalWidth.value = 0
  naturalHeight.value = 0
  errorMessage.value = '无法加载该图片，请选择有效的 PNG、JPG 或 WebP 图片'
}

function updateBoxSize(): void {
  const rect = cropBoxRef.value?.getBoundingClientRect()
  if (!rect?.width) return
  boxSize.value = Math.round(Math.min(rect.width, rect.height || rect.width))
}

function resetImageState(): void {
  naturalWidth.value = 0
  naturalHeight.value = 0
  baseScale.value = 1
  zoom.value = 1
  offset.x = 0
  offset.y = 0
  errorMessage.value = ''
}

function resetCrop(): void {
  updateBoxSize()
  if (!naturalWidth.value || !naturalHeight.value || !boxSize.value) return
  baseScale.value = Math.max(
    boxSize.value / naturalWidth.value,
    boxSize.value / naturalHeight.value
  )
  zoom.value = 1
  offset.x = 0
  offset.y = 0
  constrainOffset()
}

function constrainOffset(): void {
  if (!naturalWidth.value || !naturalHeight.value) return
  const displayWidth = naturalWidth.value * baseScale.value * zoom.value
  const displayHeight = naturalHeight.value * baseScale.value * zoom.value
  const maxX = Math.max(0, (displayWidth - boxSize.value) / 2)
  const maxY = Math.max(0, (displayHeight - boxSize.value) / 2)
  offset.x = clamp(offset.x, -maxX, maxX)
  offset.y = clamp(offset.y, -maxY, maxY)
}

function handlePointerDown(event: PointerEvent): void {
  if (!canConfirm.value || props.busy) return
  event.preventDefault()
  dragState.active = true
  dragState.pointerId = event.pointerId
  dragState.lastX = event.clientX
  dragState.lastY = event.clientY
  const target = event.currentTarget as HTMLElement
  target.setPointerCapture(event.pointerId)
}

function handlePointerMove(event: PointerEvent): void {
  if (!dragState.active || event.pointerId !== dragState.pointerId) return
  offset.x += event.clientX - dragState.lastX
  offset.y += event.clientY - dragState.lastY
  dragState.lastX = event.clientX
  dragState.lastY = event.clientY
  constrainOffset()
}

function handlePointerUp(event: PointerEvent): void {
  if (!dragState.active || event.pointerId !== dragState.pointerId) return
  try {
    const target = event.currentTarget as HTMLElement
    target.releasePointerCapture(event.pointerId)
  } catch {
    // Pointer capture may already be released by the browser.
  }
  stopDragging()
}

function stopDragging(): void {
  dragState.active = false
  dragState.pointerId = 0
}

function handleWheel(event: WheelEvent): void {
  if (!canConfirm.value || props.busy) return
  const nextZoom = zoom.value + (event.deltaY > 0 ? -0.08 : 0.08)
  zoom.value = clamp(nextZoom, 1, 4)
  constrainOffset()
}

async function confirmCrop(): Promise<void> {
  const image = imageRef.value
  if (!image || !props.file || !canConfirm.value || isSubmitting.value) return

  exporting.value = true
  errorMessage.value = ''
  try {
    const scale = baseScale.value * zoom.value
    const displayWidth = naturalWidth.value * scale
    const displayHeight = naturalHeight.value * scale
    const imageLeft = boxSize.value / 2 + offset.x - displayWidth / 2
    const imageTop = boxSize.value / 2 + offset.y - displayHeight / 2
    const sourceX = clamp(-imageLeft / scale, 0, naturalWidth.value)
    const sourceY = clamp(-imageTop / scale, 0, naturalHeight.value)
    const sourceSize = Math.min(
      boxSize.value / scale,
      naturalWidth.value - sourceX,
      naturalHeight.value - sourceY
    )

    const canvas = document.createElement('canvas')
    canvas.width = props.outputSize
    canvas.height = props.outputSize
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is not available')

    context.drawImage(
      image,
      sourceX,
      sourceY,
      sourceSize,
      sourceSize,
      0,
      0,
      props.outputSize,
      props.outputSize
    )
    let mimeType = outputMimeType(props.file.type)
    let blob = await canvasToBlob(canvas, mimeType)
    if (blob.size > MAX_AVATAR_BYTES && mimeType !== 'image/jpeg') {
      mimeType = 'image/jpeg'
      blob = await canvasToBlob(canvas, mimeType, 0.85)
    }
    if (blob.size > MAX_AVATAR_BYTES) {
      errorMessage.value = '裁剪后的图片超过 2MB 上限，请更换较小图片'
      return
    }
    emit(
      'confirm',
      new File([blob], croppedFileName(props.file.name, mimeType), { type: mimeType })
    )
    if (props.autoClose) {
      emit('update:modelValue', false)
    }
  } catch {
    errorMessage.value = '裁剪失败，请重新选择图片'
  } finally {
    exporting.value = false
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob)
        } else {
          reject(new Error('Failed to export canvas'))
        }
      },
      mimeType,
      quality ?? (mimeType === 'image/jpeg' ? 0.92 : undefined)
    )
  })
}

function outputMimeType(inputType: string): string {
  if (inputType === 'image/jpeg' || inputType === 'image/png' || inputType === 'image/webp') {
    return inputType
  }
  return 'image/png'
}

function croppedFileName(fileName: string, mimeType: string): string {
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'avatar'
  const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1] || 'png'
  return `${baseName}-square.${extension}`
}

function releasePreviewUrl(): void {
  if (!previewUrl.value) return
  URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
</script>

<style scoped>
.crop-overlay {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: grid;
  place-items: center;
  padding: 24px;
  box-sizing: border-box;
  background: rgba(20, 26, 42, 0.34);
  backdrop-filter: blur(10px);
}

.crop-dialog {
  width: min(720px, 100%);
  max-height: min(720px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--em-radius-md);
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.08), transparent 42%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.1), transparent 46%),
    color-mix(in srgb, var(--em-panel) 96%, transparent);
  border: 1px solid var(--em-border);
  box-shadow: var(--em-shadow-lg);
}

.crop-header,
.crop-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 16px 18px;
}

.crop-header {
  border-bottom: 1px solid var(--em-border);
}

.crop-header h2 {
  margin: 0;
  color: var(--em-text);
  font-size: 18px;
}

.crop-header p {
  margin: 5px 0 0;
  color: var(--em-muted);
  font-size: 13px;
}

.close-btn {
  width: 32px;
  height: 32px;
  border: 1px solid transparent;
  border-radius: var(--em-radius-sm);
  background: transparent;
  color: var(--em-muted);
  cursor: pointer;
  font-size: 22px;
  line-height: 1;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
}

.close-btn:hover:not(:disabled) {
  border-color: var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-text);
}

.crop-body {
  display: grid;
  grid-template-columns: minmax(260px, 360px) minmax(180px, 1fr);
  gap: 18px;
  padding: 18px;
  overflow: auto;
  background: var(--em-panel-soft);
}

.crop-box {
  width: min(360px, 100%);
  aspect-ratio: 1;
  position: relative;
  overflow: hidden;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: linear-gradient(135deg, rgba(82, 119, 255, 0.18), rgba(255, 111, 174, 0.16)), #111827;
  cursor: grab;
  touch-action: none;
  user-select: none;
  box-shadow: var(--em-shadow-sm);
}

.crop-box:active {
  cursor: grabbing;
}

.crop-image {
  position: absolute;
  max-width: none;
  transform-origin: center;
  user-select: none;
}

.crop-grid {
  position: absolute;
  inset: 0;
  border: 2px solid rgba(255, 255, 255, 0.92);
  background:
    linear-gradient(rgba(255, 255, 255, 0.38), rgba(255, 255, 255, 0.38)) 33.333% 0 / 1px 100%
      no-repeat,
    linear-gradient(rgba(255, 255, 255, 0.38), rgba(255, 255, 255, 0.38)) 66.666% 0 / 1px 100%
      no-repeat,
    linear-gradient(90deg, rgba(255, 255, 255, 0.38), rgba(255, 255, 255, 0.38)) 0 33.333% / 100%
      1px no-repeat,
    linear-gradient(90deg, rgba(255, 255, 255, 0.38), rgba(255, 255, 255, 0.38)) 0 66.666% / 100%
      1px no-repeat;
  box-sizing: border-box;
  pointer-events: none;
}

.crop-controls {
  min-width: 0;
  display: grid;
  align-content: start;
  gap: 12px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  padding: 14px;
}

.zoom-control {
  display: grid;
  gap: 8px;
}

.zoom-control span {
  color: var(--em-text-soft);
  font-size: 13px;
  font-weight: 700;
}

.zoom-control input {
  width: 100%;
  accent-color: var(--em-accent);
}

.zoom-control input:focus-visible {
  outline: 2px solid rgba(82, 119, 255, 0.28);
  outline-offset: 3px;
}

.crop-error {
  margin: 0;
  border: 1px solid var(--em-danger-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-danger-soft);
  color: var(--em-danger);
  padding: 9px 10px;
  font-size: 12px;
  line-height: 1.45;
}

.crop-actions {
  justify-content: flex-end;
  border-top: 1px solid var(--em-border);
  background: var(--em-panel);
}

.primary-btn,
.secondary-btn {
  height: 36px;
  border-radius: 8px;
  padding: 0 14px;
  border: 1px solid transparent;
  cursor: pointer;
  font-weight: 700;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
}

.primary-btn {
  background: var(--em-accent);
  color: #ffffff;
}

.primary-btn:hover:not(:disabled) {
  background: var(--em-accent-strong);
  transform: translateY(-1px);
}

.secondary-btn {
  border-color: var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
}

.secondary-btn:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.primary-btn:disabled,
.secondary-btn:disabled,
.close-btn:disabled {
  cursor: not-allowed;
  opacity: 0.65;
}

@media (max-width: 680px) {
  .crop-overlay {
    padding: 12px;
  }

  .crop-body {
    grid-template-columns: 1fr;
  }

  .crop-box {
    width: min(360px, 100%);
    margin: 0 auto;
  }
}
</style>
