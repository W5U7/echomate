<template>
  <header
    class="app-titlebar"
    :class="{
      'has-window-controls': showWindowControls,
      'is-maximized': isMaximized,
      'is-darwin': isMacPlatform
    }"
    aria-label="窗口拖拽区"
  >
    <div class="titlebar-safe-area"></div>
    <div v-if="showWindowControls" class="titlebar-window-controls">
      <button
        class="window-control"
        type="button"
        title="最小化"
        aria-label="最小化"
        @click="minimizeWindow"
      >
        <Minus />
      </button>
      <button
        class="window-control"
        type="button"
        :title="isMaximized ? '还原' : '最大化'"
        :aria-label="isMaximized ? '还原' : '最大化'"
        @click="toggleMaximizeWindow"
      >
        <CopyDocument v-if="isMaximized" />
        <FullScreen v-else />
      </button>
      <button
        class="window-control close-control"
        type="button"
        title="关闭"
        aria-label="关闭"
        @click="closeWindow"
      >
        <Close />
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Close, CopyDocument, FullScreen, Minus } from '@element-plus/icons-vue'

const props = defineProps<{
  maximized?: boolean
}>()

const showWindowControls = window.api.platform === 'win32'
const isMacPlatform = window.api.platform === 'darwin'
const localMaximized = ref(false)
const isMaximized = computed(() =>
  props.maximized !== undefined ? props.maximized : localMaximized.value
)
let cleanupWindowStateListener: (() => void) | null = null

onMounted(() => {
  if (!showWindowControls || props.maximized !== undefined) return

  void window.api.mainWindow.getState().then((state) => {
    localMaximized.value = state.maximized
  })
  cleanupWindowStateListener = window.api.mainWindow.onStateChanged((state) => {
    localMaximized.value = state.maximized
  })
})

onBeforeUnmount(() => {
  cleanupWindowStateListener?.()
})

function minimizeWindow(): void {
  void window.api.mainWindow.minimize()
}

function toggleMaximizeWindow(): void {
  void window.api.mainWindow.toggleMaximize()
}

function closeWindow(): void {
  void window.api.mainWindow.close()
}
</script>

<style scoped>
.app-titlebar {
  height: var(--app-titlebar-height);
  min-height: var(--app-titlebar-height);
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 80;
  background: transparent;
  pointer-events: none;
  user-select: none;
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.app-titlebar.has-window-controls {
  display: flex;
}

.titlebar-safe-area {
  width: env(titlebar-area-width, calc(100% - 138px));
  height: 100%;
  margin-left: env(titlebar-area-x, 0px);
  display: flex;
  align-items: center;
  padding: 0 16px;
  box-sizing: border-box;
  pointer-events: auto;
  -webkit-app-region: drag;
  app-region: drag;
}

.app-titlebar.is-darwin .titlebar-safe-area {
  width: 100%;
  margin-left: 0;
  padding-left: 78px;
}

.app-titlebar.has-window-controls .titlebar-safe-area {
  width: calc(100% - 138px);
  flex: 1 1 auto;
}

.titlebar-window-controls {
  width: 138px;
  height: var(--app-titlebar-height);
  margin-left: auto;
  display: grid;
  grid-template-columns: repeat(3, 46px);
  pointer-events: auto;
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.window-control {
  width: 46px;
  height: var(--app-titlebar-height);
  border: 0;
  border-radius: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #182033;
  background: transparent;
  padding: 0;
  cursor: default;
  outline: none;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.window-control:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: -2px;
}

.window-control svg {
  width: 13px;
  height: 13px;
}

.window-control:hover {
  background: rgba(20, 27, 45, 0.08);
}

.window-control:active {
  background: rgba(20, 27, 45, 0.14);
}

.close-control {
  border-top-right-radius: var(--app-window-radius);
}

.app-titlebar.is-maximized .close-control {
  border-top-right-radius: 0;
}

.close-control:hover {
  color: #ffffff;
  background: #e81123;
}

.close-control:active {
  color: #ffffff;
  background: #c50f1f;
}
</style>
