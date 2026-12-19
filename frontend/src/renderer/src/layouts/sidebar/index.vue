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

      <button
        type="button"
        class="icon-btn"
        :class="{ active: isSettingsActive }"
        :aria-current="isSettingsActive ? 'page' : undefined"
        title="设置"
        aria-label="设置"
        @click="goSettings"
      >
        <Setting class="icon" />
      </button>

      <div class="rail-divider" aria-hidden="true"></div>

      <div ref="accountMenuRef" class="account-wrap">
        <button
          type="button"
          class="avatar-trigger-btn"
          :class="{ open: isAccountMenuVisible }"
          :title="accountDisplayName"
          aria-label="账号菜单"
          aria-haspopup="menu"
          :aria-expanded="isAccountMenuVisible"
          @click="toggleAccountMenu"
        >
          <AvatarImage
            class="rail-avatar"
            :src="currentUser?.avatar_url"
            :name="accountDisplayName"
            fallback="U"
          />
        </button>

        <div
          class="account-popover"
          :class="{ visible: isAccountMenuVisible }"
          role="menu"
          aria-label="账号菜单"
        >
          <div class="account-header">
            <AvatarImage
              class="popover-avatar"
              :src="currentUser?.avatar_url"
              :name="accountDisplayName"
              fallback="U"
            />
            <div class="account-copy">
              <strong class="account-name">{{ accountDisplayName }}</strong>
              <div v-if="accountHandle || accountAstro" class="account-sub">
                <span v-if="accountHandle" class="account-handle">{{ accountHandle }}</span>
                <span v-if="accountAstro" class="account-zodiac">
                  <WesternZodiacGlyph class="zodiac-icon" :sign="accountAstro.sun_sign" />
                  <span>{{ accountAstro.sun_sign_label }}</span>
                </span>
              </div>
            </div>
          </div>

          <div class="dropdown-divider" role="separator"></div>

          <button
            class="dropdown-item"
            type="button"
            role="menuitem"
            @click="goSettingsTab('profile')"
          >
            <User class="dropdown-icon" />
            <span>个人资料</span>
          </button>
          <button
            class="dropdown-item"
            type="button"
            role="menuitem"
            @click="goSettingsTab('usage')"
          >
            <TrendCharts class="dropdown-icon" />
            <span>用量统计</span>
          </button>

          <div class="dropdown-divider" role="separator"></div>

          <button
            class="dropdown-item danger"
            type="button"
            role="menuitem"
            :disabled="loggingOut"
            @click="handleLogout"
          >
            <SwitchButton class="dropdown-icon" />
            <span>{{ loggingOut ? '正在退出...' : '退出登录' }}</span>
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ChatDotRound,
  Hide,
  Monitor,
  Setting,
  SwitchButton,
  TrendCharts,
  User,
  View
} from '@element-plus/icons-vue'
import AvatarImage from '@renderer/components/AvatarImage.vue'
import { notify } from '@renderer/utils/uiFeedback'
import { logout } from '@renderer/services/authService'
import { ensureCurrentUser } from '@renderer/services/authSessionState'
import { getCachedCurrentUser } from '@renderer/services/authSessionStateStore'
import { expireSession } from '@renderer/services/sessionCoordinator'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import { getErrorMessage } from '@renderer/utils'
import { confirmLogout, notifyFarewell } from '@renderer/utils/companionFeedback'
import WesternZodiacGlyph from '@renderer/views/Profile/components/WesternZodiacGlyph.vue'
import type { SettingsTab } from '@renderer/views/Profile/components/SettingsSidebar.vue'

const route = useRoute()
const router = useRouter()

const isDashboardActive = computed(() => route.name === 'dashboard')
const isContactsActive = computed(() => route.path.startsWith('/contacts'))
const isLive2DActive = computed(() => route.name === 'live2d-preview')
const isSettingsActive = computed(() => route.name === 'profile-settings')
const totalUnreadCount = computed(() => chatWorkspaceStore.totalUnreadCount.value)
const screenObservationPaused = computed(
  () => chatWorkspaceStore.state.petState.screenObservationPaused
)

const currentUser = computed(() => getCachedCurrentUser())
const accountDisplayName = computed(
  () => currentUser.value?.nickname?.trim() || currentUser.value?.account?.trim() || '账号'
)
const accountHandle = computed(() => {
  const account = currentUser.value?.account?.trim()
  if (!account || account === accountDisplayName.value) return null
  return `@${account}`
})
const accountAstro = computed(() => currentUser.value?.astro ?? null)

const loggingOut = ref(false)
const togglingObservation = ref(false)
const isAccountMenuVisible = ref(false)
const accountMenuRef = ref<HTMLElement | null>(null)

function toggleAccountMenu(): void {
  isAccountMenuVisible.value = !isAccountMenuVisible.value
}

watch(
  () => route.fullPath,
  () => {
    isAccountMenuVisible.value = false
  }
)

async function goSettings(): Promise<void> {
  isAccountMenuVisible.value = false
  if (route.name === 'profile-settings') return
  await router.push({ name: 'profile-settings', query: { tab: 'desktop' } })
}

async function goSettingsTab(tab: SettingsTab): Promise<void> {
  isAccountMenuVisible.value = false
  await router.push({ name: 'profile-settings', query: { tab } })
}

async function toggleScreenObservationPaused(): Promise<void> {
  if (togglingObservation.value) return
  togglingObservation.value = true
  const nextPaused = !screenObservationPaused.value
  try {
    const result = await window.api.screenObservation.setPaused(nextPaused)
    chatWorkspaceStore.setScreenObservationPausedLocal(result)
    notify.success(result ? '已全局暂停屏幕观察' : '已恢复屏幕观察')
  } catch (error) {
    notify.error(getErrorMessage(error, '切换屏幕观察状态失败'))
  } finally {
    togglingObservation.value = false
  }
}

function handleOutsideClick(event: MouseEvent): void {
  if (!accountMenuRef.value) return
  if (accountMenuRef.value.contains(event.target as Node)) return
  isAccountMenuVisible.value = false
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && isAccountMenuVisible.value) {
    isAccountMenuVisible.value = false
  }
}

async function handleLogout(): Promise<void> {
  if (loggingOut.value) return
  isAccountMenuVisible.value = false

  const confirmed = await confirmLogout()
  if (!confirmed) return

  loggingOut.value = true
  const userBeforeLogout = getCachedCurrentUser()
  let logoutWarned = false
  try {
    try {
      await logout()
    } catch (error) {
      logoutWarned = true
      notify.warning(`${getErrorMessage(error, '退出登录请求失败')}，已清除本地登录状态`)
    }
    await expireSession({ reason: 'logout' })
    if (!logoutWarned) {
      notifyFarewell(userBeforeLogout)
    }
  } finally {
    loggingOut.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', handleOutsideClick)
  document.addEventListener('keydown', handleKeyDown)
  if (!getCachedCurrentUser()) {
    void ensureCurrentUser().catch(() => undefined)
  }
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

.icon-btn:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.icon-btn.active {
  background-color: var(--em-accent);
  color: #ffffff;
  box-shadow: 0 10px 20px rgba(82, 119, 255, 0.24);
}

.icon-btn.active:focus-visible {
  outline: 2px solid var(--em-accent-strong);
  outline-offset: 2px;
}

.icon-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.privacy-btn.paused {
  background-color: var(--em-warning-soft);
  color: var(--em-warning);
}

.privacy-dot {
  position: absolute;
  right: 5px;
  bottom: 5px;
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--em-success);
  border: 1.5px solid var(--em-panel-soft);
}

.privacy-dot.paused {
  background: var(--em-warning);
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

.rail-divider {
  width: 24px;
  height: 1px;
  margin: 2px 0;
  background: var(--em-border);
}

.account-wrap {
  position: relative;
}

.avatar-trigger-btn {
  width: 38px;
  height: 38px;
  padding: 0;
  border: 1.5px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-panel);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: pointer;
  -webkit-app-region: no-drag;
  app-region: no-drag;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.avatar-trigger-btn:hover {
  border-color: color-mix(in srgb, var(--em-accent) 48%, var(--em-border));
  transform: translateY(-1px);
}

.avatar-trigger-btn.open {
  border-color: var(--em-accent);
  box-shadow: var(--em-focus-ring);
}

.avatar-trigger-btn:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.rail-avatar {
  width: 100%;
  height: 100%;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 14px;
  font-weight: 800;
}

.account-popover {
  position: absolute;
  left: calc(100% + 25px);
  bottom: 0;
  width: 232px;
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  box-shadow: var(--em-shadow-md);
  padding: 6px;
  opacity: 0;
  visibility: hidden;
  transform: translateY(6px) scale(0.98);
  transform-origin: left bottom;
  transition:
    opacity var(--em-duration-fast) ease,
    transform var(--em-duration-normal) var(--em-ease-out),
    visibility var(--em-duration-fast) ease;
  z-index: 200;
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.account-popover.visible {
  opacity: 1;
  visibility: visible;
  transform: translateY(0) scale(1);
}

.account-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px 9px;
  min-width: 0;
}

.popover-avatar {
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  border-radius: 10px;
  border: 1px solid var(--em-border);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 14px;
  font-weight: 800;
}

.account-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.account-name {
  color: var(--em-text);
  font-size: 13.5px;
  font-weight: 700;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-sub {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  color: var(--em-muted);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
}

.account-handle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 110px;
}

.account-zodiac {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--em-accent-strong);
  font-weight: 600;
}

.zodiac-icon {
  width: 11px;
  height: 11px;
  flex-shrink: 0;
}

.dropdown-item {
  width: 100%;
  border: 0;
  border-radius: 8px;
  background: transparent;
  padding: 8px 10px;
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--em-text-soft);
  text-align: left;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;
}

.dropdown-icon {
  width: 15px;
  height: 15px;
  flex: 0 0 15px;
  opacity: 0.85;
}

.dropdown-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--em-border);
}

.dropdown-item:hover:not(:disabled) {
  background: var(--em-panel-soft);
  color: var(--em-text);
}

.dropdown-item:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: -2px;
  background: var(--em-panel-soft);
  color: var(--em-text);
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
