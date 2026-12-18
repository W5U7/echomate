<template>
  <main class="profile-home-page">
    <section class="profile-home-shell">
      <p v-if="loading && !user" class="state-text">正在加载账号资料...</p>
      <p v-else-if="errorMessage" class="error-text">{{ errorMessage }}</p>

      <template v-else-if="user">
        <ProfileIdentityCard :user="user" :display-name="displayName" />

        <section class="account-strip" aria-label="账号概览">
          <div class="strip-item">
            <span>账号</span>
            <strong>{{ user.account }}</strong>
          </div>
          <div class="strip-item">
            <span>创建时间</span>
            <strong>{{ formatDate(user.created_at) }}</strong>
          </div>
          <div class="strip-item">
            <span>最近登录</span>
            <strong>{{ formatDate(user.last_login_at) }}</strong>
          </div>
        </section>

        <section class="profile-grid">
          <article class="profile-panel">
            <header class="panel-header">
              <h2>账号资料</h2>
            </header>
            <dl class="info-list">
              <div>
                <dt>昵称</dt>
                <dd>{{ user.nickname || '-' }}</dd>
              </div>
              <div>
                <dt>性别</dt>
                <dd>{{ userGenderLabel(user.gender) }}</dd>
              </div>
              <div>
                <dt>生日</dt>
                <dd>{{ formatBirthday(user.birthday) }}</dd>
              </div>
            </dl>
          </article>

          <article class="profile-panel action-panel">
            <header class="panel-header">
              <h2>常用入口</h2>
              <p>直接进入当前最常用的工作区。</p>
            </header>
            <div class="action-list">
              <button type="button" @click="goSettings">
                <Setting class="button-icon" />
                <span>修改资料</span>
              </button>
              <button type="button" @click="goAiConfig">
                <Key class="button-icon" />
                <span>模型与密钥</span>
              </button>
              <button type="button" @click="goUsage">
                <TrendCharts class="button-icon" />
                <span>用量统计</span>
              </button>
              <button type="button" @click="goDashboard">
                <ChatDotRound class="button-icon" />
                <span>打开会话</span>
              </button>
              <button type="button" @click="goContacts">
                <User class="button-icon" />
                <span>管理角色</span>
              </button>
            </div>
          </article>
        </section>
      </template>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChatDotRound, Key, Setting, TrendCharts, User } from '@element-plus/icons-vue'

import { ensureCurrentUser } from '@renderer/services/authSessionState'
import { getCachedCurrentUser } from '@renderer/services/authSessionStateStore'
import type { UserMeResponse } from '@renderer/types/authServiceType'
import { getErrorMessage } from '@renderer/utils'
import { userGenderLabel } from '@renderer/utils/authPolicy'

import ProfileIdentityCard from './components/ProfileIdentityCard.vue'

const router = useRouter()

const loading = ref(false)
const errorMessage = ref('')
const user = ref<UserMeResponse | null>(getCachedCurrentUser())

const displayName = computed(() => user.value?.nickname || user.value?.account || '我的主页')

async function loadMe(): Promise<void> {
  if (user.value) return
  loading.value = true
  errorMessage.value = ''
  try {
    user.value = await ensureCurrentUser()
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '加载账号资料失败')
  } finally {
    loading.value = false
  }
}

function goSettings(): void {
  void router.push({ name: 'profile-settings' })
}

function goAiConfig(): void {
  void router.push({ name: 'profile-settings', query: { tab: 'ai-config' } })
}

function goUsage(): void {
  void router.push({ name: 'profile-settings', query: { tab: 'usage' } })
}

function goDashboard(): void {
  void router.push({ name: 'dashboard' })
}

function goContacts(): void {
  void router.push({ name: 'contacts' })
}

function formatDate(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString()
}

function formatBirthday(value?: string | null): string {
  if (!value) return '-'
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return value
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`
}

onMounted(() => {
  void loadMe()
})
</script>

<style scoped>
.profile-home-page {
  min-height: 100%;
  padding: 10px;
  box-sizing: border-box;
  color: var(--em-text);
}

.profile-home-shell {
  width: min(1120px, 100%);
  margin: 0 auto;
  display: grid;
  gap: 12px;
}

.profile-panel,
.account-strip {
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--em-panel) 94%, transparent);
  box-shadow: var(--em-shadow);
}

.account-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  overflow: hidden;
}

.strip-item {
  min-width: 0;
  display: grid;
  gap: 6px;
  padding: 16px 18px;
  border-left: 1px solid var(--em-border);
}

.strip-item:first-child {
  border-left: 0;
}

.strip-item span,
.info-list dt {
  color: var(--em-muted);
  font-size: 13px;
}

.strip-item strong,
.info-list dd {
  margin: 0;
  color: var(--em-text);
  font-size: 15px;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.profile-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 12px;
}

.profile-panel {
  padding: 22px;
}

.panel-header {
  margin-bottom: 16px;
}

.panel-header h2,
.panel-header p {
  margin: 0;
}

.panel-header h2 {
  color: var(--em-text);
  font-size: 18px;
}

.panel-header p {
  margin-top: 6px;
  color: var(--em-muted);
  font-size: 13px;
}

.info-list {
  margin: 0;
}

.info-list div {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 12px;
  padding: 13px 0;
  border-top: 1px solid var(--em-border);
}

.info-list div:first-child {
  border-top: 0;
}

.info-list dt {
  margin: 0;
}

.action-list {
  display: grid;
  gap: 8px;
}

.action-list button {
  width: 100%;
  height: 40px;
  padding: 0 13px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 7px;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease;
}

.action-list button:hover {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.button-icon {
  width: 16px;
  height: 16px;
}

.state-text,
.error-text {
  margin: 0;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  padding: 24px 28px;
}

.state-text {
  color: var(--em-muted);
}

.error-text {
  color: var(--em-danger);
  background: var(--em-danger-soft);
}

@media (max-width: 860px) {
  .account-strip,
  .profile-grid {
    grid-template-columns: 1fr;
  }

  .strip-item {
    border-left: 0;
    border-top: 1px solid var(--em-border);
  }

  .strip-item:first-child {
    border-top: 0;
  }
}

@media (max-width: 560px) {
  .profile-home-page {
    padding: 0;
  }

  .profile-panel {
    padding: 20px;
  }

  .info-list div {
    grid-template-columns: 1fr;
    gap: 4px;
  }
}
</style>
