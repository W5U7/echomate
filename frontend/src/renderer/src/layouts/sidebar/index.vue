<template>
  <aside class="sidebar-rail">
    <div class="rail-top">
      <router-link
        to="/dashboard"
        class="icon-btn"
        :class="{ active: isDashboardActive }"
        title="Chats"
      >
        <ChatDotRound class="icon" />
      </router-link>

      <router-link
        to="/contacts"
        class="icon-btn"
        :class="{ active: isContactsActive }"
        title="Contacts"
      >
        <User class="icon" />
      </router-link>

      <router-link
        to="/live2d"
        class="icon-btn"
        :class="{ active: isLive2DActive }"
        title="桌宠工作台"
      >
        <Monitor class="icon" />
      </router-link>
    </div>

    <div class="rail-bottom">
      <div ref="settingsMenuRef" class="settings-wrap">
        <button
          type="button"
          class="icon-btn"
          :class="{ active: isSettingsActive }"
          title="Settings"
          @click="toggleSettingsMenu"
        >
          <Setting class="icon" />
        </button>

        <div class="settings-dropdown" :class="{ visible: isSettingsMenuVisible }">
          <button class="dropdown-item" type="button" @click="goMyHome">我的主页</button>
          <button class="dropdown-item" type="button" :disabled="loggingOut" @click="handleLogout">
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
import { ChatDotRound, Monitor, Setting, User } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import { logout } from '@renderer/services/authService'
import { expireSession } from '@renderer/services/sessionCoordinator'
import { getErrorMessage } from '@renderer/utils'

const route = useRoute()
const router = useRouter()

const isDashboardActive = computed(() => route.name === 'dashboard')
const isContactsActive = computed(() => route.path.startsWith('/contacts'))
const isLive2DActive = computed(() => route.name === 'live2d-preview')
const isSettingsActive = computed(
  () => isSettingsMenuVisible.value || route.path.startsWith('/profile')
)

const loggingOut = ref(false)
const isSettingsMenuVisible = ref(false)
const settingsMenuRef = ref<HTMLElement | null>(null)

function toggleSettingsMenu(): void {
  isSettingsMenuVisible.value = !isSettingsMenuVisible.value
}

async function goMyHome(): Promise<void> {
  isSettingsMenuVisible.value = false
  await router.push({ name: 'profile-home' })
}

function handleOutsideClick(event: MouseEvent): void {
  if (!settingsMenuRef.value) return
  if (settingsMenuRef.value.contains(event.target as Node)) return
  isSettingsMenuVisible.value = false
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
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleOutsideClick)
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
  background: rgba(247, 247, 255, 0.92);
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
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #5d6470;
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
  background-color: rgba(255, 255, 255, 0.82);
  color: var(--em-text);
  transform: translateY(-1px);
}

.icon-btn.active {
  background-color: var(--em-accent);
  color: #ffffff;
  box-shadow: 0 10px 20px rgba(82, 119, 255, 0.24);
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
  min-width: 132px;
  background: #ffffff;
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
  cursor: pointer;
}

.dropdown-item:hover:not(:disabled) {
  background: var(--em-panel-soft);
}

.dropdown-item:last-child {
  color: var(--em-danger);
}

.dropdown-item:last-child:hover:not(:disabled) {
  background: #fff1f1;
}

.dropdown-item:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}
</style>
