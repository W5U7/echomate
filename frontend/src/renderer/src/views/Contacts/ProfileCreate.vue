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
          @click="void handleTabSwitch('detail')"
        >
          详细配置
        </button>
        <button
          class="tab"
          :class="{ active: activeTab === 'basic' }"
          type="button"
          @click="void handleTabSwitch('basic')"
        >
          基础配置
        </button>
        <button
          class="tab"
          :class="{ active: activeTab === 'memory' }"
          type="button"
          @click="void handleTabSwitch('memory')"
        >
          长期记忆
        </button>
        <button
          class="tab"
          :class="{ active: activeTab === 'lorebook' }"
          type="button"
          @click="void handleTabSwitch('lorebook')"
        >
          世界观
        </button>
      </div>

      <div class="config-scroll">
        <div :key="activeTab" class="config-tab-body em-panel-enter">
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
            :character-id="characterId"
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

          <MemoryReviewCard
            v-else-if="activeTab === 'memory'"
            ref="memoryCardRef"
            :character-id="characterId"
          />

          <LorebookCard
            v-else-if="activeTab === 'lorebook'"
            ref="lorebookCardRef"
            :character-id="characterId"
            :model-id="profileForm.live2d_model_id"
          />
        </div>
      </div>

      <footer class="actions">
        <StateBlock
          v-if="errorMessage"
          class="footer-state"
          :title="errorBlockTitle"
          :description="errorMessage"
          tone="danger"
          compact
        >
          <button
            v-if="errorKind === 'load'"
            class="footer-retry-btn"
            type="button"
            :disabled="loading"
            @click="void loadCharacter()"
          >
            {{ loading ? '加载中...' : '重新加载' }}
          </button>
        </StateBlock>
        <button
          class="btn danger"
          type="button"
          :disabled="saving || deleting"
          @click="handleDelete"
        >
          {{ deleting ? '删除中...' : '删除伙伴' }}
        </button>
        <span v-if="isDirty && isProfileConfigTab" class="unsaved-hint">有未保存的修改</span>
        <button class="btn ghost" type="button" @click="goBack">
          {{ isProfileConfigTab ? '取消' : '返回' }}
        </button>
        <button
          v-if="isProfileConfigTab"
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
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { confirmDialog, notify } from '@renderer/utils/uiFeedback'

import DetailedConfigCard from '@renderer/views/Contacts/components/DetailedConfigCard.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import {
  parseCharacterIdParam,
  type CharacterConfigTab
} from '@renderer/views/Contacts/features/character-profile/rules'
import { useCharacterProfileEditor } from '@renderer/views/Contacts/features/character-profile/useCharacterProfileEditor'

const BasicConfigCard = defineAsyncComponent(
  () => import('@renderer/views/Contacts/components/BasicConfigCard.vue')
)
const LorebookCard = defineAsyncComponent(
  () => import('@renderer/views/Contacts/components/LorebookCard.vue')
)
const MemoryReviewCard = defineAsyncComponent(
  () => import('@renderer/views/Contacts/components/MemoryReviewCard.vue')
)

const ALLOWED_TABS: readonly CharacterConfigTab[] = ['detail', 'basic', 'memory', 'lorebook']

const route = useRoute()
const router = useRouter()
const characterId = parseCharacterIdParam(route.params.characterId)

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

interface SubTabDraftExpose {
  hasUnsavedChanges: () => boolean
}

const memoryCardRef = ref<SubTabDraftExpose | null>(null)
const lorebookCardRef = ref<SubTabDraftExpose | null>(null)

const {
  activeTab,
  avatarUploading,
  characterForm,
  deleting,
  errorKind,
  errorMessage,
  handleAvatarRemove,
  handleAvatarUpload,
  handleDelete,
  handleSave,
  isDirty,
  loadCharacter,
  loading,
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

const isProfileConfigTab = computed(
  () => activeTab.value === 'detail' || activeTab.value === 'basic'
)

const errorBlockTitle = computed(() => {
  if (errorKind.value === 'load') return '加载失败'
  if (errorKind.value === 'delete') return '删除失败'
  if (errorKind.value === 'avatar') return '头像操作失败'
  return '保存失败'
})

function getActiveSubTabDraftLabel(): string | null {
  if (activeTab.value === 'memory' && memoryCardRef.value?.hasUnsavedChanges()) {
    return '长期记忆'
  }
  if (activeTab.value === 'lorebook' && lorebookCardRef.value?.hasUnsavedChanges()) {
    return '世界观'
  }
  return null
}

async function confirmDiscardSubTabDraft(label: string): Promise<boolean> {
  try {
    await confirmDialog(
      `当前「${label}」有尚未保存的草稿，切换后将丢失，确定继续吗？`,
      '未保存的草稿',
      {
        confirmButtonText: '放弃草稿',
        cancelButtonText: '继续编辑',
        type: 'warning'
      }
    )
    return true
  } catch {
    return false
  }
}

async function handleTabSwitch(nextTab: CharacterConfigTab): Promise<void> {
  if (nextTab === activeTab.value) return
  const draftLabel = getActiveSubTabDraftLabel()
  if (draftLabel && !(await confirmDiscardSubTabDraft(draftLabel))) {
    return
  }
  activeTab.value = nextTab
}

onBeforeRouteUpdate(async (to) => {
  if (typeof to.query.tab !== 'string') return true
  const nextTab = resolveInitialTab(to.query.tab)
  if (nextTab === activeTab.value) return true
  const draftLabel = getActiveSubTabDraftLabel()
  if (draftLabel && !(await confirmDiscardSubTabDraft(draftLabel))) {
    return false
  }
  return true
})

watch(
  () => route.query.tab,
  (tab) => {
    if (typeof tab === 'string') {
      activeTab.value = resolveInitialTab(tab)
    }
  }
)

onBeforeRouteLeave(async () => {
  if (deleting.value) return true
  const draftLabel = getActiveSubTabDraftLabel()
  if (!isDirty.value && !draftLabel) return true
  const message =
    isDirty.value && draftLabel
      ? `当前伙伴配置与「${draftLabel}」均有尚未保存的修改，确定离开吗？`
      : draftLabel
        ? `当前「${draftLabel}」有尚未保存的草稿，确定离开吗？`
        : '当前伙伴配置有尚未保存的修改，确定离开吗？'
  try {
    await confirmDialog(message, '未保存的修改', {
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
  min-height: 100%;
  padding: 0;
  box-sizing: border-box;
}

.config-side {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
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
  border-radius: var(--em-radius-md);
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.14), transparent 42%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.15), transparent 48%), var(--em-panel);
  box-shadow: var(--em-shadow-card);
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 14px;
  box-sizing: border-box;
}

.back-btn {
  height: var(--em-control-h-md);
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text-soft);
  cursor: pointer;
  font-size: var(--em-font-sm);
  font-weight: 600;
  padding: 0 13px;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.back-btn:hover {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
  color: var(--em-text);
}

.title-stack {
  min-width: 0;
}

.eyebrow {
  display: block;
  margin-bottom: 3px;
  color: var(--em-accent);
  font-size: var(--em-font-xs);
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
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  box-shadow: var(--em-shadow-card);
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
  border: 1px solid transparent;
  background: transparent;
  height: var(--em-control-h-md);
  padding: 0 14px;
  border-radius: var(--em-radius-sm);
  color: var(--em-muted);
  cursor: pointer;
  font-size: var(--em-font-sm);
  font-weight: 700;
  position: relative;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.tab:hover {
  color: var(--em-text);
  background: var(--em-panel-soft);
}

.tab.active {
  border-color: color-mix(in srgb, var(--em-accent) 28%, var(--em-border));
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.config-scroll {
  min-height: 0;
  overflow: visible;
  padding: 4px 0 8px;
  scrollbar-width: thin;
}

.config-tab-body {
  min-width: 0;
}

.actions {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  box-shadow: var(--em-shadow-card);
  padding: 12px 16px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.unsaved-hint {
  border: 1px solid var(--em-warning-border);
  border-radius: var(--em-radius-pill);
  padding: 4px 10px;
  font-size: var(--em-font-xs);
  font-weight: 700;
  color: var(--em-warning);
  background: var(--em-warning-soft);
}

.btn {
  border: 1px solid transparent;
  border-radius: var(--em-radius-sm);
  height: var(--em-control-h-md);
  padding: 0 14px;
  font-size: var(--em-font-sm);
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.btn.ghost {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.btn.ghost:not(:disabled):hover {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
  color: var(--em-text);
}

.btn.primary {
  background: var(--em-accent);
  color: #ffffff;
}

.btn.primary:not(:disabled):hover {
  background: var(--em-accent-hover);
  box-shadow: 0 6px 16px rgba(82, 119, 255, 0.24);
}

.btn.danger {
  margin-right: auto;
  background: var(--em-danger-soft);
  color: var(--em-danger);
  border: 1px solid var(--em-danger-border);
}

.btn.danger:not(:disabled):hover {
  border-color: var(--em-danger);
}

.btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.footer-state {
  max-width: 420px;
  margin-right: auto;
}

.footer-retry-btn {
  margin-top: 6px;
  width: max-content;
  height: var(--em-control-h-sm);
  padding: 0 12px;
  border: 1px solid var(--em-danger-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-danger);
  font: inherit;
  font-size: var(--em-font-xs);
  font-weight: 700;
  cursor: pointer;
}

.footer-retry-btn:hover:not(:disabled) {
  background: var(--em-danger);
  color: #ffffff;
  border-color: var(--em-danger);
}

.footer-retry-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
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
:deep(label span) {
  color: var(--em-text-soft);
}

:deep(input),
:deep(select),
:deep(textarea) {
  border-color: var(--em-border);
  border-radius: var(--em-radius-sm);
  color: var(--em-text);
  background: var(--em-panel);
}

:deep(input:focus),
:deep(select:focus),
:deep(textarea:focus) {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:global(html[data-theme='dark']) :deep(input:focus),
:global(html[data-theme='dark']) :deep(select:focus),
:global(html[data-theme='dark']) :deep(textarea:focus) {
  box-shadow: 0 0 0 3px rgba(108, 142, 255, 0.22);
}

:deep(.small-btn),
:deep(.primary-btn),
:deep(.secondary-btn),
:deep(.action-btn) {
  border-color: var(--em-border);
  border-radius: var(--em-radius-sm);
  color: var(--em-text-soft);
  background: var(--em-panel);
}

:deep(.primary-btn),
:deep(.action-btn.active) {
  border-color: var(--em-accent);
  background: var(--em-accent);
  color: #ffffff;
}

@media (max-width: 720px) {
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

  .btn.danger {
    margin-right: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .back-btn,
  .tab,
  .btn {
    transition: none;
  }
}
</style>
