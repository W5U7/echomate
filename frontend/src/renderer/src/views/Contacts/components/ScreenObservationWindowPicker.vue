<template>
  <div v-if="enabled" class="window-picker">
    <button
      class="window-picker-summary"
      type="button"
      :aria-expanded="expanded"
      @click="togglePicker"
    >
      <span class="window-picker-label">可观察窗口范围</span>
      <span class="window-picker-value">{{ summaryText }}</span>
      <span class="window-picker-caret">{{ expanded ? '收起' : '配置' }}</span>
    </button>

    <div v-if="expanded" :key="controlRevision" class="window-picker-body">
      <div class="mode-row">
        <label class="mode-option" :class="{ active: mode === 'follow_foreground' }">
          <input
            type="radio"
            name="screen-observation-mode"
            value="follow_foreground"
            :checked="mode === 'follow_foreground'"
            :disabled="saving"
            @click.prevent="changeMode('follow_foreground')"
          />
          <span class="mode-copy">
            <strong>跟随前台窗口</strong>
            <small>只观察你当前正在使用的窗口，不截取后台窗口</small>
          </span>
        </label>
        <label class="mode-option" :class="{ active: mode === 'pinned_window' }">
          <input
            type="radio"
            name="screen-observation-mode"
            value="pinned_window"
            :checked="mode === 'pinned_window'"
            :disabled="saving"
            @click.prevent="changeMode('pinned_window')"
          />
          <span class="mode-copy">
            <strong>固定观察一个窗口</strong>
            <small>切到其他应用后，仍按主动消息频率观察所选窗口</small>
          </span>
        </label>
      </div>

      <p v-if="saveError" class="allowlist-state error">
        {{ saveError }}
      </p>
      <p v-else-if="loadError && !showsWindowList" class="allowlist-state error">
        {{ loadError }}
      </p>

      <div v-if="mode === 'follow_foreground'" class="follow-panel">
        <div class="scope-heading">前台窗口范围</div>
        <div class="scope-row">
          <label class="scope-option" :class="{ active: foregroundScope === 'all' }">
            <input
              type="radio"
              name="screen-observation-foreground-scope"
              value="all"
              :checked="foregroundScope === 'all'"
              :disabled="saving"
              @click.prevent="changeForegroundScope('all')"
            />
            <span>
              <strong>所有可捕获窗口</strong>
              <small>始终只截取真正的前台窗口</small>
            </span>
          </label>
          <label class="scope-option" :class="{ active: foregroundScope === 'allowlist' }">
            <input
              type="radio"
              name="screen-observation-foreground-scope"
              value="allowlist"
              :checked="foregroundScope === 'allowlist'"
              :disabled="saving"
              @click.prevent="changeForegroundScope('allowlist')"
            />
            <span>
              <strong>仅白名单窗口</strong>
              <small>前台窗口未勾选时跳过截图</small>
            </span>
          </label>
        </div>

        <div v-if="foregroundScope === 'allowlist'" class="allowlist-panel">
          <div class="allowlist-header">
            <span>选择允许作为前台观察的窗口</span>
            <button class="mini-btn" type="button" :disabled="loadingWindows" @click="loadWindows">
              {{ loadingWindows ? '正在枚举...' : '刷新窗口列表' }}
            </button>
          </div>
          <p class="allowlist-hint">
            可多选；只有当前前台窗口在白名单中时才会截图，绝不会转而截取后台白名单窗口。退出登录或应用重启后需重新选择。
          </p>

          <div v-if="loadingWindows" class="allowlist-state">正在枚举窗口...</div>
          <div v-else-if="loadError" class="allowlist-state error">{{ loadError }}</div>
          <div v-else-if="!windows.length" class="allowlist-state">没有可选择的窗口</div>
          <ul v-else class="allowlist-list follow-window-list">
            <li v-for="windowInfo in windows" :key="windowInfo.id">
              <label class="window-row">
                <input
                  type="checkbox"
                  :checked="allowlist.includes(windowInfo.id)"
                  :disabled="saving"
                  @click.prevent="toggleFollowWindow(windowInfo.id)"
                />
                <img
                  v-if="windowInfo.thumbnail"
                  :src="windowInfo.thumbnail"
                  alt=""
                  class="window-thumb"
                />
                <span class="window-title">{{ windowInfo.title || windowInfo.id }}</span>
              </label>
            </li>
          </ul>
        </div>
      </div>

      <div v-else-if="mode === 'pinned_window'" class="allowlist-panel pinned-panel">
        <div class="pinned-disclosure" role="note">
          <strong>固定窗口可以在后台被截图</strong>
          <span>
            EchoMate
            仅在主动消息到达设定频率时截取一次，并非实时录屏；目标窗口最小化后若系统无法捕获，或已关闭、暂时不可用时会暂停观察。
          </span>
        </div>
        <div class="allowlist-header">
          <span>选择一个固定观察窗口</span>
          <button class="mini-btn" type="button" :disabled="loadingWindows" @click="loadWindows">
            {{ loadingWindows ? '正在枚举...' : '刷新窗口列表' }}
          </button>
        </div>
        <p class="allowlist-hint">
          只能单选。切换浏览器标签仍属于同一个浏览器窗口；新开或分离出的窗口需要重新选择。退出登录或应用重启后固定授权会清空。
        </p>

        <div v-if="loadingWindows" class="allowlist-state">正在枚举窗口...</div>
        <div v-else-if="loadError" class="allowlist-state error">{{ loadError }}</div>
        <div v-else-if="!windows.length" class="allowlist-state">没有可选择的窗口</div>
        <ul v-else class="allowlist-list pinned-window-list">
          <li v-for="windowInfo in windows" :key="windowInfo.id">
            <label class="window-row">
              <input
                type="radio"
                name="screen-observation-pinned-window"
                :value="windowInfo.id"
                :checked="pinnedSourceId === windowInfo.id"
                :disabled="saving"
                @click.prevent="selectPinnedWindow(windowInfo.id)"
              />
              <img
                v-if="windowInfo.thumbnail"
                :src="windowInfo.thumbnail"
                alt=""
                class="window-thumb"
              />
              <span class="window-title">{{ windowInfo.title || windowInfo.id }}</span>
            </label>
          </li>
        </ul>

        <div v-if="pinnedSourceId" class="pinned-selection-state">
          <span>{{ pinnedSelectionText }}</span>
          <button
            class="mini-btn clear-pinned-btn"
            type="button"
            :disabled="saving"
            @click="clearPinnedWindow"
          >
            清除选择
          </button>
        </div>
      </div>

      <p v-if="saving" class="allowlist-state saving">正在保存...</p>
      <p v-else-if="saved" class="allowlist-state saved">已保存</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { confirmDialog } from '@renderer/utils/uiFeedback'
import { computed, ref, watch } from 'vue'

import { reportLive2DProactiveFeedbackByCharacter } from '@renderer/services/screenObservationService'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import type {
  CaptureWindowInfo,
  ScreenObservationCaptureMode,
  ScreenObservationCaptureSettingsInput,
  ScreenObservationForegroundScope
} from '@shared/electronIpcContract'

interface Props {
  enabled: boolean
  characterId?: number | null
}

const props = defineProps<Props>()

const expanded = ref(false)
const loaded = ref(false)
const settingsLoaded = ref(false)
const mode = ref<ScreenObservationCaptureMode | null>(null)
const foregroundScope = ref<ScreenObservationForegroundScope>('all')
const allowlist = ref<string[]>([])
const pinnedSourceId = ref<string | null>(null)
const windows = ref<CaptureWindowInfo[]>([])
const loadingWindows = ref(false)
const saving = ref(false)
const saved = ref(false)
const loadError = ref('')
const saveError = ref('')
const controlRevision = ref(0)

const summaryText = computed(() => {
  if (!mode.value) return '—'
  if (mode.value === 'pinned_window') {
    return pinnedSourceId.value ? '固定窗口（已选择）' : '固定窗口（未选择）'
  }
  if (foregroundScope.value === 'allowlist') {
    return `跟随前台 · 白名单（${allowlist.value.length} 个）`
  }
  return '跟随前台 · 所有窗口'
})

const showsWindowList = computed(
  () => mode.value === 'pinned_window' || foregroundScope.value === 'allowlist'
)

const pinnedSelectionText = computed(() => {
  if (!pinnedSourceId.value) return '尚未选择固定窗口'
  const selected = windows.value.find((windowInfo) => windowInfo.id === pinnedSourceId.value)
  if (selected) return `当前固定：${selected.title || selected.id}`
  if (loadError.value) return '窗口列表加载失败，暂无法确认固定窗口状态'
  if (loadingWindows.value || !loaded.value) return '正在读取固定窗口状态…'
  return '已固定的窗口当前不可用，观察已暂停'
})

function togglePicker(): void {
  expanded.value = !expanded.value
  if (expanded.value && !loaded.value) {
    void loadSettings()
  }
}

async function loadCaptureSettingsOnly(): Promise<void> {
  try {
    const settings = await window.api.screenObservation.getCaptureSettings()
    mode.value = settings.mode
    foregroundScope.value = settings.foregroundScope
    allowlist.value = [...settings.allowlist]
    pinnedSourceId.value = settings.pinnedSourceId
    settingsLoaded.value = true
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '加载窗口设置失败'
  }
}

async function loadSettings(): Promise<void> {
  loadingWindows.value = true
  loadError.value = ''
  try {
    await loadCaptureSettingsOnly()
    const needsWindowList = mode.value === 'pinned_window' || foregroundScope.value === 'allowlist'
    if (!needsWindowList) {
      loaded.value = settingsLoaded.value
      return
    }
    try {
      windows.value = await window.api.screenObservation.listCaptureWindows()
      loaded.value = settingsLoaded.value
    } catch (error) {
      loaded.value = false
      loadError.value = error instanceof Error ? error.message : '枚举窗口失败'
    }
  } finally {
    loadingWindows.value = false
  }
}

watch(
  () => props.enabled,
  (isEnabled) => {
    if (isEnabled) {
      void loadCaptureSettingsOnly()
      return
    }
    expanded.value = false
    loaded.value = false
    saved.value = false
    saveError.value = ''
  },
  { immediate: true }
)

async function loadWindows(): Promise<void> {
  loadingWindows.value = true
  loadError.value = ''
  try {
    windows.value = await window.api.screenObservation.listCaptureWindows()
  } catch (error) {
    loadError.value = error instanceof Error ? error.message : '枚举窗口失败'
  } finally {
    loadingWindows.value = false
  }
}

async function changeMode(nextMode: ScreenObservationCaptureMode): Promise<void> {
  if (!props.enabled || saving.value || !mode.value) return
  if (nextMode === mode.value) return
  if (nextMode === 'pinned_window' && !(await confirmPinnedMode())) return
  if (!props.enabled || saving.value) return

  const nextPinnedSourceId = nextMode === 'follow_foreground' ? null : pinnedSourceId.value
  const persisted = await persist(
    buildSettings({ mode: nextMode, pinnedSourceId: nextPinnedSourceId })
  )
  if (!persisted || !props.enabled) return

  mode.value = nextMode
  pinnedSourceId.value = nextPinnedSourceId
  if (
    (nextMode === 'pinned_window' || foregroundScope.value === 'allowlist') &&
    !windows.value.length
  ) {
    void loadWindows()
  }
}

function reportAppBlockedFeedback(appLabel: string): void {
  const targetCharacterId =
    chatWorkspaceStore.state.petState.context.characterId ?? props.characterId ?? null
  if (targetCharacterId === null) return
  void reportLive2DProactiveFeedbackByCharacter(targetCharacterId, {
    interaction_id: `app_blocked_${Date.now()}`,
    signal_type: 'app_blocked',
    topic_tag: appLabel.slice(0, 64)
  }).catch(() => undefined)
}

async function changeForegroundScope(nextScope: ScreenObservationForegroundScope): Promise<void> {
  if (saving.value || !mode.value || nextScope === foregroundScope.value) return
  const persisted = await persist(buildSettings({ foregroundScope: nextScope }))
  if (!persisted) return

  foregroundScope.value = nextScope
  if (nextScope === 'allowlist') {
    reportAppBlockedFeedback('allowlist_restricted')
    if (!windows.value.length) void loadWindows()
  }
}

async function toggleFollowWindow(windowId: string): Promise<void> {
  if (saving.value) return
  const next = new Set(allowlist.value)
  const removing = next.has(windowId)
  if (removing) next.delete(windowId)
  else next.add(windowId)
  const nextAllowlist = [...next]
  const persisted = await persist(buildSettings({ allowlist: nextAllowlist }))
  if (persisted) {
    allowlist.value = nextAllowlist
    if (removing) {
      const removedWin = windows.value.find((item) => item.id === windowId)
      reportAppBlockedFeedback(removedWin?.appName || 'window_removed')
    }
  }
}

async function selectPinnedWindow(windowId: string): Promise<void> {
  if (saving.value || pinnedSourceId.value === windowId) return
  const persisted = await persist(buildSettings({ pinnedSourceId: windowId }))
  if (persisted) pinnedSourceId.value = windowId
}

async function clearPinnedWindow(): Promise<void> {
  if (saving.value || !pinnedSourceId.value) return
  const persisted = await persist(buildSettings({ pinnedSourceId: null }))
  if (persisted) pinnedSourceId.value = null
}

async function confirmPinnedMode(): Promise<boolean> {
  try {
    await confirmDialog(
      '切到其他应用后，EchoMate 仍会按主动消息频率截取你固定的目标窗口。这不是实时录屏；目标窗口最小化后若系统无法捕获，或已关闭、不可用时会暂停观察。',
      '启用固定窗口观察？',
      {
        confirmButtonText: '了解并继续',
        cancelButtonText: '取消',
        type: 'warning',
        closeOnClickModal: false
      }
    )
    return true
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') {
      console.error('Failed to confirm pinned screen observation mode.', error)
    }
    controlRevision.value += 1
    return false
  }
}

type SettingsOverrides = Partial<ScreenObservationCaptureSettingsInput>

function buildSettings(overrides: SettingsOverrides = {}): ScreenObservationCaptureSettingsInput {
  return {
    mode: overrides.mode ?? mode.value ?? 'follow_foreground',
    foregroundScope: overrides.foregroundScope ?? foregroundScope.value,
    allowlist: [...(overrides.allowlist ?? allowlist.value)],
    pinnedSourceId:
      overrides.pinnedSourceId === undefined ? pinnedSourceId.value : overrides.pinnedSourceId
  }
}

async function persist(nextSettings: ScreenObservationCaptureSettingsInput): Promise<boolean> {
  saving.value = true
  saved.value = false
  saveError.value = ''
  try {
    await window.api.screenObservation.setCaptureSettings({
      mode: nextSettings.mode,
      foregroundScope: nextSettings.foregroundScope,
      allowlist: [...nextSettings.allowlist],
      pinnedSourceId: nextSettings.pinnedSourceId
    })
    saved.value = true
    return true
  } catch (error) {
    saveError.value = error instanceof Error ? error.message : '保存窗口设置失败'
    controlRevision.value += 1
    return false
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.window-picker {
  display: grid;
  gap: 8px;
  padding-top: 4px;
}

.window-picker-summary {
  width: 100%;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  padding: 10px 12px;
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 10px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  font: inherit;
  cursor: pointer;
  text-align: left;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease;
}

.window-picker-summary:hover {
  border-color: color-mix(in srgb, var(--em-accent) 42%, var(--em-border));
  background: var(--em-panel-soft);
}

.window-picker-summary:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.window-picker-label {
  color: var(--em-text-soft);
  font-size: var(--em-font-xs);
  font-weight: 700;
}

.window-picker-value {
  color: var(--em-text);
  font-size: var(--em-font-xs);
}

.window-picker-caret {
  color: var(--em-accent-strong);
  font-size: var(--em-font-xs);
  font-weight: 700;
}

.window-picker-body {
  display: grid;
  gap: 10px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  padding: 12px;
  background: var(--em-panel-soft);
}

.mode-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.mode-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  padding: 10px 11px;
  background: var(--em-panel);
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.mode-option:hover {
  border-color: color-mix(in srgb, var(--em-accent) 38%, var(--em-border));
}

.mode-option.active {
  border-color: color-mix(in srgb, var(--em-accent) 52%, var(--em-border));
  background: color-mix(in srgb, var(--em-accent-soft) 55%, var(--em-panel));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--em-accent) 12%, transparent);
}

.mode-option:has(input:focus-visible) {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.mode-option input {
  margin: 3px 0 0;
}

.mode-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.mode-copy strong {
  color: var(--em-text);
  font-size: var(--em-font-sm);
}

.mode-copy small {
  color: var(--em-muted);
  font-size: 11px;
  line-height: 1.4;
}

.follow-panel {
  display: grid;
  gap: 10px;
}

.scope-heading {
  color: var(--em-text-soft);
  font-size: var(--em-font-xs);
  font-weight: 700;
}

.scope-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.scope-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  padding: 9px 10px;
  background: var(--em-panel);
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease;
}

.scope-option:hover {
  border-color: color-mix(in srgb, var(--em-accent) 38%, var(--em-border));
}

.scope-option.active {
  border-color: color-mix(in srgb, var(--em-accent) 48%, var(--em-border));
  background: var(--em-accent-soft);
}

.scope-option:has(input:focus-visible) {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.scope-option input {
  margin: 3px 0 0;
}

.scope-option span {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.scope-option strong {
  color: var(--em-text);
  font-size: 12px;
}

.scope-option small {
  color: var(--em-muted);
  font-size: 11px;
  line-height: 1.4;
}

.allowlist-panel {
  display: grid;
  gap: 8px;
}

.pinned-disclosure {
  display: grid;
  gap: 3px;
  border: 1px solid var(--em-warning-border);
  border-radius: var(--em-radius-sm);
  padding: 9px 10px;
  background: var(--em-warning-soft);
  color: var(--em-text-soft);
  font-size: 11px;
  line-height: 1.5;
}

.pinned-disclosure strong {
  color: var(--em-warning);
  font-size: 12px;
}

.pinned-selection-state {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--em-text-soft);
  font-size: 11px;
}

.pinned-selection-state span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.clear-pinned-btn {
  flex: none;
}

.allowlist-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--em-text-soft);
  font-size: 12px;
  font-weight: 700;
}

.mini-btn {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-xs);
  background: var(--em-panel);
  color: var(--em-accent-strong);
  height: 28px;
  padding: 0 10px;
  font: inherit;
  font-size: var(--em-font-xs);
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease;
}

.mini-btn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--em-accent) 42%, var(--em-border));
  background: var(--em-accent-soft);
}

.mini-btn:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.mini-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.allowlist-hint {
  margin: 0;
  color: var(--em-muted);
  font-size: 11px;
  line-height: 1.5;
}

.allowlist-state {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.5;
}

.allowlist-state.error {
  color: var(--em-danger);
}

.allowlist-state.saving {
  color: var(--em-accent-strong);
}

.allowlist-state.saved {
  color: var(--em-success);
}

.allowlist-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 6px;
  max-height: 220px;
  overflow: auto;
}

.window-row {
  display: grid;
  grid-template-columns: 18px 46px minmax(0, 1fr);
  align-items: center;
  gap: 9px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  padding: 6px 9px;
  background: var(--em-panel);
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease;
}

.window-row:hover {
  border-color: color-mix(in srgb, var(--em-accent) 36%, var(--em-border));
  background: var(--em-panel-soft);
}

.window-row:has(input:focus-visible) {
  outline: 2px solid var(--em-accent);
  outline-offset: 1px;
}

.window-row input {
  margin: 0;
}

.window-thumb {
  width: 46px;
  height: 30px;
  object-fit: cover;
  border: 1px solid var(--em-border);
  border-radius: 5px;
  background: var(--em-panel-soft);
}

.window-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--em-text-soft);
  font-size: 12px;
}

@media (max-width: 720px) {
  .mode-row,
  .scope-row {
    grid-template-columns: 1fr;
  }
}
</style>
