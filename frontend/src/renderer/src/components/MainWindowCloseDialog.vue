<template>
  <Transition appear name="close-dialog-fade">
    <div v-if="visible" class="close-dialog-layer" @click.self="confirm('cancel')">
      <section
        class="close-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-dialog-title"
        tabindex="-1"
        @keydown.esc.prevent="confirm('cancel')"
      >
        <div class="dialog-header-row">
          <div class="dialog-mark" aria-hidden="true">
            <SwitchButton />
          </div>
          <button
            class="dialog-dismiss-btn"
            type="button"
            aria-label="取消关闭"
            title="取消 (Esc)"
            @click="confirm('cancel')"
          >
            <Close />
          </button>
        </div>

        <div class="dialog-copy">
          <p class="dialog-eyebrow">窗口关闭</p>
          <h2 id="close-dialog-title">让 EchoMate 继续待命吗？</h2>
          <p>
            最小化到托盘后，EchoMate
            会继续在后台运行。你可以随时从系统托盘恢复窗口，或在「桌面与应用」设置中修改关闭行为。
          </p>
        </div>

        <label class="remember-choice">
          <input v-model="rememberChoice" type="checkbox" />
          <span>记住我的选择</span>
        </label>

        <div class="dialog-actions">
          <button class="cancel-button" type="button" @click="confirm('cancel')">取消</button>
          <button
            ref="primaryButtonRef"
            class="tray-button"
            type="button"
            @click="confirm('minimize-to-tray')"
          >
            <Minus class="button-icon" />
            <span>最小化到托盘</span>
          </button>
          <button class="quit-button" type="button" @click="confirm('quit')">
            <Close class="button-icon" />
            <span>退出 EchoMate</span>
          </button>
        </div>
      </section>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Close, Minus, SwitchButton } from '@element-plus/icons-vue'
import type { MainWindowCloseDecision } from '@shared/electronIpcContract'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  confirm: [payload: { decision: MainWindowCloseDecision; remember: boolean }]
}>()

const rememberChoice = ref(false)
const primaryButtonRef = ref<HTMLButtonElement | null>(null)

function handleWindowKeyDown(event: KeyboardEvent): void {
  if (!props.visible) return
  if (event.key === 'Escape') {
    event.preventDefault()
    confirm('cancel')
  }
}

watch(
  () => props.visible,
  (nextVisible) => {
    if (nextVisible) {
      rememberChoice.value = false
      window.removeEventListener('keydown', handleWindowKeyDown)
      window.addEventListener('keydown', handleWindowKeyDown)
      void nextTick(() => {
        primaryButtonRef.value?.focus()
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

function confirm(decision: MainWindowCloseDecision): void {
  emit('confirm', {
    decision,
    remember: decision === 'cancel' ? false : rememberChoice.value
  })
  emit('update:visible', false)
}
</script>

<style scoped>
.close-dialog-layer {
  position: absolute;
  inset: 0;
  z-index: 2600;
  display: grid;
  place-items: center;
  padding: 24px;
  box-sizing: border-box;
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.14), transparent 44%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.14), transparent 48%), rgba(20, 24, 34, 0.32);
  backdrop-filter: blur(16px);
}

.close-dialog {
  width: min(480px, 100%);
  display: grid;
  gap: 18px;
  padding: 26px;
  border: 1px solid var(--em-border);
  border-radius: 12px;
  background: var(--em-panel);
  box-shadow: 0 24px 70px rgba(24, 31, 49, 0.26);
  box-sizing: border-box;
  outline: none;
}

.dialog-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.dialog-dismiss-btn {
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--em-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.dialog-dismiss-btn svg {
  width: 15px;
  height: 15px;
}

.dialog-dismiss-btn:hover {
  background: var(--em-panel-soft);
  color: var(--em-text);
}

.dialog-mark {
  width: 48px;
  height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  color: var(--em-accent-strong);
  background:
    linear-gradient(135deg, rgba(82, 119, 255, 0.14), rgba(255, 111, 174, 0.12)), var(--em-panel);
  border: 1px solid rgba(82, 119, 255, 0.2);
}

.dialog-mark svg {
  width: 23px;
  height: 23px;
}

.dialog-copy {
  display: grid;
  gap: 8px;
}

.dialog-eyebrow,
.dialog-copy h2,
.dialog-copy p {
  margin: 0;
}

.dialog-eyebrow {
  color: var(--em-accent);
  font-size: 12px;
  font-weight: 800;
}

.dialog-copy h2 {
  color: var(--em-text);
  font-size: 22px;
  line-height: 1.25;
}

.dialog-copy p {
  color: var(--em-muted);
  font-size: 14px;
  line-height: 1.7;
}

.remember-choice {
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--em-text-soft);
  font-size: 14px;
  user-select: none;
}

.remember-choice input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--em-accent);
}

.dialog-actions {
  display: grid;
  grid-template-columns: auto 1fr 1fr;
  gap: 10px;
}

.dialog-actions button {
  min-width: 0;
  height: 40px;
  border-radius: 8px;
  border: 1px solid transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 14px;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
}

.dialog-actions button:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.cancel-button {
  color: var(--em-text-soft);
  border-color: var(--em-border-strong);
  background: var(--em-panel);
}

.cancel-button:hover {
  background: var(--em-panel-soft);
  border-color: var(--em-accent);
  color: var(--em-accent-strong);
}

.button-icon {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
}

.tray-button {
  color: #ffffff;
  background: var(--em-accent);
}

.tray-button:hover {
  background: var(--em-accent-strong);
  transform: translateY(-1px);
}

.quit-button {
  color: var(--em-danger);
  border-color: var(--em-danger-border);
  background: var(--em-danger-soft);
}

.quit-button:hover {
  color: #ffffff;
  background: var(--em-danger);
  border-color: var(--em-danger);
  transform: translateY(-1px);
}

.close-dialog-fade-enter-active,
.close-dialog-fade-leave-active {
  transition: opacity 0.16s ease;
}

.close-dialog-fade-enter-active .close-dialog,
.close-dialog-fade-leave-active .close-dialog {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}

.close-dialog-fade-enter-from,
.close-dialog-fade-leave-to {
  opacity: 0;
}

.close-dialog-fade-enter-from .close-dialog,
.close-dialog-fade-leave-to .close-dialog {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}

@media (max-width: 520px) {
  .close-dialog-layer {
    padding: 14px;
  }

  .close-dialog {
    padding: 22px;
  }

  .dialog-actions {
    grid-template-columns: 1fr;
  }
}
</style>
