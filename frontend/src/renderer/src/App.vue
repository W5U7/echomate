<template>
  <Live2DPet v-if="isLive2DPetWindow" />
  <div v-else-if="isStartupWindow" class="startup-window-shell">
    <div class="startup-splash" aria-label="EchoMate starting">
      <div class="startup-mark">
        <img :src="startupIconUrl" alt="" />
      </div>
      <span class="startup-brand">EchoMate</span>
      <template v-if="startupFailed">
        <span class="startup-error">后端服务未连接</span>
        <div class="startup-actions">
          <button type="button" class="startup-primary-btn" @click="openServerSetupFromStartup">
            配置服务器
          </button>
          <button type="button" @click="completeStartup">重试</button>
          <button type="button" @click="handleStartupExit">退出</button>
        </div>
      </template>
    </div>
  </div>
  <div v-else class="main-window-shell" :class="{ 'is-maximized': windowMaximized }">
    <AppTitleBar :maximized="windowMaximized" />
    <div class="main-window-content">
      <div v-if="appBootError" class="boot-error-overlay" role="alert">
        <div class="boot-error-card">
          <span class="boot-error-kicker">连接异常</span>
          <h2>无法进入 EchoMate</h2>
          <p>{{ appBootError }}</p>
          <div class="boot-server-box">
            <span class="boot-server-label">当前后端地址：{{ currentApiOrigin }}</span>
            <ServerConnectionForm
              compact
              submit-label="保存并重连"
              @saved="handleServerOriginSaved"
            />
          </div>
          <div class="boot-error-actions">
            <button
              type="button"
              class="boot-retry-btn"
              :disabled="bootRetrying"
              @click="retryMainBoot"
            >
              {{ bootRetrying ? '正在重试...' : '重试连接' }}
            </button>
          </div>
        </div>
      </div>
      <RouterView v-else v-slot="{ Component }">
        <component :is="Component" />
      </RouterView>
    </div>
    <MainWindowCloseDialog
      v-if="closeDialogMounted"
      v-model:visible="closeDialogVisible"
      @confirm="handleMainWindowCloseConfirm"
    />
    <AppToastHost />
    <AppConfirmDialog />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'

import startupIconUrl from '@renderer/assets/startup-icon.webp'
import ServerConnectionForm from '@renderer/components/ServerConnectionForm.vue'
import { getApiOrigin } from '@renderer/config/runtime'
import { appBootError, clearAppBootError } from '@renderer/services/bootErrorState'
import { ensureBackendReady, resetBackendReadyState } from '@renderer/services/startupService'
import { applyThemeToDocument, chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import type { MainWindowCloseDecision } from '@shared/electronIpcContract'

type AppWindowMode = 'main' | 'startup' | 'live2d-pet'

const appWindowMode = resolveAppWindowMode()
const isStartupWindow = appWindowMode === 'startup'
const isLive2DPetWindow = appWindowMode === 'live2d-pet'
const isMainWindow = appWindowMode === 'main'
const Live2DPet = defineAsyncComponent(() => import('@renderer/views/Live2DPet/index.vue'))
const AppTitleBar = defineAsyncComponent(() => import('@renderer/components/AppTitleBar.vue'))
const MainWindowCloseDialog = defineAsyncComponent(
  () => import('@renderer/components/MainWindowCloseDialog.vue')
)
const AppToastHost = defineAsyncComponent(() => import('@renderer/components/AppToastHost.vue'))
const AppConfirmDialog = defineAsyncComponent(
  () => import('@renderer/components/AppConfirmDialog.vue')
)
const closeDialogMounted = ref(false)
const closeDialogVisible = ref(false)
const windowMaximized = ref(false)
const startupFailed = ref(false)
const startupLoading = ref(false)
const bootRetrying = ref(false)
const pendingCloseRequestId = ref<number | null>(null)
const currentApiOrigin = computed(() => getApiOrigin())
let cleanupMainWindowCloseRequest: (() => void) | null = null
let cleanupMainWindowStateChanged: (() => void) | null = null
let cleanupAuthSessionEnded: (() => void) | null = null
let cleanupThemeMediaListener: (() => void) | null = null
let unmounted = false

if (isMainWindow || isStartupWindow) {
  applyThemeToDocument(chatWorkspaceStore.state.themeMode)
}

onMounted(() => {
  document.documentElement.dataset.window = appWindowMode

  if (isStartupWindow) {
    void completeStartup()
    return
  }

  if (isMainWindow) {
    const mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (mediaQuery) {
      const handleSystemThemeChange = (): void => {
        if (chatWorkspaceStore.state.themeMode === 'system') {
          applyThemeToDocument('system')
        }
      }
      mediaQuery.addEventListener('change', handleSystemThemeChange)
      cleanupThemeMediaListener = () =>
        mediaQuery.removeEventListener('change', handleSystemThemeChange)
    }

    void window.api.mainWindow
      .getState()
      .then((state) => {
        windowMaximized.value = state.maximized
      })
      .catch(() => undefined)
    cleanupMainWindowStateChanged = window.api.mainWindow.onStateChanged((state) => {
      windowMaximized.value = state.maximized
    })
    cleanupMainWindowCloseRequest = window.api.mainWindow.onCloseRequested((requestId) => {
      void window.api.mainWindow.ackCloseRequest(requestId)
      pendingCloseRequestId.value = requestId
      closeDialogMounted.value = true
      closeDialogVisible.value = true
    })
    void import('@renderer/services/sessionCoordinator').then(({ expireSession }) => {
      if (unmounted) return
      cleanupAuthSessionEnded =
        window.api.auth?.onSessionEnded(() => {
          void expireSession({ reason: 'expired', notifyMain: false })
        }) ?? null
    })
  }
})

onBeforeUnmount(() => {
  unmounted = true
  cleanupMainWindowCloseRequest?.()
  cleanupMainWindowStateChanged?.()
  cleanupAuthSessionEnded?.()
  cleanupThemeMediaListener?.()
  delete document.documentElement.dataset.window
})

function resolveAppWindowMode(): AppWindowMode {
  const mode = new URLSearchParams(window.location.search).get('window')
  if (mode === 'startup' || mode === 'live2d-pet') return mode
  return 'main'
}

async function completeStartup(): Promise<void> {
  if (startupLoading.value) return
  startupLoading.value = true
  startupFailed.value = false
  try {
    await ensureBackendReady()
    await window.api.mainWindow.completeStartup()
  } catch {
    startupFailed.value = true
  } finally {
    startupLoading.value = false
  }
}

async function openServerSetupFromStartup(): Promise<void> {
  await window.api.mainWindow.completeStartup()
}

function handleStartupExit(): void {
  window.close()
}

async function handleServerOriginSaved(): Promise<void> {
  resetBackendReadyState()
  await retryMainBoot()
}

async function retryMainBoot(): Promise<void> {
  if (bootRetrying.value) return
  bootRetrying.value = true
  try {
    resetBackendReadyState()
    clearAppBootError()
    const { default: router } = await import('@renderer/router')
    await router.replace(router.currentRoute.value.fullPath || '/dashboard')
  } finally {
    bootRetrying.value = false
  }
}

async function handleMainWindowCloseConfirm(payload: {
  decision: MainWindowCloseDecision
  remember: boolean
}): Promise<void> {
  const requestId = pendingCloseRequestId.value
  if (!requestId) return

  pendingCloseRequestId.value = null
  closeDialogVisible.value = false
  const result = await window.api.mainWindow.resolveCloseRequest({
    requestId,
    decision: payload.decision,
    remember: payload.remember
  })

  if (!result.accepted) {
    console.warn('[Main window] close request was not accepted')
  }
}
</script>

<style>
html,
body,
#app {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
}

body {
  background-color: var(--em-bg);
  color: var(--em-text);
  font-size: 14px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  font-family:
    'Inter',
    'PingFang SC',
    'Microsoft YaHei UI',
    'Hiragino Sans GB',
    'Noto Sans SC',
    ui-sans-serif,
    system-ui,
    -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    sans-serif;
}

html[data-window='main'],
html[data-window='main'] body,
html[data-window='main'] #app {
  overflow: hidden;
  background: transparent;
}

.main-window-shell {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  border-radius: var(--app-window-radius);
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.08), transparent 36%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.1), transparent 46%), var(--em-bg);
  box-shadow: inset 0 0 0 1px var(--em-border);
  overflow: hidden;
}

.main-window-shell.is-maximized {
  border-radius: 0;
  box-shadow: none;
}

.main-window-content {
  flex: 1;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}

.main-window-content > * {
  min-height: 100%;
}

.boot-error-overlay {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: safe center;
  padding: calc(var(--app-titlebar-height) + 24px) 24px 24px;
  box-sizing: border-box;
  overflow-x: hidden;
  overflow-y: auto;
}

.boot-error-card {
  width: min(480px, 100%);
  padding: 24px;
  border-radius: 12px;
  border: 1px solid var(--em-danger-border);
  background: var(--em-panel);
  box-shadow: var(--em-shadow);
  display: grid;
  gap: 10px;
}

.boot-server-box {
  margin-top: 4px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  display: grid;
  gap: 8px;
}

.boot-server-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--em-text-soft);
  word-break: break-all;
}

.boot-error-kicker {
  color: var(--em-danger);
  font-size: 12px;
  font-weight: 800;
}

.boot-error-card h2,
.boot-error-card p {
  margin: 0;
}

.boot-error-card h2 {
  font-size: 20px;
  color: var(--em-text);
}

.boot-error-card p {
  font-size: 13px;
  line-height: 1.6;
  color: var(--em-muted);
}

.boot-error-actions {
  margin-top: 6px;
  display: flex;
  justify-content: flex-end;
}

.boot-retry-btn {
  height: 36px;
  padding: 0 16px;
  border: 0;
  border-radius: 8px;
  background: var(--em-accent);
  color: #ffffff;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.boot-retry-btn:hover:not(:disabled) {
  background: var(--em-accent-hover);
}

.boot-retry-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

html[data-window='startup'],
html[data-window='startup'] body,
html[data-window='startup'] #app,
html[data-window='live2d-pet'],
html[data-window='live2d-pet'] body,
html[data-window='live2d-pet'] #app {
  overflow: hidden;
  background: transparent;
}

.startup-window-shell {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  background: transparent;
  text-align: center;
  overflow: hidden;
}

.startup-splash {
  display: grid;
  justify-items: center;
  gap: 14px;
  padding: 10px;
}

.startup-mark {
  width: 84px;
  height: 84px;
  border-radius: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  box-shadow: var(--em-shadow-md);
  overflow: hidden;
  animation: startup-mark-breathe 1.8s ease-in-out infinite;
}

.startup-mark img {
  width: 80px;
  height: 80px;
  display: block;
  object-fit: cover;
}

.startup-brand {
  color: var(--em-accent);
  font-size: 14px;
  font-weight: 800;
  letter-spacing: 0;
  text-shadow: 0 8px 24px rgba(82, 119, 255, 0.24);
  animation: startup-brand-breathe 1.8s ease-in-out infinite;
}

.startup-error {
  color: var(--em-danger);
  font-size: 12px;
}

.startup-actions {
  display: flex;
  gap: 8px;
}

.startup-actions button {
  border: 1px solid var(--em-border-strong);
  border-radius: 6px;
  background: var(--em-panel);
  color: var(--em-text);
  padding: 5px 10px;
  font-size: 12px;
  cursor: pointer;
}

.startup-actions .startup-primary-btn {
  border-color: var(--em-accent);
  background: var(--em-accent);
  color: #ffffff;
}

@keyframes startup-mark-breathe {
  0%,
  100% {
    transform: translateY(0) scale(1);
  }

  50% {
    transform: translateY(-3px) scale(1.03);
  }
}

@keyframes startup-brand-breathe {
  0%,
  100% {
    opacity: 0.72;
  }

  50% {
    opacity: 1;
  }
}

#app {
  min-height: 100%;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
    transition-duration: 0.01ms !important;
  }
}
</style>
