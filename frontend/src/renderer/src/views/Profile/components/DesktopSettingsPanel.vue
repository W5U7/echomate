<template>
  <div class="desktop-settings-stack">
    <section class="settings-section">
      <div class="section-head">
        <p class="eyebrow">Appearance</p>
        <h2>外观主题</h2>
        <p>选择界面配色模式，或按 Ctrl+K 在命令面板中快速切换明暗主题。</p>
      </div>

      <div class="behavior-options" role="radiogroup" aria-label="外观主题">
        <button
          v-for="option in themeOptions"
          :key="option.value"
          type="button"
          class="behavior-card"
          :class="{ active: themeMode === option.value }"
          @click="updateThemeMode(option.value)"
        >
          <strong>{{ option.label }}</strong>
          <small>{{ option.desc }}</small>
        </button>
      </div>
    </section>

    <section class="settings-section">
      <div class="section-head">
        <p class="eyebrow">Window</p>
        <h2>窗口关闭行为</h2>
        <p>设置点击主窗口右上角关闭按钮时的默认行为，也可在系统托盘菜单中随时修改。</p>
      </div>

      <div class="behavior-options" role="radiogroup" aria-label="窗口关闭行为">
        <button
          v-for="option in closeBehaviorOptions"
          :key="option.value"
          type="button"
          class="behavior-card"
          :class="{ active: closeBehavior === option.value }"
          :disabled="savingCloseBehavior"
          @click="updateCloseBehavior(option.value)"
        >
          <strong>{{ option.label }}</strong>
          <small>{{ option.desc }}</small>
        </button>
      </div>
    </section>

    <section class="settings-section">
      <div class="section-head">
        <p class="eyebrow">Desktop Pet</p>
        <h2>桌宠行为与快捷操作</h2>
        <p>控制桌宠与聊天窗口的联动方式以及桌面窗口属性，修改会立即同步到桌面桌宠。</p>
      </div>

      <div class="toggle-list">
        <button
          type="button"
          class="toggle-row"
          :class="{ active: followChatWithPet }"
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
          class="toggle-row"
          :class="{ active: petAlwaysOnTop }"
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
          class="toggle-row"
          :class="{ active: petGravityEnabled }"
          :disabled="savingPetOption"
          :aria-pressed="petGravityEnabled"
          @click="togglePetGravity"
        >
          <span class="toggle-copy">
            <strong>桌宠物理重力模式</strong>
            <small>拖拽抛掷后受重力自由落体并在屏幕边缘弹性反弹</small>
          </span>
          <span class="pill-switch" :class="{ active: petGravityEnabled }" aria-hidden="true">
            <span class="pill-thumb"></span>
          </span>
        </button>
      </div>

      <div class="inline-actions">
        <button
          type="button"
          class="secondary-button"
          :disabled="savingPetOption"
          @click="handleResetPetPosition"
        >
          重置桌宠位置
        </button>
      </div>
    </section>

    <section class="settings-section">
      <div class="section-head">
        <p class="eyebrow">Privacy</p>
        <h2>屏幕观察全局隐私控制</h2>
        <p>
          窗口观察范围为全局应用级授权，对所有已开启屏幕观察的伙伴生效；退出登录或重启应用后会清空会话级窗口授权。
        </p>
      </div>

      <div class="toggle-list">
        <button
          type="button"
          class="toggle-row"
          :class="{ active: screenObservationPaused, warning: screenObservationPaused }"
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
        <p class="eyebrow">Developer</p>
        <h2>开发者选项</h2>
        <p>控制高级调试工具的可见性（需要后端同样开启调试模式）。</p>
      </div>

      <div class="toggle-list">
        <button
          type="button"
          class="toggle-row"
          :class="{ active: developerModeEnabled }"
          :aria-pressed="developerModeEnabled"
          @click="toggleDeveloperMode"
        >
          <span class="toggle-copy">
            <strong>显示伙伴 Debug 调试面板</strong>
            <small>关闭后伙伴配置页仅展示面向日常使用的配置项</small>
          </span>
          <span class="pill-switch" :class="{ active: developerModeEnabled }" aria-hidden="true">
            <span class="pill-thumb"></span>
          </span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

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
  { value: 'dark', label: '深色模式', desc: '低眩光暗色表面，适合夜间专注陪伴' },
  { value: 'system', label: '跟随系统', desc: '自动与操作系统浅色 / 深色外观同步' }
]

const closeBehaviorOptions: ReadonlyArray<{
  value: MainWindowCloseBehavior
  label: string
  desc: string
}> = [
  { value: 'ask', label: '每次询问', desc: '关闭窗口时弹出确认框选择托盘或退出' },
  { value: 'minimize-to-tray', label: '最小化到托盘', desc: '直接隐藏到系统托盘继续后台陪伴' },
  { value: 'quit', label: '直接退出应用', desc: '关闭主窗口时结束所有 EchoMate 进程' }
]

const closeBehavior = ref<MainWindowCloseBehavior>('ask')
const savingCloseBehavior = ref(false)
const savingPetOption = ref(false)
const savingPause = ref(false)

const themeMode = computed(() => chatWorkspaceStore.state.themeMode)
const followChatWithPet = computed(() => chatWorkspaceStore.state.followChatWithPet)
const developerModeEnabled = computed(() => chatWorkspaceStore.state.developerModeEnabled)
const petAlwaysOnTop = computed(() => chatWorkspaceStore.state.petState.alwaysOnTop)
const petGravityEnabled = computed(() => chatWorkspaceStore.state.petState.gravityEnabled)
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
    ElMessage.success('窗口关闭行为已更新')
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '保存窗口关闭行为失败'))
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

function toggleDeveloperMode(): void {
  chatWorkspaceStore.setDeveloperModeEnabled(!developerModeEnabled.value)
}

async function togglePetAlwaysOnTop(): Promise<void> {
  if (savingPetOption.value) return
  savingPetOption.value = true
  try {
    const updated = await window.api.live2dPet.setAlwaysOnTop(!petAlwaysOnTop.value)
    ElMessage.success(updated.alwaysOnTop ? '桌宠已保持置顶' : '已取消桌宠置顶')
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '更新置顶设置失败'))
  } finally {
    savingPetOption.value = false
  }
}

async function togglePetGravity(): Promise<void> {
  if (savingPetOption.value) return
  savingPetOption.value = true
  try {
    const updated = await window.api.live2dPet.setGravityEnabled(!petGravityEnabled.value)
    ElMessage.success(updated.gravityEnabled ? '已开启重力模式' : '已关闭重力模式')
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '更新重力模式失败'))
  } finally {
    savingPetOption.value = false
  }
}

async function handleResetPetPosition(): Promise<void> {
  if (savingPetOption.value) return
  savingPetOption.value = true
  try {
    await window.api.live2dPet.resetPosition()
    ElMessage.success('已重置桌宠位置')
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '重置桌宠位置失败'))
  } finally {
    savingPetOption.value = false
  }
}

async function toggleObservationPaused(): Promise<void> {
  if (savingPause.value) return
  savingPause.value = true
  try {
    const nextPaused = await window.api.screenObservation.setPaused(!screenObservationPaused.value)
    chatWorkspaceStore.setScreenObservationPausedLocal(nextPaused)
    ElMessage.success(nextPaused ? '已全局暂停屏幕观察' : '已恢复屏幕观察')
  } catch (error) {
    ElMessage.error(getErrorMessage(error, '更新屏幕观察状态失败'))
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
  padding: 24px 28px;
  border-top: 1px solid var(--em-border);
}

.settings-section:first-child {
  border-top: 0;
}

.section-head {
  margin-bottom: 18px;
}

.section-head h2,
.section-head p {
  margin: 0;
}

.eyebrow {
  margin: 0 0 6px;
  color: var(--em-accent);
  font-size: 12px;
  font-weight: 800;
}

.section-head h2 {
  color: var(--em-text);
  font-size: 19px;
}

.section-head p:last-child {
  margin-top: 6px;
  color: var(--em-muted);
  font-size: 13px;
  line-height: 1.55;
}

.behavior-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.behavior-card {
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-panel);
  padding: 12px 13px;
  display: grid;
  gap: 5px;
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease;
}

.behavior-card:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.36);
  background: rgba(82, 119, 255, 0.04);
}

.behavior-card.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
}

.behavior-card strong {
  color: var(--em-text);
  font-size: 13px;
}

.behavior-card small {
  color: var(--em-muted);
  font-size: 11px;
  line-height: 1.45;
}

.toggle-list {
  display: grid;
  gap: 10px;
}

.toggle-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 14px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-panel);
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease;
}

.toggle-row:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.36);
  background: var(--em-panel-soft);
}

.toggle-row.active {
  border-color: rgba(82, 119, 255, 0.42);
  background: var(--em-accent-soft);
}

.toggle-row.warning {
  border-color: rgba(217, 130, 43, 0.48);
  background: rgba(217, 130, 43, 0.14);
}

.toggle-row:disabled {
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
  font-size: 13px;
}

.toggle-copy small {
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.45;
}

.pill-switch {
  flex: 0 0 auto;
  width: 40px;
  height: 22px;
  border-radius: 999px;
  padding: 2px;
  box-sizing: border-box;
  background: rgba(133, 146, 179, 0.36);
  display: inline-flex;
  align-items: center;
  transition: background-color 0.16s ease;
}

.pill-switch.active {
  background: var(--em-accent);
}

.pill-switch.warning {
  background: #d9822b;
}

.pill-thumb {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(31, 38, 54, 0.22);
  transform: translateX(0);
  transition: transform 0.16s ease;
}

.pill-switch.active .pill-thumb {
  transform: translateX(18px);
}

.inline-actions {
  margin-top: 12px;
  display: flex;
  gap: 10px;
}

.secondary-button {
  height: 36px;
  border-radius: 8px;
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 0 14px;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.secondary-button:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.36);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.secondary-button:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.picker-wrap {
  margin-top: 12px;
}

@media (max-width: 720px) {
  .settings-section {
    padding: 20px;
  }

  .behavior-options {
    grid-template-columns: 1fr;
  }
}
</style>
