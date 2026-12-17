<template>
  <aside class="sidebar-rail">
    <div class="rail-top">
      <router-link
        to="/dashboard"
        class="icon-btn"
        :class="{ active: isDashboardActive }"
        title="对话"
        aria-label="对话"
      >
        <ChatDotRound class="icon" />
        <span v-if="totalUnreadCount > 0" class="rail-badge">
          {{ totalUnreadCount > 99 ? '99+' : totalUnreadCount }}
        </span>
      </router-link>

      <router-link
        to="/contacts"
        class="icon-btn"
        :class="{ active: isContactsActive }"
        title="伙伴管理"
        aria-label="伙伴管理"
      >
        <User class="icon" />
      </router-link>

      <router-link
        to="/live2d"
        class="icon-btn"
        :class="{ active: isLive2DActive }"
        title="桌宠工作台"
        aria-label="桌宠工作台"
      >
        <Monitor class="icon" />
      </router-link>
    </div>

    <div class="rail-bottom">
      <button
        type="button"
        class="icon-btn privacy-btn"
        :class="{ paused: screenObservationPaused }"
        :disabled="togglingObservation"
        :title="
          screenObservationPaused
            ? '屏幕观察已全局暂停（点击恢复）'
            : '屏幕观察隐私开关（点击立即暂停全部截图）'
        "
        :aria-label="screenObservationPaused ? '恢复屏幕观察' : '暂停屏幕观察'"
        @click="toggleScreenObservationPaused"
      >
        <Hide v-if="screenObservationPaused" class="icon" />
        <View v-else class="icon" />
        <span class="privacy-dot" :class="{ paused: screenObservationPaused }"></span>
      </button>

      <div ref="settingsMenuRef" class="settings-wrap">
        <button
          type="button"
          class="icon-btn"
          :class="{ active: isSettingsActive }"
          title="应用设置"
          aria-label="应用设置"
          aria-haspopup="menu"
          :aria-expanded="isSettingsMenuVisible"
          @click="toggleSettingsMenu"
        >
          <Setting class="icon" />
        </button>

        <div
          class="settings-dropdown"
          :class="{ visible: isSettingsMenuVisible }"
          role="menu"
          aria-label="应用设置菜单"
        >
          <button class="dropdown-item" type="button" role="menuitem" @click="goAppSettings">
            应用设置
          </button>
          <button class="dropdown-item" type="button" role="menuitem" @click="goMyHome">
            我的主页
          </button>
          <button
            class="dropdown-item danger"
            type="button"
            role="menuitem"
            :disabled="loggingOut"
            @click="handleLogout"
          >
            {{ loggingOut ? '正在退出登录...' : '退出登录' }}
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChatDotRound, Hide, Monitor, Setting, User, View } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import { logout } from '@renderer/services/authService'
import { expireSession } from '@renderer/services/sessionCoordinator'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import { getErrorMessage } from '@renderer/utils'

const route = useRoute()
const router = useRouter()

const isDashboardActive = computed(() => route.name === 'dashboard')
const isContactsActive = computed(() => route.path.startsWith('/contacts'))
const isLive2DActive = computed(() => route.name === 'live2d-preview')
const isSettingsActive = computed(
  () => isSettingsMenuVisible.value || route.path.startsWith('/profile')
)
const totalUnreadCount = computed(() => chatWorkspaceStore.totalUnreadCount.value)
const screenObservationPaused = computed(
  () => chatWorkspaceStore.state.petState.screenObservationPaused
)

const loggingOut = ref(false)
const togglingObservation = ref(false)
const isSettingsMenuVisible = ref(false)
const settingsMenuRef = ref<HTMLElement | null>(null)

function toggleSettingsMenu(): void {
  isSettingsMenuVisible.value = !isSettingsMenuVisible.value
}

async function goAppSettings(): Promise<void> {
  isSettingsMenuVisible.value = false
  await router.push({ name: 'profile-settings', query: { tab: 'desktop' } })
}

async function goMyHome(): Promise<void> {
  isSettingsMenuVisible.value = false
  await router.push({ name: 'profile-home' })
}

async function toggleScreenObservationPaused(): Promise<void> {
  if (togglingObservation.value) return
  togglingObservation.value = true
  const nextPaused = !screenObservationPaused.value
  try {
    const result = await window.api.screenObservation.setPaused(nextPaused)
    chatWorkspaceStore.setScreenObservationPausedLocal(result)
    ElMessage.success(result ? '已全局暂停屏幕观察' : '已恢复屏幕观察')
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '切换屏幕观察状态失败'))
  } finally {
    togglingObservation.value = false
  }
}

function handleOutsideClick(event: MouseEvent): void {
  if (!settingsMenuRef.value) return
  if (settingsMenuRef.value.contains(event.target as Node)) return
  isSettingsMenuVisible.value = false
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && isSettingsMenuVisible.value) {
    isSettingsMenuVisible.value = false
  }
}

async function handleLogout(): Promise<void> {
  if (loggingOut.value) return

  loggingOut.value = true
  try {
    try {
      await logout()
    } catch (error) {
      ElMessage.warning(`${getErrorMessage(error, '退出登录请求失败')}，已清除本地登录状态`)
    }
    isSettingsMenuVisible.value = false
    await expireSession({ reason: 'logout' })
  } finally {
    loggingOut.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', handleOutsideClick)
  document.addEventListener('keydown', handleKeyDown)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleOutsideClick)
  document.removeEventListener('keydown', handleKeyDown)
})
</script>

<style scoped>
.sidebar-rail {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: center;
  width: 72px;
  min-width: 72px;
  padding: calc(var(--app-titlebar-height) + 14px) 0 14px;
  background: var(--em-panel-soft);
  border-right: 1px solid var(--em-border);
  box-sizing: border-box;
  user-select: none;
  -webkit-app-region: drag;
  app-region: drag;
}

.rail-top,
.rail-bottom {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.icon-btn {
  position: relative;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--em-muted);
  background: transparent;
  text-decoration: none;
  cursor: pointer;
  -webkit-app-region: no-drag;
  app-region: no-drag;
  transition:
    background-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
}

.icon-btn:hover {
  background-color: var(--em-panel);
  color: var(--em-text);
  transform: translateY(-1px);
}

.icon-btn.active {
  background-color: var(--em-accent);
  color: #ffffff;
  box-shadow: 0 10px 20px rgba(82, 119, 255, 0.24);
}

.icon-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.privacy-btn.paused {
  background-color: rgba(217, 130, 43, 0.14);
  color: #9b5a17;
}

.privacy-dot {
  position: absolute;
  right: 5px;
  bottom: 5px;
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #2f9e44;
  border: 1.5px solid var(--em-panel-soft);
}

.privacy-dot.paused {
  background: #d9822b;
}

.rail-badge {
  position: absolute;
  top: -3px;
  right: -5px;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--em-pink-strong);
  color: #ffffff;
  font-size: 10px;
  font-weight: 800;
  line-height: 17px;
  text-align: center;
  box-sizing: border-box;
  box-shadow: 0 2px 6px rgba(217, 79, 146, 0.35);
}

.icon {
  width: 19px;
  height: 19px;
}

.settings-wrap {
  position: relative;
}

.settings-dropdown {
  position: absolute;
  left: calc(100% + 10px);
  bottom: calc(100% - 4px);
  min-width: 138px;
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  border-radius: 8px;
  box-shadow: var(--em-shadow);
  padding: 8px;
  opacity: 0;
  visibility: hidden;
  transform: translateY(6px);
  transition: 0.16s ease;
  z-index: 200;
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.settings-dropdown.visible {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
}

.dropdown-item {
  width: 100%;
  border: 0;
  border-radius: 6px;
  background: transparent;
  padding: 8px 10px;
  color: var(--em-text-soft);
  text-align: left;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.dropdown-item:hover:not(:disabled) {
  background: var(--em-panel-soft);
}

.dropdown-item.danger {
  color: var(--em-danger);
}

.dropdown-item.danger:hover:not(:disabled) {
  background: var(--em-danger-soft);
}

.dropdown-item:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}
</style>
