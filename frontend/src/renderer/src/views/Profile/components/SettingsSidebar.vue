<template>
  <aside class="settings-side" aria-label="应用与账号设置导航">
    <nav class="settings-nav" aria-label="设置分类">
      <button
        type="button"
        :class="{ active: activeTab === 'profile' }"
        :aria-current="activeTab === 'profile' ? 'page' : undefined"
        @click="emit('update:activeTab', 'profile')"
      >
        <UserFilled class="tab-icon" />
        <span class="tab-label">个人信息</span>
        <span v-if="profileDirty" class="dirty-dot" title="有未保存的更改" aria-hidden="true" />
      </button>

      <button
        type="button"
        :class="{ active: activeTab === 'security' }"
        :aria-current="activeTab === 'security' ? 'page' : undefined"
        @click="emit('update:activeTab', 'security')"
      >
        <Lock class="tab-icon" />
        <span class="tab-label">安全设置</span>
      </button>

      <button
        type="button"
        :class="{ active: activeTab === 'desktop' }"
        :aria-current="activeTab === 'desktop' ? 'page' : undefined"
        @click="emit('update:activeTab', 'desktop')"
      >
        <Setting class="tab-icon" />
        <span class="tab-label">桌面与应用</span>
      </button>

      <button
        type="button"
        :class="{ active: activeTab === 'ai-config' }"
        :aria-current="activeTab === 'ai-config' ? 'page' : undefined"
        @click="emit('update:activeTab', 'ai-config')"
      >
        <Key class="tab-icon" />
        <span class="tab-label">模型与密钥</span>
        <span
          v-if="aiConfigDirty"
          class="dirty-dot"
          title="有未保存的密钥配置"
          aria-hidden="true"
        />
      </button>

      <button
        type="button"
        :class="{ active: activeTab === 'usage' }"
        :aria-current="activeTab === 'usage' ? 'page' : undefined"
        @click="emit('update:activeTab', 'usage')"
      >
        <TrendCharts class="tab-icon" />
        <span class="tab-label">用量统计</span>
      </button>
    </nav>
  </aside>
</template>

<script setup lang="ts">
import { Key, Lock, Setting, TrendCharts, UserFilled } from '@element-plus/icons-vue'

export type SettingsTab = 'profile' | 'security' | 'desktop' | 'ai-config' | 'usage'

interface Props {
  activeTab: SettingsTab
  profileDirty?: boolean
  aiConfigDirty?: boolean
}

withDefaults(defineProps<Props>(), {
  profileDirty: false,
  aiConfigDirty: false
})

const emit = defineEmits<{
  (event: 'update:activeTab', value: SettingsTab): void
}>()
</script>

<style scoped>
.settings-side {
  position: sticky;
  top: calc(var(--app-titlebar-height) + 8px);
  user-select: none;
}

.settings-nav {
  display: grid;
  gap: 4px;
}

.settings-nav button {
  width: 100%;
  height: 40px;
  border: 1px solid transparent;
  border-radius: 10px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 12px;
  color: var(--em-muted);
  background: transparent;
  text-align: left;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.settings-nav button:hover:not(.active) {
  background: color-mix(in srgb, var(--em-panel) 72%, transparent);
  color: var(--em-text);
}

.settings-nav button.active {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-accent-strong);
  font-weight: 700;
  box-shadow: var(--em-shadow-xs);
}

.settings-nav button:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.tab-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.tab-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dirty-dot {
  width: 7px;
  height: 7px;
  flex: 0 0 7px;
  border-radius: 50%;
  background: var(--em-warning);
}

@media (max-width: 860px) {
  .settings-side {
    position: static;
  }

  .settings-nav {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .settings-nav button {
    width: auto;
    height: 36px;
    padding: 0 12px;
  }
}
</style>
