<template>
  <main class="profile-page">
    <section class="profile-shell">
      <header class="profile-header">
        <div class="identity">
          <div class="avatar-frame">
            <AvatarImage
              class="avatar-preview"
              :src="profileForm.avatar_url"
              :name="displayName"
              fallback="U"
            />
          </div>

          <div class="identity-text">
            <p class="eyebrow">个人设置</p>
            <h1>{{ displayName }}</h1>
            <p>{{ user?.account || '正在载入账号信息' }}</p>
          </div>
        </div>

        <button class="secondary-button" type="button" @click="goProfileHome">返回主页</button>
      </header>

      <p v-if="loading && !user" class="state-text">正在加载账号资料...</p>
      <div v-else-if="errorMessage" class="error-text error-row">
        <span>{{ errorMessage }}</span>
        <button class="secondary-button" type="button" @click="loadMe(true)">重试</button>
      </div>

      <template v-else-if="user">
        <div class="settings-layout">
          <SettingsSidebar
            :active-tab="activeTab"
            :user="user"
            @update:active-tab="handleTabChange"
          />

          <section class="settings-panel">
            <ProfileSettingsPanel
              v-if="activeTab === 'profile'"
              :nickname="profileForm.nickname"
              :gender="profileForm.gender"
              :birthday="profileForm.birthday"
              :birthday-incomplete="birthdayIncomplete"
              :avatar-url="profileForm.avatar_url"
              :display-name="displayName"
              :saving="savingProfile"
              :avatar-busy="avatarBusy"
              @update:nickname="profileForm.nickname = $event"
              @update:gender="profileForm.gender = $event"
              @update:birthday="profileForm.birthday = $event"
              @birthday-incomplete-change="birthdayIncomplete = $event"
              @avatar-file-selected="handleAvatarFileSelected"
              @remove-avatar="clearAvatar"
              @reset="resetProfileForm"
              @submit="saveProfile"
            />

            <SecuritySettingsPanel
              v-if="activeTab === 'security'"
              :password-current-password="passwordForm.current_password"
              :new-password="passwordForm.new_password"
              :confirm-password="passwordForm.confirm_password"
              :reset-current-password="resetSecurityForm.current_password"
              :password-reset-question="resetSecurityForm.password_reset_question"
              :password-reset-answer="resetSecurityForm.password_reset_answer"
              :saving-password="savingPassword"
              :saving-reset-security="savingResetSecurity"
              @update:password-current-password="passwordForm.current_password = $event"
              @update:new-password="passwordForm.new_password = $event"
              @update:confirm-password="passwordForm.confirm_password = $event"
              @update:reset-current-password="resetSecurityForm.current_password = $event"
              @update:password-reset-question="resetSecurityForm.password_reset_question = $event"
              @update:password-reset-answer="resetSecurityForm.password_reset_answer = $event"
              @clear-password="clearPasswordForm"
              @submit-password="submitPassword"
              @clear-reset-security="clearResetSecurityForm"
              @submit-reset-security="submitResetSecurity"
            />

            <DesktopSettingsPanel v-if="activeTab === 'desktop'" />

            <AiConfigSettingsPanel
              v-if="activeTab === 'ai-config'"
              ref="aiConfigPanelRef"
              @dirty-change="isAiConfigDirty = $event"
            />

            <UsageAnalyticsPanel
              v-if="activeTab === 'usage'"
              @navigate-ai-config="handleTabChange('ai-config')"
            />
          </section>
        </div>
      </template>
    </section>

    <AvatarCropDialog
      :model-value="avatarCropVisible"
      :file="avatarCropFile"
      :busy="avatarBusy"
      :auto-close="false"
      title="裁剪用户头像"
      @update:model-value="handleAvatarCropVisibleChange"
      @confirm="handleAvatarCropConfirm"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { confirmDialog, notify } from '@renderer/utils/uiFeedback'

import {
  changePassword,
  deleteCurrentUserAvatar,
  updatePasswordResetSecurity,
  updateCurrentUserProfile,
  uploadCurrentUserAvatar
} from '@renderer/services/authService'
import { ensureCurrentUser } from '@renderer/services/authSessionState'
import { cacheCurrentUser, getCachedCurrentUser } from '@renderer/services/authSessionStateStore'
import { expireSession } from '@renderer/services/sessionCoordinator'
import AvatarCropDialog from '@renderer/components/AvatarCropDialog.vue'
import AvatarImage from '@renderer/components/AvatarImage.vue'
import type { UserGender, UserMeResponse } from '@renderer/types/authServiceType'
import { getErrorMessage } from '@renderer/utils'
import {
  birthdayFieldError,
  passwordPolicyMessage,
  violatesPasswordPolicy
} from '@renderer/utils/authPolicy'
import AiConfigSettingsPanel from '@renderer/views/Profile/components/AiConfigSettingsPanel.vue'
import DesktopSettingsPanel from '@renderer/views/Profile/components/DesktopSettingsPanel.vue'
import ProfileSettingsPanel from '@renderer/views/Profile/components/ProfileSettingsPanel.vue'
import SecuritySettingsPanel from '@renderer/views/Profile/components/SecuritySettingsPanel.vue'
import SettingsSidebar, {
  type SettingsTab
} from '@renderer/views/Profile/components/SettingsSidebar.vue'
import UsageAnalyticsPanel from '@renderer/views/Profile/components/UsageAnalyticsPanel.vue'

const ALLOWED_TABS: readonly SettingsTab[] = [
  'profile',
  'security',
  'desktop',
  'ai-config',
  'usage'
]

const route = useRoute()
const router = useRouter()

function resolveTab(value: unknown): SettingsTab {
  if (typeof value === 'string' && ALLOWED_TABS.includes(value as SettingsTab)) {
    return value as SettingsTab
  }
  return 'profile'
}

const loading = ref(false)
const savingProfile = ref(false)
const savingPassword = ref(false)
const savingResetSecurity = ref(false)
const errorMessage = ref('')
const activeTab = ref<SettingsTab>(resolveTab(route.query.tab))
const user = ref<UserMeResponse | null>(getCachedCurrentUser())
const avatarBusy = ref(false)
const avatarCropVisible = ref(false)
const avatarCropFile = ref<File | null>(null)
const birthdayIncomplete = ref(false)
const isAiConfigDirty = ref(false)
const aiConfigPanelRef = ref<InstanceType<typeof AiConfigSettingsPanel> | null>(null)
let tabGuardInFlight = false

const profileForm = reactive({
  nickname: '',
  gender: '' as UserGender | '',
  birthday: '',
  avatar_url: ''
})

const passwordForm = reactive({
  current_password: '',
  new_password: '',
  confirm_password: ''
})

const resetSecurityForm = reactive({
  current_password: '',
  password_reset_question: '',
  password_reset_answer: ''
})

const displayName = computed(() => user.value?.nickname || user.value?.account || '应用设置')

const isProfileDirty = computed(() => {
  if (!user.value) return false
  return (
    profileForm.nickname.trim() !== (user.value.nickname || '').trim() ||
    profileForm.gender !== (user.value.gender || '') ||
    profileForm.birthday !== (user.value.birthday || '') ||
    birthdayIncomplete.value
  )
})

async function confirmDiscardAiConfigDraft(): Promise<boolean> {
  if (!isAiConfigDirty.value) return true
  if (tabGuardInFlight) return false
  tabGuardInFlight = true
  try {
    await confirmDialog(
      '当前槽位有尚未保存的修改（包含未提交的明文密钥输入）。切换标签页将清空未保存的密钥输入，确定继续吗？',
      '未保存的密钥配置',
      {
        confirmButtonText: '放弃并清空',
        cancelButtonText: '继续编辑',
        type: 'warning',
        confirmTone: 'danger'
      }
    )
    aiConfigPanelRef.value?.discardDraftAndClearSecrets()
    isAiConfigDirty.value = false
    return true
  } catch {
    return false
  } finally {
    tabGuardInFlight = false
  }
}

async function handleTabChange(nextTab: SettingsTab): Promise<void> {
  if (nextTab === activeTab.value) return
  if (activeTab.value === 'ai-config' && isAiConfigDirty.value) {
    const confirmed = await confirmDiscardAiConfigDraft()
    if (!confirmed) return
  }
  activeTab.value = nextTab
  if (route.query.tab !== nextTab) {
    await router.replace({ query: { ...route.query, tab: nextTab } })
  }
}

watch(
  () => route.query.tab,
  (tab) => {
    const resolved = resolveTab(tab)
    if (activeTab.value !== resolved) {
      activeTab.value = resolved
    }
  }
)

onBeforeRouteUpdate(async (to) => {
  const nextTab = resolveTab(to.query.tab)
  if (activeTab.value === 'ai-config' && nextTab !== 'ai-config' && isAiConfigDirty.value) {
    const confirmed = await confirmDiscardAiConfigDraft()
    if (!confirmed) return false
  }
  return true
})

onBeforeRouteLeave(async () => {
  if (activeTab.value === 'ai-config' && isAiConfigDirty.value) {
    const confirmed = await confirmDiscardAiConfigDraft()
    if (!confirmed) return false
  }
  if (!isProfileDirty.value || savingProfile.value) return true
  try {
    await confirmDialog('个人信息有尚未保存的修改，确定要离开当前页面吗？', '未保存的更改', {
      confirmButtonText: '放弃更改',
      cancelButtonText: '继续编辑',
      type: 'warning'
    })
    return true
  } catch {
    return false
  }
})

function goProfileHome(): void {
  void router.push({ name: 'profile-home' })
}

function rememberUser(nextUser: UserMeResponse): void {
  user.value = nextUser
  cacheCurrentUser(nextUser)
  syncProfileForm(nextUser)
}

function rememberUserAvatarOnly(nextUser: UserMeResponse): void {
  user.value = nextUser
  cacheCurrentUser(nextUser)
  profileForm.avatar_url = nextUser.avatar_url || ''
}

function syncProfileForm(nextUser: UserMeResponse): void {
  profileForm.nickname = nextUser.nickname || ''
  profileForm.gender = nextUser.gender || ''
  profileForm.birthday = nextUser.birthday || ''
  profileForm.avatar_url = nextUser.avatar_url || ''
  birthdayIncomplete.value = false
}

async function loadMe(force = false): Promise<void> {
  if (user.value && !force) {
    syncProfileForm(user.value)
    return
  }
  loading.value = true
  errorMessage.value = ''
  try {
    const data = await ensureCurrentUser({ force })
    user.value = data
    syncProfileForm(data)
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '加载账号资料失败')
  } finally {
    loading.value = false
  }
}

function resetProfileForm(): void {
  if (!user.value) return
  syncProfileForm(user.value)
}

function handleAvatarFileSelected(file: File): void {
  if (avatarBusy.value) return
  avatarCropFile.value = file
  avatarCropVisible.value = true
}

function handleAvatarCropVisibleChange(value: boolean): void {
  avatarCropVisible.value = value
  if (!value) {
    avatarCropFile.value = null
  }
}

async function handleAvatarCropConfirm(file: File): Promise<void> {
  avatarBusy.value = true
  try {
    const nextUser = await uploadCurrentUserAvatar(file)
    rememberUserAvatarOnly(nextUser)
    avatarCropVisible.value = false
    avatarCropFile.value = null
    notify.success('头像已上传')
  } catch (error) {
    notify.error(getErrorMessage(error, '上传头像失败'))
  } finally {
    avatarBusy.value = false
  }
}

async function clearAvatar(): Promise<void> {
  if (!user.value || avatarBusy.value) return

  avatarBusy.value = true
  try {
    const nextUser = await deleteCurrentUserAvatar()
    rememberUserAvatarOnly(nextUser)
    notify.success('头像已移除')
  } catch (error) {
    notify.error(getErrorMessage(error, '移除头像失败'))
  } finally {
    avatarBusy.value = false
  }
}

async function saveProfile(): Promise<void> {
  if (!user.value || savingProfile.value || avatarBusy.value) return

  if (birthdayIncomplete.value) {
    notify.error('请完整选择生日的年、月、日，或将三项全部留空')
    return
  }

  const birthdayError = birthdayFieldError(profileForm.birthday)
  if (birthdayError) {
    notify.error(birthdayError)
    return
  }

  savingProfile.value = true
  try {
    const nextUser = await updateCurrentUserProfile({
      nickname: profileForm.nickname.trim() || null,
      gender: profileForm.gender || null,
      birthday: profileForm.birthday || null
    })
    rememberUser(nextUser)
    notify.success('个人信息已保存')
  } catch (error) {
    notify.error(getErrorMessage(error, '保存个人信息失败'))
  } finally {
    savingProfile.value = false
  }
}

function clearPasswordForm(): void {
  passwordForm.current_password = ''
  passwordForm.new_password = ''
  passwordForm.confirm_password = ''
}

function clearResetSecurityForm(): void {
  resetSecurityForm.current_password = ''
  resetSecurityForm.password_reset_question = ''
  resetSecurityForm.password_reset_answer = ''
}

async function submitPassword(): Promise<void> {
  if (savingPassword.value) return

  if (
    !passwordForm.current_password ||
    !passwordForm.new_password ||
    !passwordForm.confirm_password
  ) {
    notify.error('请完整填写密码')
    return
  }

  if (passwordForm.new_password !== passwordForm.confirm_password) {
    notify.error('两次输入的新密码不一致')
    return
  }

  if (violatesPasswordPolicy(passwordForm.new_password)) {
    notify.error(passwordPolicyMessage('新密码'))
    return
  }

  savingPassword.value = true
  try {
    await changePassword({ ...passwordForm })
    clearPasswordForm()
    notify.success('密码已更新，请重新登录')
    await expireSession({ reason: 'logout' })
  } catch (error) {
    notify.error(getErrorMessage(error, '修改密码失败'))
  } finally {
    savingPassword.value = false
  }
}

async function submitResetSecurity(): Promise<void> {
  if (savingResetSecurity.value) return

  if (
    !resetSecurityForm.current_password ||
    !resetSecurityForm.password_reset_question.trim() ||
    !resetSecurityForm.password_reset_answer.trim()
  ) {
    notify.error('请完整填写密保设置')
    return
  }

  savingResetSecurity.value = true
  try {
    await updatePasswordResetSecurity({
      current_password: resetSecurityForm.current_password,
      password_reset_question: resetSecurityForm.password_reset_question.trim(),
      password_reset_answer: resetSecurityForm.password_reset_answer.trim()
    })
    clearResetSecurityForm()
    notify.success('密码找回密保已保存')
  } catch (error) {
    notify.error(getErrorMessage(error, '保存密保设置失败'))
  } finally {
    savingResetSecurity.value = false
  }
}

onMounted(() => {
  void loadMe()
})
</script>

<style scoped>
.profile-page {
  min-height: 100%;
  padding: 10px;
  box-sizing: border-box;
  color: var(--em-text);
}

.profile-shell {
  width: min(1120px, 100%);
  margin: 0 auto;
  display: grid;
  gap: 12px;
}

.profile-header {
  min-height: 152px;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  padding: 26px 28px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.14), transparent 42%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.15), transparent 48%), var(--em-panel);
  box-shadow: var(--em-shadow);
  box-sizing: border-box;
}

.identity {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
}

.avatar-frame {
  width: 82px;
  height: 82px;
  flex: 0 0 82px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  box-shadow: 0 16px 30px rgba(82, 119, 255, 0.14);
}

.avatar-preview {
  width: 72px;
  height: 72px;
  flex: 0 0 72px;
  border-radius: 7px;
  background: var(--em-accent-soft);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  color: var(--em-accent-strong);
  font-size: 28px;
  font-weight: 700;
}

.identity-text {
  min-width: 0;
}

.eyebrow {
  margin: 0 0 7px;
  color: var(--em-accent);
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0;
}

h1,
h2,
p,
dl {
  margin: 0;
}

h1 {
  color: var(--em-text);
  font-size: 32px;
  line-height: 1.2;
}

h2 {
  color: var(--em-text);
  font-size: 20px;
}

.identity-text p:last-child {
  margin-top: 8px;
  color: var(--em-muted);
  overflow-wrap: anywhere;
}

.settings-layout {
  display: grid;
  grid-template-columns: 286px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

.settings-panel,
.state-text,
.error-text {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  box-shadow: var(--em-shadow);
}

.settings-panel {
  min-width: 0;
  overflow: hidden;
}

.secondary-button {
  font: inherit;
  height: 38px;
  border-radius: 8px;
  border: 1px solid var(--em-border);
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
}

.secondary-button:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.secondary-button:disabled {
  cursor: not-allowed;
  opacity: 0.65;
}

.state-text,
.error-text {
  margin: 0;
  padding: 24px 28px;
}

.state-text {
  color: var(--em-muted);
}

.error-text {
  color: var(--em-danger);
  background: var(--em-danger-soft);
}

.error-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

@media (max-width: 900px) {
  .profile-header {
    align-items: flex-start;
    flex-direction: column;
  }

  .settings-layout {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 620px) {
  .profile-page {
    padding: 0;
  }

  .profile-header {
    padding: 22px;
  }

  .identity {
    align-items: flex-start;
  }

  .secondary-button {
    width: 100%;
  }
}
</style>
