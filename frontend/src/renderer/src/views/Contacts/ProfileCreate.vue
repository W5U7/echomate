<template>
  <main class="profile-page">
    <section class="config-side">
      <header class="config-header">
        <button class="back-btn" type="button" @click="goBack">返回</button>
        <div class="title-stack">
          <span class="eyebrow">伙伴配置</span>
          <h1>{{ characterForm.name || '伙伴配置' }}</h1>
        </div>
      </header>

      <div class="tabs">
        <button
          class="tab"
          :class="{ active: activeTab === 'detail' }"
          type="button"
          @click="activeTab = 'detail'"
        >
          详细配置
        </button>
        <button
          class="tab"
          :class="{ active: activeTab === 'basic' }"
          type="button"
          @click="activeTab = 'basic'"
        >
          基础配置
        </button>
        <button
          class="tab"
          :class="{ active: activeTab === 'memory' }"
          type="button"
          @click="activeTab = 'memory'"
        >
          记忆审核
        </button>
        <button
          class="tab"
          :class="{ active: activeTab === 'lorebook' }"
          type="button"
          @click="activeTab = 'lorebook'"
        >
          世界观
        </button>
        <button
          v-if="debugEnabled"
          class="tab"
          :class="{ active: activeTab === 'debug' }"
          type="button"
          @click="activeTab = 'debug'"
        >
          Debug
        </button>
      </div>

      <div class="config-scroll">
        <DetailedConfigCard
          v-if="activeTab === 'detail'"
          v-model:system-prompt="profileForm.system_prompt"
          v-model:speaking-style="profileForm.speaking_style"
          v-model:personality-traits="profileForm.personality_traits"
          v-model:chunk-seconds-per-char="profileForm.chunk_seconds_per_char"
          v-model:chunk-min-delay-seconds="profileForm.chunk_min_delay_seconds"
          v-model:chunk-max-delay-seconds="profileForm.chunk_max_delay_seconds"
          v-model:merge-window-seconds="profileForm.merge_window_seconds"
          v-model:live2-d-model-id="profileForm.live2d_model_id"
          v-model:live2-d-proactive-frequency-mode="profileForm.live2d_proactive_frequency_mode"
          v-model:live2-d-proactive-custom-interval-minutes="
            profileForm.live2d_proactive_custom_interval_minutes
          "
          v-model:live2-d-proactive-custom-probability="
            profileForm.live2d_proactive_custom_probability
          "
          v-model:live2-d-proactive-screen-observation-enabled="
            profileForm.live2d_proactive_screen_observation_enabled
          "
          v-model:live2-d-quiet-hours-enabled="profileForm.live2d_quiet_hours_enabled"
          v-model:live2-d-quiet-hours-start-hour="profileForm.live2d_quiet_hours_start_hour"
          v-model:live2-d-quiet-hours-end-hour="profileForm.live2d_quiet_hours_end_hour"
        />

        <BasicConfigCard
          v-else-if="activeTab === 'basic'"
          v-model:name="characterForm.name"
          v-model:short-description="characterForm.short_description"
          :avatar-url="characterForm.avatar_url"
          :avatar-uploading="avatarUploading"
          @avatar-file-selected="handleAvatarUpload"
          @avatar-removed="handleAvatarRemove"
        />

        <MemoryReviewCard v-else-if="activeTab === 'memory'" :character-id="characterId" />

        <LorebookCard v-else-if="activeTab === 'lorebook'" :character-id="characterId" />

        <DebugWorkspace
          v-else-if="activeTab === 'debug' && debugEnabled"
          :character-id="characterId"
        />
      </div>

      <footer v-if="activeTab !== 'debug'" class="actions">
        <StateBlock
          v-if="errorMessage"
          class="footer-state"
          title="保存失败"
          :description="errorMessage"
          tone="danger"
          compact
        />
        <button
          class="btn danger"
          type="button"
          :disabled="saving || deleting"
          @click="handleDelete"
        >
          {{ deleting ? '删除中...' : '删除伙伴' }}
        </button>
        <span v-if="isDirty" class="unsaved-hint">有未保存的修改</span>
        <button class="btn ghost" type="button" @click="goBack">取消</button>
        <button
          class="btn primary"
          type="button"
          :disabled="saving || deleting"
          @click="handleSave"
        >
          {{ saving ? '保存中...' : '保存配置' }}
        </button>
      </footer>
    </section>
  </main>
</template>

<script setup lang="ts">
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { confirmDialog, notify } from '@renderer/utils/uiFeedback'

import DetailedConfigCard from '@renderer/views/Contacts/components/DetailedConfigCard.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import { ensureBackendReady } from '@renderer/services/startupService'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import {
  parseCharacterIdParam,
  type CharacterConfigTab
} from '@renderer/views/Contacts/features/character-profile/rules'
import { useCharacterProfileEditor } from '@renderer/views/Contacts/features/character-profile/useCharacterProfileEditor'

const BasicConfigCard = defineAsyncComponent(
  () => import('@renderer/views/Contacts/components/BasicConfigCard.vue')
)
const DebugWorkspace = defineAsyncComponent(
  () => import('@renderer/views/Contacts/components/DebugWorkspace.vue')
)
const LorebookCard = defineAsyncComponent(
  () => import('@renderer/views/Contacts/components/LorebookCard.vue')
)
const MemoryReviewCard = defineAsyncComponent(
  () => import('@renderer/views/Contacts/components/MemoryReviewCard.vue')
)

const ALLOWED_TABS: readonly CharacterConfigTab[] = [
  'detail',
  'basic',
  'memory',
  'lorebook',
  'debug'
]

const route = useRoute()
const router = useRouter()
const characterId = parseCharacterIdParam(route.params.characterId)
const backendDebugEnabled = ref(false)
const debugEnabled = computed(
  () => backendDebugEnabled.value && chatWorkspaceStore.state.developerModeEnabled
)

void ensureBackendReady()
  .then((ready) => {
    backendDebugEnabled.value = ready.debug_enabled
    if (!debugEnabled.value && activeTab.value === 'debug') {
      activeTab.value = 'detail'
    }
  })
  .catch(() => {
    backendDebugEnabled.value = false
    if (activeTab.value === 'debug') {
      activeTab.value = 'detail'
    }
  })

function resolveInitialTab(value: unknown): CharacterConfigTab {
  if (typeof value === 'string' && ALLOWED_TABS.includes(value as CharacterConfigTab)) {
    return value as CharacterConfigTab
  }
  return 'detail'
}

function goBack(): void {
  if (route.query.from === 'dashboard') {
    void router.push({ name: 'dashboard' })
    return
  }
  void router.push({ name: 'contacts' })
}

async function confirmDelete(): Promise<boolean> {
  try {
    await confirmDialog('删除后将同时删除该伙伴会话与消息，是否继续？', '删除确认', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning'
    })
    return true
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') {
      console.error('Failed to confirm character deletion.', error)
    }
    return false
  }
}

const {
  activeTab,
  avatarUploading,
  characterForm,
  deleting,
  errorMessage,
  handleAvatarRemove,
  handleAvatarUpload,
  handleDelete,
  handleSave,
  isDirty,
  profileForm,
  saving
} = useCharacterProfileEditor(characterId, {
  confirmDelete,
  navigateBack: async () => {
    if (route.query.from === 'dashboard') {
      await router.push({ name: 'dashboard' })
      return
    }
    await router.push({ name: 'contacts' })
  },
  notifyConfigChanged: (id, live2DModelId) => {
    window.api.live2dPet.sendCommand({
      type: 'character-config-changed',
      characterId: id,
      modelId: live2DModelId
    })
  },
  notifyDeleted: (id) => {
    chatWorkspaceStore.removeCharacterState(id)
    window.api.live2dPet.sendCommand({
      type: 'character-deleted',
      characterId: id
    })
  },
  notifyError: (message) => notify.error(message),
  notifySuccess: (message) => notify.success(message)
})

activeTab.value = resolveInitialTab(route.query.tab)

watch(
  () => route.query.tab,
  (tab) => {
    if (typeof tab === 'string') {
      const resolved = resolveInitialTab(tab)
      if (resolved !== 'debug' || debugEnabled.value) {
        activeTab.value = resolved
      }
    }
  }
)

watch(debugEnabled, (enabled) => {
  if (!enabled && activeTab.value === 'debug') {
    activeTab.value = 'detail'
  }
})

onBeforeRouteLeave(async () => {
  if (!isDirty.value || deleting.value) return true
  try {
    await confirmDialog('当前伙伴配置有尚未保存的修改，确定离开吗？', '未保存的修改', {
      confirmButtonText: '放弃修改并离开',
      cancelButtonText: '留在本页',
      type: 'warning'
    })
    return true
  } catch {
    return false
  }
})
</script>

<style scoped>
.profile-page {
  height: 100%;
  min-height: 0;
  padding: 10px;
  box-sizing: border-box;
  overflow: auto;
}

.config-side {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  overflow: visible;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.config-header {
  min-height: 86px;
  padding: 18px 22px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.14), transparent 42%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.15), transparent 48%), var(--em-panel);
  box-shadow: var(--em-shadow);
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
}

.back-btn {
  height: 34px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  cursor: pointer;
  font-size: 13px;
  font-weight: 700;
  padding: 0 12px;
}

.back-btn:hover {
  background: var(--em-panel-soft);
}

.title-stack {
  min-width: 0;
}

.eyebrow {
  display: block;
  margin-bottom: 3px;
  color: var(--em-accent);
  font-size: 12px;
  font-weight: 800;
}

.title-stack h1 {
  margin: 0;
  color: var(--em-text);
  font-size: 24px;
  line-height: 1.2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tabs {
  display: flex;
  gap: 8px;
  padding: 10px 0;
  border-bottom: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.tabs::-webkit-scrollbar {
  display: none;
}

.tab {
  flex: 0 0 auto;
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  height: 36px;
  padding: 0 13px;
  border-radius: 8px;
  color: var(--em-muted);
  cursor: pointer;
  font-size: 13px;
  font-weight: 700;
  position: relative;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}

.tab:hover {
  color: var(--em-text);
  background: var(--em-panel);
}

.tab.active {
  border-color: rgba(82, 119, 255, 0.28);
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.config-scroll {
  min-height: 0;
  overflow: visible;
  padding: 0 0 8px;
  scrollbar-width: thin;
}

.actions {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  padding: 10px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.unsaved-hint {
  border-radius: 999px;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 700;
  color: #b45309;
  background: rgba(245, 158, 11, 0.14);
}

.btn {
  border: 1px solid transparent;
  border-radius: 8px;
  height: 36px;
  padding: 0 13px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}

.btn:not(:disabled):hover {
  filter: brightness(0.98);
}

.btn.ghost {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.btn.primary {
  background: var(--em-accent);
  color: #fff;
}

.btn.danger {
  margin-right: auto;
  background: var(--em-danger-soft);
  color: var(--em-danger);
  border: 1px solid var(--em-danger-border);
}

.btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.footer-state {
  max-width: 420px;
  margin-right: auto;
}

:deep(.card h2),
:deep(.card h3) {
  color: var(--em-text);
}

:deep(.card-kicker) {
  color: var(--em-muted);
  text-transform: none;
}

:deep(.field label),
:deep(label span),
:deep(.stage-header),
:deep(.account-summary dt) {
  color: var(--em-text-soft);
}

:deep(input),
:deep(select),
:deep(textarea) {
  border-color: var(--em-border);
  border-radius: 8px;
  color: var(--em-text);
  background: var(--em-panel);
}

:deep(input:focus),
:deep(select:focus),
:deep(textarea:focus) {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:deep(.small-btn),
:deep(.add-btn),
:deep(.remove-btn),
:deep(.filter-btn),
:deep(.refresh-btn),
:deep(.primary-btn),
:deep(.secondary-btn),
:deep(.action-btn),
:deep(.copy-btn) {
  border-color: var(--em-border);
  border-radius: 7px;
  color: var(--em-text-soft);
  background: var(--em-panel);
}

:deep(.primary-btn),
:deep(.action-btn.active),
:deep(.filter-btn.active) {
  border-color: var(--em-accent);
  background: var(--em-accent);
  color: #ffffff;
}

:deep(.metric),
:deep(.stage-card),
:deep(.entry-card),
:deep(.memory-item),
:deep(.event-card),
:deep(.debug-item),
:deep(.report-card),
:deep(.task-card) {
  border-color: var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
}

:deep(.status-pill),
:deep(.tag),
:deep(.badge) {
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
}

@media (max-width: 720px) {
  .profile-page {
    padding: 10px;
  }

  .config-header {
    grid-template-columns: 1fr;
    align-items: start;
  }

  .back-btn {
    width: max-content;
  }

  .actions {
    flex-wrap: wrap;
  }

  .btn.danger,
  .error {
    margin-right: 0;
  }
}
</style>
