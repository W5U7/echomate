<template>
  <Teleport to="body">
    <Transition name="em-dialog-fade">
      <div v-if="dialog" class="em-dialog-overlay" @click.self="handleBackdropClick">
        <section
          ref="dialogRef"
          class="em-dialog"
          :class="[`em-dialog--${dialog.type}`, dialog.customClass]"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          tabindex="-1"
          @keydown.esc.prevent="handleEscape"
        >
          <header class="em-dialog__header">
            <h2 :id="titleId" class="em-dialog__title">{{ dialog.title }}</h2>
            <button
              type="button"
              class="em-dialog__close-btn"
              aria-label="关闭对话框"
              @click="resolveActiveConfirmDialog('close')"
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M4 4L12 12M12 4L4 12"
                  stroke="currentColor"
                  stroke-width="1.65"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </header>

          <div class="em-dialog__content">
            <p v-if="typeof dialog.message === 'string'" class="em-dialog__message-text">
              {{ dialog.message }}
            </p>
            <VNodeRenderer v-else :vnode="dialog.message" />
          </div>

          <footer class="em-dialog__actions">
            <button
              type="button"
              class="em-dialog__btn em-dialog__btn--cancel"
              @click="resolveActiveConfirmDialog('cancel')"
            >
              {{ dialog.cancelButtonText }}
            </button>
            <button
              ref="confirmBtnRef"
              type="button"
              class="em-dialog__btn"
              :class="
                dialog.confirmTone === 'danger'
                  ? 'em-dialog__btn--danger'
                  : 'em-dialog__btn--primary'
              "
              @click="resolveActiveConfirmDialog('confirm')"
            >
              {{ dialog.confirmButtonText }}
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import {
  computed,
  defineComponent,
  nextTick,
  onBeforeUnmount,
  ref,
  watch,
  type PropType,
  type VNode
} from 'vue'
import { activeConfirmDialog, resolveActiveConfirmDialog } from '@renderer/utils/uiFeedback'

const VNodeRenderer = defineComponent({
  name: 'VNodeRenderer',
  props: {
    vnode: {
      type: Object as PropType<VNode>,
      required: true
    }
  },
  setup(props) {
    return () => props.vnode
  }
})

const dialog = activeConfirmDialog
const dialogRef = ref<HTMLElement | null>(null)
const confirmBtnRef = ref<HTMLButtonElement | null>(null)
const titleId = computed(() => (dialog.value ? `em-dialog-title-${dialog.value.id}` : undefined))

function handleWindowKeyDown(event: KeyboardEvent): void {
  if (!dialog.value) return
  if (event.key === 'Escape') {
    handleEscape(event)
  }
}

function handleEscape(event?: KeyboardEvent): void {
  if (!dialog.value || !dialog.value.closeOnPressEscape) return
  event?.preventDefault()
  resolveActiveConfirmDialog('close')
}

function handleBackdropClick(): void {
  if (!dialog.value || !dialog.value.closeOnClickModal) return
  resolveActiveConfirmDialog('close')
}

watch(
  dialog,
  (nextDialog) => {
    if (nextDialog) {
      window.addEventListener('keydown', handleWindowKeyDown)
      void nextTick(() => {
        if (nextDialog.autofocus) {
          confirmBtnRef.value?.focus()
        } else {
          dialogRef.value?.focus()
        }
      })
    } else {
      window.removeEventListener('keydown', handleWindowKeyDown)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleWindowKeyDown)
})
</script>
