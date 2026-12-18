<template>
  <aside class="settings-side" aria-label="应用与账号设置导航">
    <nav class="settings-nav" aria-label="设置分类">
      <button
        type="button"
        :class="{ active: activeTab === 'profile' }"
        @click="emit('update:activeTab', 'profile')"
      >
        <UserFilled class="tab-icon" />
        <span>
          <strong>个人信息</strong>
          <small>昵称与头像</small>
        </span>
      </button>
      <button
        type="button"
        :class="{ active: activeTab === 'security' }"
        @click="emit('update:activeTab', 'security')"
      >
        <Lock class="tab-icon" />
        <span>
          <strong>安全设置</strong>
          <small>密码与密保</small>
        </span>
      </button>
      <button
        type="button"
        :class="{ active: activeTab === 'desktop' }"
        @click="emit('update:activeTab', 'desktop')"
      >
        <Setting class="tab-icon" />
        <span>
          <strong>桌面与应用</strong>
          <small>窗口、桌宠与隐私</small>
        </span>
      </button>
      <button
        type="button"
        :class="{ active: activeTab === 'ai-config' }"
        @click="emit('update:activeTab', 'ai-config')"
      >
        <Key class="tab-icon" />
        <span>
          <strong>模型与密钥</strong>
          <small>自定义 API 与路由</small>
        </span>
      </button>
      <button
        type="button"
        :class="{ active: activeTab === 'usage' }"
        @click="emit('update:activeTab', 'usage')"
      >
        <TrendCharts class="tab-icon" />
        <span>
          <strong>用量统计</strong>
          <small>Token 与调用趋势</small>
        </span>
      </button>
    </nav>

    <dl class="account-facts">
      <div>
        <dt>账号</dt>
        <dd>{{ user.account }}</dd>
      </div>
      <div>
        <dt>创建时间</dt>
        <dd>{{ formatAccountDate(user.created_at) }}</dd>
      </div>
      <div>
        <dt>最近登录</dt>
        <dd>{{ formatAccountDate(user.last_login_at) }}</dd>
      </div>
    </dl>
  </aside>
</template>

<script setup lang="ts">
import { Key, Lock, Setting, TrendCharts, UserFilled } from '@element-plus/icons-vue'

import type { UserMeResponse } from '@renderer/types/authServiceType'

export type SettingsTab = 'profile' | 'security' | 'desktop' | 'ai-config' | 'usage'

interface Props {
  activeTab: SettingsTab
  user: UserMeResponse
}

defineProps<Props>()

const emit = defineEmits<{
  (event: 'update:activeTab', value: SettingsTab): void
}>()

function formatAccountDate(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString()
}
</script>

<style scoped>
.settings-side {
  padding: 12px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: color-mix(in srgb, var(--em-panel) 94%, transparent);
  box-shadow: var(--em-shadow-sm);
}

.settings-nav {
  display: grid;
  gap: 6px;
}

.settings-nav button {
  width: 100%;
  min-height: 58px;
  border: 1px solid transparent;
  border-radius: 8px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  color: var(--em-muted);
  background: transparent;
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.settings-nav button:hover:not(.active) {
  background: var(--em-panel-soft);
  color: var(--em-text);
}

.settings-nav button.active {
  border-color: rgba(82, 119, 255, 0.26);
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.settings-nav span {
  min-width: 0;
  display: grid;
  gap: 3px;
}

.settings-nav strong {
  color: inherit;
  font-size: 14px;
}

.settings-nav small {
  color: var(--em-muted);
  font-size: 12px;
}

.tab-icon {
  width: 16px;
  height: 16px;
}

.account-facts {
  display: grid;
  gap: 14px;
  margin: 14px 0 0;
  padding: 16px 4px 4px;
  border-top: 1px solid var(--em-border);
}

.account-facts div {
  display: grid;
  gap: 5px;
}

.account-facts dt {
  color: var(--em-muted);
  font-size: 12px;
}

.account-facts dd {
  margin: 0;
  color: var(--em-text);
  font-size: 13px;
  font-weight: 700;
  overflow-wrap: anywhere;
}

@media (max-width: 900px) {
  .settings-side {
    display: grid;
    gap: 12px;
  }

  .settings-nav {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .settings-nav button:last-child:nth-child(odd) {
    grid-column: 1 / -1;
  }

  .account-facts {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin-top: 0;
    padding-top: 0;
    border-top: 0;
  }
}

@media (max-width: 620px) {
  .settings-nav,
  .account-facts {
    grid-template-columns: 1fr;
  }

  .settings-nav button:last-child:nth-child(odd) {
    grid-column: auto;
  }
}
</style>
