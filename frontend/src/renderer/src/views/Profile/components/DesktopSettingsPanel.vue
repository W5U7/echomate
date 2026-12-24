<template>
  <div class="desktop-settings-stack">
    <section class="settings-section">
      <div class="section-head">
        <h2>外观主题</h2>
        <p>选择界面配色模式，或按 Ctrl+K 在命令面板中随时切换明暗主题。</p>
      </div>

      <div class="theme-options" role="radiogroup" aria-label="外观主题">
        <button
          v-for="option in themeOptions"
          :key="option.value"
          type="button"
          role="radio"
          class="theme-card"
          :class="{ active: themeMode === option.value }"
          :aria-checked="themeMode === option.value"
          @click="updateThemeMode(option.value)"
        >
          <span class="theme-preview" :class="`preview-${option.value}`" aria-hidden="true">
            <span class="preview-rail"></span>
            <span class="preview-body">
              <span class="preview-bar"></span>
              <span class="preview-card-sm"></span>
              <span class="preview-card-lg"></span>
            </span>
          </span>
          <span class="card-title-row">
            <strong>{{ option.label }}</strong>
            <span v-if="themeMode === option.value" class="active-check" aria-hidden="true">
              <Check />
            </span>
          </span>
          <small>{{ option.desc }}</small>
        </button>
      </div>
    </section>

    <section class="settings-section">
      <div class="section-head">
        <h2>窗口关闭行为</h2>
        <p>设置点击主窗口右上角关闭按钮时的默认行为，也可在系统托盘菜单中随时修改。</p>
      </div>

      <div class="behavior-options" role="radiogroup" aria-label="窗口关闭行为">
        <button
          v-for="option in closeBehaviorOptions"
          :key="option.value"
          type="button"
          role="radio"
          class="behavior-card"
          :class="{ active: closeBehavior === option.value }"
          :aria-checked="closeBehavior === option.value"
          :disabled="savingCloseBehavior"
          @click="updateCloseBehavior(option.value)"
        >
          <span class="card-title-row">
            <strong>{{ option.label }}</strong>
            <span v-if="closeBehavior === option.value" class="active-check" aria-hidden="true">
              <Check />
            </span>
          </span>
          <small>{{ option.desc }}</small>
        </button>
      </div>
    </section>

    <section class="settings-section">
      <div class="section-head">
        <h2>桌宠行为与快捷操作</h2>
        <p>控制桌宠与聊天窗口的联动方式以及桌面窗口属性，修改会立即同步到桌面桌宠。</p>
      </div>

      <div class="grouped-card">
        <button
          type="button"
          class="grouped-row"
          :aria-pressed="followChatWithPet"
          @click="toggleFollowChatWithPet"
        >
          <span class="toggle-copy">
            <strong>切换对话伙伴时自动切换桌宠</strong>
            <small>关闭后，切换左侧会话列表不会打断当前桌面陪伴的伙伴（推荐）</small>
          </span>
          <span class="pill-switch" :class="{ active: followChatWithPet }" aria-hidden="true">
            <span class="pill-thumb"></span>
          </span>
        </button>

        <button
          type="button"
          class="grouped-row"
          :disabled="savingPetOption"
          :aria-pressed="petAlwaysOnTop"
          @click="togglePetAlwaysOnTop"
        >
          <span class="toggle-copy">
            <strong>桌宠窗口保持置顶</strong>
            <small>让桌面伙伴始终停留在其他应用窗口上方</small>
          </span>
          <span class="pill-switch" :class="{ active: petAlwaysOnTop }" aria-hidden="true">
            <span class="pill-thumb"></span>
          </span>
        </button>

        <button
          type="button"
          class="grouped-row"
          :disabled="savingPetOption"
          :aria-pressed="petGravityEnabled"
          @click="togglePetGravity"
        >
          <span class="toggle-copy">
            <strong>桌宠物理重力模式</strong>
            <small>拖拽抛掷后受重力自由落体，并按真实本体轮廓在屏幕边缘弹性反弹</small>
          </span>
          <span class="pill-switch" :class="{ active: petGravityEnabled }" aria-hidden="true">
            <span class="pill-thumb"></span>
          </span>
        </button>

        <button
          type="button"
          class="grouped-row"
          :disabled="savingPetOption"
          :aria-pressed="petWindowPerchEnabled"
          @click="togglePetWindowPerch"
        >
          <span class="toggle-copy">
            <strong>窗口顶栏栖息</strong>
            <small>
              允许桌宠停靠在前台应用窗口顶栏（史莱姆支持贴附侧边），自动适配 Windows / macOS 多屏
              DPI 并防抖，可随时关闭
            </small>
          </span>
          <span class="pill-switch" :class="{ active: petWindowPerchEnabled }" aria-hidden="true">
            <span class="pill-thumb"></span>
          </span>
        </button>

        <button
          type="button"
          class="grouped-row"
          :disabled="savingPetOption"
          :aria-pressed="petWorkRhythmEnabled"
          @click="togglePetWorkRhythm"
        >
          <span class="toggle-copy">
            <strong>系统空闲节拍感知（零按键监听）</strong>
            <small>
              仅通过系统空闲时长与窗口切换频率感知活跃 / 专注 /
              休息状态以触发微表情与久坐提醒，严禁任何按键钩子
            </small>
          </span>
          <span class="pill-switch" :class="{ active: petWorkRhythmEnabled }" aria-hidden="true">
            <span class="pill-thumb"></span>
          </span>
        </button>

        <div class="grouped-row static-row">
          <span class="toggle-copy">
            <strong>桌宠屏幕坐标</strong>
            <small>若桌宠偏离主屏幕或找不到位置，可一键复位至默认角落</small>
          </span>
          <button
            type="button"
            class="secondary-button"
            :disabled="savingPetOption"
            @click="handleResetPetPosition"
          >
            <RefreshRight class="btn-icon" />
            重置桌宠位置
          </button>
        </div>
      </div>
    </section>

    <section class="settings-section">
      <div class="section-head">
        <h2>屏幕观察全局隐私控制</h2>
        <p>
          窗口观察范围为全局应用级授权，对所有已开启屏幕观察的伙伴生效；退出登录或重启应用后会清空会话级窗口授权。
        </p>
      </div>

      <div class="grouped-card" :class="{ 'is-warning': screenObservationPaused }">
        <button
          type="button"
          class="grouped-row"
          :class="{ warning: screenObservationPaused }"
          :disabled="savingPause"
          :aria-pressed="screenObservationPaused"
          @click="toggleObservationPaused"
        >
          <span class="toggle-copy">
            <strong>暂停全部屏幕观察</strong>
            <small>
              {{
                screenObservationPaused
                  ? '已暂停：当前不会截取或上传任何应用窗口截图'
                  : '运行中：开启后可一键屏蔽所有伙伴的屏幕观察截图'
              }}
            </small>
          </span>
          <span
            class="pill-switch"
            :class="{ active: screenObservationPaused, warning: screenObservationPaused }"
            aria-hidden="true"
          >
            <span class="pill-thumb"></span>
          </span>
        </button>
      </div>

      <div class="picker-wrap">
        <ScreenObservationWindowPicker :enabled="true" />
      </div>
    </section>

    <section class="settings-section">
      <div class="section-head">
        <h2>服务器连接</h2>
        <p>
          指定自部署的 EchoMate 后端服务地址（支持 HTTP 局域网地址或 HTTPS
          域名）；切换服务器后需重新登录。
        </p>
      </div>

      <div class="server-panel-card">
        <ServerConnectionForm submit-label="保存服务器地址" @saved="handleServerOriginSaved" />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Check, RefreshRight } from '@element-plus/icons-vue'
import { notify } from '@renderer/utils/uiFeedback'

import ServerConnectionForm from '@renderer/components/ServerConnectionForm.vue'
import { reportLive2DProactiveFeedbackByCharacter } from '@renderer/services/screenObservationService'
import { expireSession } from '@renderer/services/sessionCoordinator'
import { chatWorkspaceStore, type AppThemeMode } from '@renderer/stores/chatWorkspaceStore'
import { getErrorMessage } from '@renderer/utils'
import ScreenObservationWindowPicker from '@renderer/views/Contacts/components/ScreenObservationWindowPicker.vue'
import type { MainWindowCloseBehavior } from '@shared/electronIpcContract'

const themeOptions: ReadonlyArray<{
  value: AppThemeMode
  label: string
  desc: string
}> = [
  { value: 'light', label: '浅色模式', desc: '明亮清透的日间视觉风格' },
  { value: 'dark', label: '深色模式', desc: '低眩光暗色表面，适合夜间陪伴' },
  { value: 'system', label: '跟随系统', desc: '自动同步操作系统浅色 / 深色' }
]

const closeBehaviorOptions: ReadonlyArray<{
  value: MainWindowCloseBehavior
  label: string
  desc: string
}> = [
  {
    value: 'ask',
    label: '每次询问',
    desc: '关闭窗口时弹出确认框选择托盘或退出'
  },
  {
    value: 'minimize-to-tray',
    label: '最小化到托盘',
    desc: '隐藏到系统托盘继续后台桌面陪伴'
  },
  {
    value: 'quit',
    label: '直接退出应用',
    desc: '关闭主窗口时结束所有 EchoMate 进程'
  }
]

const closeBehavior = ref<MainWindowCloseBehavior>('ask')
const savingCloseBehavior = ref(false)
const savingPetOption = ref(false)
const savingPause = ref(false)

const themeMode = computed(() => chatWorkspaceStore.state.themeMode)
const followChatWithPet = computed(() => chatWorkspaceStore.state.followChatWithPet)
const petAlwaysOnTop = computed(() => chatWorkspaceStore.state.petState.alwaysOnTop)
const petGravityEnabled = computed(() => chatWorkspaceStore.state.petState.gravityEnabled)
const petWindowPerchEnabled = computed(() => chatWorkspaceStore.state.petState.windowPerchEnabled)
const petWorkRhythmEnabled = computed(() => chatWorkspaceStore.state.petState.workRhythmEnabled)
const screenObservationPaused = computed(
  () => chatWorkspaceStore.state.petState.screenObservationPaused
)

async function loadDesktopSettings(): Promise<void> {
  try {
    closeBehavior.value = await window.api.mainWindow.getCloseBehavior()
  } catch {
    // Fallback to default 'ask' when unavailable
  }
  try {
    const snapshot = await window.api.live2dPet.getSyncSnapshot()
    chatWorkspaceStore.syncPetState(snapshot)
  } catch {
    // Ignore when pet sync snapshot is unavailable
  }
}

async function updateCloseBehavior(nextBehavior: MainWindowCloseBehavior): Promise<void> {
  if (savingCloseBehavior.value || closeBehavior.value === nextBehavior) return
  savingCloseBehavior.value = true
  try {
    closeBehavior.value = await window.api.mainWindow.setCloseBehavior(nextBehavior)
    notify.success('窗口关闭行为已更新')
  } catch (error) {
    notify.error(getErrorMessage(error, '保存窗口关闭行为失败'))
  } finally {
    savingCloseBehavior.value = false
  }
}

function updateThemeMode(mode: AppThemeMode): void {
  chatWorkspaceStore.setThemeMode(mode)
}

function toggleFollowChatWithPet(): void {
  chatWorkspaceStore.setFollowChatWithPet(!followChatWithPet.value)
}

async function togglePetAlwaysOnTop(): Promise<void> {
  if (savingPetOption.value) return
  savingPetOption.value = true
  try {
    const updated = await window.api.live2dPet.setAlwaysOnTop(!petAlwaysOnTop.value)
    notify.success(updated.alwaysOnTop ? '桌宠已保持置顶' : '已取消桌宠置顶')
  } catch (error) {
    notify.error(getErrorMessage(error, '更新置顶设置失败'))
  } finally {
    savingPetOption.value = false
  }
}

async function togglePetGravity(): Promise<void> {
  if (savingPetOption.value) return
  savingPetOption.value = true
  try {
    const updated = await window.api.live2dPet.setGravityEnabled(!petGravityEnabled.value)
    notify.success(updated.gravityEnabled ? '已开启重力模式' : '已关闭重力模式')
  } catch (error) {
    notify.error(getErrorMessage(error, '更新重力模式失败'))
  } finally {
    savingPetOption.value = false
  }
}

async function togglePetWindowPerch(): Promise<void> {
  if (savingPetOption.value) return
  savingPetOption.value = true
  try {
    const updated = await window.api.live2dPet.setWindowPerchEnabled(!petWindowPerchEnabled.value)
    chatWorkspaceStore.syncPetState({
      ...chatWorkspaceStore.state.petState,
      windowPerchEnabled: updated.windowPerchEnabled
    })
    notify.success(updated.windowPerchEnabled ? '已开启窗口顶栏栖息' : '已关闭窗口顶栏栖息')
  } catch (error) {
    notify.error(getErrorMessage(error, '更新窗口栖息设置失败'))
  } finally {
    savingPetOption.value = false
  }
}

async function togglePetWorkRhythm(): Promise<void> {
  if (savingPetOption.value) return
  savingPetOption.value = true
  try {
    const updated = await window.api.live2dPet.setWorkRhythmEnabled(!petWorkRhythmEnabled.value)
    chatWorkspaceStore.syncPetState({
      ...chatWorkspaceStore.state.petState,
      workRhythmEnabled: updated.workRhythmEnabled
    })
    notify.success(updated.workRhythmEnabled ? '已开启系统节拍感知' : '已关闭系统节拍感知')
  } catch (error) {
    notify.error(getErrorMessage(error, '更新系统节拍感知失败'))
  } finally {
    savingPetOption.value = false
  }
}

async function handleResetPetPosition(): Promise<void> {
  if (savingPetOption.value) return
  savingPetOption.value = true
  try {
    await window.api.live2dPet.resetPosition()
    notify.success('已重置桌宠位置')
  } catch (error) {
    notify.error(getErrorMessage(error, '重置桌宠位置失败'))
  } finally {
    savingPetOption.value = false
  }
}

async function handleServerOriginSaved(payload: {
  origin: string
  changed: boolean
}): Promise<void> {
  if (!payload.changed) {
    notify.success('当前已是该服务器地址')
    return
  }
  notify.success(`已切换服务器至 ${payload.origin}，请重新登录`)
  await expireSession({ reason: 'logout', notifyMain: false })
}

async function toggleObservationPaused(): Promise<void> {
  if (savingPause.value) return
  savingPause.value = true
  try {
    const nextPaused = await window.api.screenObservation.setPaused(!screenObservationPaused.value)
    chatWorkspaceStore.setScreenObservationPausedLocal(nextPaused)
    const activePetCharacterId = chatWorkspaceStore.state.petState.context.characterId
    // When the pet window is visible, Live2DPet/index.vue reports observation_paused on stateSync (single-owner dedup)
    if (nextPaused && activePetCharacterId !== null && !chatWorkspaceStore.state.petState.visible) {
      void reportLive2DProactiveFeedbackByCharacter(activePetCharacterId, {
        interaction_id: `settings_pause_${Date.now()}`,
        signal_type: 'observation_paused',
        topic_tag: 'screen_observation'
      }).catch(() => undefined)
    }
    notify.success(nextPaused ? '已全局暂停屏幕观察' : '已恢复屏幕观察')
  } catch (error) {
    notify.error(getErrorMessage(error, '更新屏幕观察状态失败'))
  } finally {
    savingPause.value = false
  }
}

onMounted(() => {
  void loadDesktopSettings()
})
</script>

<style scoped>
.desktop-settings-stack {
  min-width: 0;
  display: grid;
}

.settings-section {
  padding: 26px 32px;
  border-top: 1px solid var(--em-border);
}

.settings-section:first-child {
  border-top: 0;
}

.section-head {
  margin-bottom: 16px;
}

.section-head h2,
.section-head p {
  margin: 0;
}

.section-head h2 {
  color: var(--em-text);
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.015em;
}

.section-head p {
  margin-top: 5px;
  color: var(--em-muted);
  font-size: var(--em-font-sm);
  line-height: 1.5;
}

/* ── Miniature Theme Preview Cards ── */

.theme-options,
.behavior-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.theme-card,
.behavior-card {
  border: 1px solid var(--em-border);
  border-radius: 12px;
  background: var(--em-panel);
  padding: 12px;
  display: grid;
  gap: 6px;
  align-content: start;
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.behavior-card {
  padding: 14px;
}

.theme-card:hover:not(:disabled):not(.active),
.behavior-card:hover:not(:disabled):not(.active) {
  border-color: var(--em-border-strong);
  background: var(--em-panel-soft);
}

.theme-card.active,
.behavior-card.active {
  border-color: var(--em-accent);
  background: color-mix(in srgb, var(--em-accent-soft) 55%, var(--em-panel));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--em-accent) 24%, transparent);
}

.theme-card:focus-visible,
.behavior-card:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.theme-card:disabled,
.behavior-card:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.theme-preview {
  position: relative;
  height: 64px;
  border-radius: 8px;
  border: 1px solid rgba(130, 148, 190, 0.28);
  overflow: hidden;
  display: grid;
  grid-template-columns: 20px 1fr;
  margin-bottom: 4px;
}

.preview-rail {
  border-right: 1px solid rgba(130, 148, 190, 0.2);
}

.preview-body {
  padding: 7px;
  display: grid;
  grid-template-rows: 7px 14px 1fr;
  gap: 5px;
}

.preview-bar {
  width: 44%;
  border-radius: 999px;
}

.preview-card-sm,
.preview-card-lg {
  border-radius: 4px;
}

.preview-light {
  background: #f5f7ff;
}

.preview-light .preview-rail {
  background: #edf1fc;
}

.preview-light .preview-bar {
  background: #5277ff;
}

.preview-light .preview-card-sm,
.preview-light .preview-card-lg {
  background: #ffffff;
  border: 1px solid #dfe5f4;
}

.preview-dark {
  background: #0f131f;
  border-color: #2a3450;
}

.preview-dark .preview-rail {
  background: #171e31;
  border-right-color: #2a3450;
}

.preview-dark .preview-bar {
  background: #6c8eff;
}

.preview-dark .preview-card-sm,
.preview-dark .preview-card-lg {
  background: #1a2236;
  border: 1px solid #2c3856;
}

.preview-system {
  background: linear-gradient(135deg, #f5f7ff 50%, #0f131f 50%);
}

.preview-system .preview-rail {
  background: linear-gradient(180deg, #edf1fc 50%, #171e31 50%);
}

.preview-system .preview-bar {
  background: linear-gradient(90deg, #5277ff 50%, #6c8eff 50%);
}

.preview-system .preview-card-sm {
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid rgba(197, 208, 234, 0.65);
}

.preview-system .preview-card-lg {
  background: rgba(22, 28, 44, 0.85);
  border: 1px solid rgba(58, 71, 107, 0.7);
}

.card-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.card-title-row strong {
  color: var(--em-text);
  font-size: 13.5px;
  font-weight: 700;
}

.theme-card.active .card-title-row strong,
.behavior-card.active .card-title-row strong {
  color: var(--em-accent-strong);
}

.active-check {
  margin-left: auto;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--em-accent);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.active-check svg {
  width: 11px;
  height: 11px;
}

.theme-card small,
.behavior-card small {
  color: var(--em-muted);
  font-size: 11.5px;
  line-height: 1.45;
}

/* ── Grouped Settings Rows (aligned with Live2DPreview) ── */

.grouped-card {
  border: 1px solid var(--em-border);
  border-radius: 12px;
  background: var(--em-panel);
  overflow: hidden;
}

.grouped-card.is-warning {
  border-color: var(--em-warning-border);
}

.grouped-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 16px;
  border: 0;
  border-top: 1px solid var(--em-border);
  background: transparent;
  text-align: left;
  font: inherit;
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color var(--em-duration-fast) ease;
}

.grouped-row:first-child {
  border-top: 0;
}

.grouped-row:hover:not(:disabled):not(.static-row) {
  background: var(--em-panel-soft);
}

.grouped-row.static-row {
  cursor: default;
}

.grouped-row.warning {
  background: var(--em-warning-soft);
}

.grouped-row:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: -2px;
}

.grouped-row:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.toggle-copy {
  min-width: 0;
  display: grid;
  gap: 3px;
}

.toggle-copy strong {
  color: var(--em-text);
  font-size: 13.5px;
  font-weight: 600;
}

.toggle-copy small {
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  line-height: 1.45;
}

.pill-switch {
  flex: 0 0 auto;
  width: 40px;
  height: 22px;
  border-radius: var(--em-radius-pill);
  padding: 2px;
  box-sizing: border-box;
  background: color-mix(in srgb, var(--em-muted) 38%, transparent);
  display: inline-flex;
  align-items: center;
  transition: background-color var(--em-duration-fast) ease;
}

.pill-switch.active {
  background: var(--em-accent);
}

.pill-switch.warning {
  background: var(--em-warning);
}

.pill-thumb {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(31, 38, 54, 0.22);
  transform: translateX(0);
  transition: transform var(--em-duration-fast) ease;
}

.pill-switch.active .pill-thumb {
  transform: translateX(18px);
}

.secondary-button {
  height: var(--em-control-h-sm);
  border-radius: var(--em-radius-sm);
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font: inherit;
  font-size: var(--em-font-xs);
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.btn-icon {
  width: 14px;
  height: 14px;
}

.secondary-button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--em-accent) 42%, var(--em-border));
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.secondary-button:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.secondary-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.picker-wrap {
  margin-top: 12px;
}

.server-panel-card {
  max-width: 560px;
  padding: 16px;
  border: 1px solid var(--em-border);
  border-radius: 12px;
  background: var(--em-panel);
}

@media (max-width: 720px) {
  .settings-section {
    padding: 20px;
  }

  .theme-options,
  .behavior-options {
    grid-template-columns: 1fr;
  }

  .grouped-row.static-row {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
