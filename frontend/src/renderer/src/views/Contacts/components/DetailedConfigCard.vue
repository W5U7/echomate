<template>
  <section class="card">
    <header class="card-header">
      <span class="card-kicker">运行配置</span>
      <h2>伙伴运行时配置</h2>
    </header>

    <div class="form-section">
      <h3>伙伴设定</h3>

      <div class="field">
        <label>System Prompt</label>
        <textarea v-model="systemPromptModel" rows="7"></textarea>
      </div>

      <div class="field-row">
        <div class="field">
          <label>说话风格</label>
          <input v-model="speakingStyleModel" type="text" placeholder="简洁、自然、有边界感" />
        </div>
        <div class="field">
          <label>性格关键词</label>
          <input v-model="personalityTraitsModel" type="text" placeholder="温柔、理性、稳定" />
        </div>
      </div>
    </div>

    <div class="form-section timing-section">
      <h3>回复节奏</h3>

      <div class="number-grid">
        <div class="field number-field">
          <label>每字符等待</label>
          <input v-model.number="chunkSecondsPerCharModel" type="number" min="0" step="0.01" />
          <span>秒</span>
        </div>
        <div class="field number-field">
          <label>最小等待</label>
          <input v-model.number="chunkMinDelaySecondsModel" type="number" min="0" step="0.1" />
          <span>秒</span>
        </div>
        <div class="field number-field">
          <label>最大等待</label>
          <input v-model.number="chunkMaxDelaySecondsModel" type="number" min="0" step="0.1" />
          <span>秒</span>
        </div>
        <div class="field number-field">
          <label>合并窗口</label>
          <input v-model.number="mergeWindowSecondsModel" type="number" min="0" max="60" step="1" />
          <span>秒</span>
        </div>
      </div>
    </div>

    <div class="form-section">
      <h3>桌宠外观与互动</h3>

      <div class="field">
        <label>像素桌宠风格</label>
        <div class="pixel-style-grid" role="radiogroup" aria-label="像素桌宠风格">
          <button
            v-for="option in pixelPetStyleOptions"
            :key="option.style"
            type="button"
            role="radio"
            class="pixel-style-card"
            :class="{ active: activePixelStyle === option.style }"
            :aria-checked="activePixelStyle === option.style"
            @click="selectPixelStyle(option.style)"
          >
            <PixelPetThumbnail :size="44" :style-id="option.style" />
            <span class="pixel-style-copy">
              <span class="pixel-style-title">
                <strong>{{ option.name }}</strong>
                <span
                  v-if="isDefaultSentinel && option.style === defaultPixelStyle"
                  class="pixel-default-badge"
                >
                  默认
                </span>
              </span>
              <small>{{ option.trait }}</small>
            </span>
          </button>
        </div>
        <p v-if="isDefaultSentinel" class="field-hint">
          当前使用系统默认像素风格（未改动时将保持 default 配置，跟随桌宠工作台默认风格）。
        </p>
        <div v-if="speciesScheduleRecommendation" class="species-schedule-bar">
          <span>{{ speciesScheduleRecommendation.summary }}</span>
          <button
            type="button"
            class="species-schedule-btn"
            @click="applySpeciesRecommendedSchedule"
          >
            套用推荐作息
          </button>
        </div>
      </div>

      <div class="field">
        <label>主动频率</label>
        <select v-model="live2DProactiveFrequencyModeModel">
          <option
            v-for="option in live2DProactiveFrequencyOptions"
            :key="option.mode"
            :value="option.mode"
          >
            {{ option.label }}
          </option>
        </select>
        <p class="field-hint">{{ activeFrequencyDescription }}</p>
      </div>

      <div v-if="live2DProactiveFrequencyMode === 'custom'" class="number-grid compact-number-grid">
        <div class="field number-field">
          <label>间隔</label>
          <input
            v-model.number="live2DProactiveCustomIntervalMinutesModel"
            type="number"
            min="1"
            step="1"
          />
          <span>分钟</span>
        </div>
        <div class="field number-field">
          <label>概率</label>
          <input
            v-model.number="live2DProactiveCustomProbabilityModel"
            type="number"
            min="0"
            max="100"
            step="1"
          />
          <span>%</span>
        </div>
      </div>

      <div class="screen-observation-card" :class="{ enabled: live2DQuietHoursEnabled }">
        <div class="screen-observation-main">
          <div class="screen-observation-copy">
            <div class="screen-observation-title-row">
              <strong>安静时段免打扰</strong>
              <span class="status-badge">
                {{ live2DQuietHoursEnabled ? '已开启' : '未开启' }}
              </span>
            </div>
            <p>开启后，在设定的小时区间内自动暂停定时主动消息与屏幕观察打扰（支持跨夜）。</p>
          </div>

          <button
            class="screen-observation-toggle"
            :class="{ active: live2DQuietHoursEnabled }"
            type="button"
            role="switch"
            :aria-checked="live2DQuietHoursEnabled"
            :aria-label="live2DQuietHoursEnabled ? '关闭安静时段免打扰' : '开启安静时段免打扰'"
            @click="live2DQuietHoursEnabledModel = !live2DQuietHoursEnabledModel"
          >
            <span class="toggle-track" aria-hidden="true">
              <span class="toggle-thumb"></span>
            </span>
            <span>{{ live2DQuietHoursEnabled ? '开启' : '关闭' }}</span>
          </button>
        </div>

        <div v-if="live2DQuietHoursEnabled" class="number-grid compact-number-grid">
          <div class="field number-field">
            <label>开始时间</label>
            <select v-model.number="live2DQuietHoursStartHourModel">
              <option v-for="hour in hourOptions" :key="`start-${hour}`" :value="hour">
                {{ formatHour(hour) }}
              </option>
            </select>
          </div>
          <div class="field number-field">
            <label>结束时间</label>
            <select v-model.number="live2DQuietHoursEndHourModel">
              <option v-for="hour in hourOptions" :key="`end-${hour}`" :value="hour">
                {{ formatHour(hour) }}
              </option>
            </select>
          </div>
        </div>
      </div>

      <div
        class="screen-observation-card"
        :class="{ enabled: live2DProactiveScreenObservationEnabled }"
      >
        <div class="screen-observation-main">
          <span class="screen-observation-icon" aria-hidden="true">
            <Monitor />
          </span>
          <div class="screen-observation-copy">
            <div class="screen-observation-title-row">
              <strong>主动消息屏幕观察</strong>
              <span class="status-badge">
                {{ live2DProactiveScreenObservationEnabled ? '已开启' : '未开启' }}
              </span>
            </div>
            <p>开启后，每次周期主动互动前都会观察所选窗口，再决定是否发送消息。</p>
          </div>

          <button
            class="screen-observation-toggle"
            :class="{ active: live2DProactiveScreenObservationEnabled }"
            type="button"
            role="switch"
            :aria-checked="live2DProactiveScreenObservationEnabled"
            :aria-label="
              live2DProactiveScreenObservationEnabled
                ? '关闭主动消息屏幕观察'
                : '开启主动消息屏幕观察'
            "
            @click="toggleScreenObservation"
          >
            <span class="toggle-track" aria-hidden="true">
              <span class="toggle-thumb"></span>
            </span>
            <span>{{ live2DProactiveScreenObservationEnabled ? '开启' : '关闭' }}</span>
          </button>
        </div>

        <ScreenObservationWindowPicker
          :character-id="characterId"
          :enabled="live2DProactiveScreenObservationEnabled"
          class="screen-observation-window-picker"
        />

        <div class="privacy-note">
          <Lock class="privacy-note-icon" aria-hidden="true" />
          <div class="privacy-note-content">
            <span>
              截图仅用于 AI
              屏幕内容与连续变化分析，不作其他用途。固定窗口模式会在目标位于后台时按主动消息频率截图，但不是实时录屏；目标最小化后若系统无法捕获，或已关闭、不可用时暂停。图像全程在内存中流转分析、零磁盘落盘，连续判断仅保留轻量文本摘要，你可以随时关闭观察。
            </span>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, h, onMounted, ref } from 'vue'
import { Lock, Monitor } from '@element-plus/icons-vue'
import { confirmDialog } from '@renderer/utils/uiFeedback'

import { PIXEL_PET_STYLE_OPTIONS } from '@renderer/assets/pixel-pets/pixelPetManifest'
import PixelPetThumbnail from '@renderer/components/pet/PixelPetThumbnail.vue'
import type { Live2DProactiveFrequencyMode } from '@renderer/types/characterServiceType'
import { DEFAULT_LIVE2D_MODEL_ID, type Live2DModelId } from '@shared/live2dModelContract'
import {
  DEFAULT_PIXEL_PET_STYLE,
  modelIdToPixelStyle,
  pixelStyleToModelId,
  type PixelPetStyle
} from '@shared/petRendererContract'
import { getSpeciesRecommendedSchedule } from '@renderer/views/Contacts/features/character-profile/personaTemplates'
import ScreenObservationWindowPicker from './ScreenObservationWindowPicker.vue'

const LIVE2D_PROACTIVE_FREQUENCY_OPTIONS: ReadonlyArray<{
  mode: Live2DProactiveFrequencyMode
  label: string
  description: string
}> = [
  { mode: 'low', label: '低频', description: '每 60 分钟检查一次，80% 概率' },
  { mode: 'medium', label: '中频', description: '每 30 分钟检查一次，80% 概率' },
  { mode: 'high', label: '高频', description: '每 10 分钟检查一次，80% 概率' },
  { mode: 'custom', label: '自定义', description: '自定义间隔和概率，最低 1 分钟' },
  { mode: 'silent', label: '静默', description: '不自动主动说话' }
]

interface Props {
  characterId?: number | null
  personalityTraits: string
  speakingStyle: string
  systemPrompt: string
  chunkSecondsPerChar: number
  chunkMinDelaySeconds: number
  chunkMaxDelaySeconds: number
  mergeWindowSeconds: number
  live2DModelId: Live2DModelId
  live2DProactiveFrequencyMode: Live2DProactiveFrequencyMode
  live2DProactiveCustomIntervalMinutes: number
  live2DProactiveCustomProbability: number
  live2DProactiveScreenObservationEnabled: boolean
  live2DQuietHoursEnabled: boolean
  live2DQuietHoursStartHour: number
  live2DQuietHoursEndHour: number
}

const props = defineProps<Props>()
const pixelPetStyleOptions = PIXEL_PET_STYLE_OPTIONS
const live2DProactiveFrequencyOptions = LIVE2D_PROACTIVE_FREQUENCY_OPTIONS
const defaultPixelStyle = ref<PixelPetStyle>(DEFAULT_PIXEL_PET_STYLE)

const emit = defineEmits<{
  (event: 'update:personalityTraits', value: string): void
  (event: 'update:speakingStyle', value: string): void
  (event: 'update:systemPrompt', value: string): void
  (event: 'update:chunkSecondsPerChar', value: number): void
  (event: 'update:chunkMinDelaySeconds', value: number): void
  (event: 'update:chunkMaxDelaySeconds', value: number): void
  (event: 'update:mergeWindowSeconds', value: number): void
  (event: 'update:live2DModelId', value: Live2DModelId): void
  (event: 'update:live2DProactiveFrequencyMode', value: Live2DProactiveFrequencyMode): void
  (event: 'update:live2DProactiveCustomIntervalMinutes', value: number): void
  (event: 'update:live2DProactiveCustomProbability', value: number): void
  (event: 'update:live2DProactiveScreenObservationEnabled', value: boolean): void
  (event: 'update:live2DQuietHoursEnabled', value: boolean): void
  (event: 'update:live2DQuietHoursStartHour', value: number): void
  (event: 'update:live2DQuietHoursEndHour', value: number): void
}>()

const personalityTraitsModel = computed({
  get: () => props.personalityTraits,
  set: (value: string) => emit('update:personalityTraits', value)
})

const speakingStyleModel = computed({
  get: () => props.speakingStyle,
  set: (value: string) => emit('update:speakingStyle', value)
})

const systemPromptModel = computed({
  get: () => props.systemPrompt,
  set: (value: string) => emit('update:systemPrompt', value)
})

const chunkSecondsPerCharModel = computed({
  get: () => props.chunkSecondsPerChar,
  set: (value: number) => emit('update:chunkSecondsPerChar', value)
})

const chunkMinDelaySecondsModel = computed({
  get: () => props.chunkMinDelaySeconds,
  set: (value: number) => emit('update:chunkMinDelaySeconds', value)
})

const chunkMaxDelaySecondsModel = computed({
  get: () => props.chunkMaxDelaySeconds,
  set: (value: number) => emit('update:chunkMaxDelaySeconds', value)
})

const mergeWindowSecondsModel = computed({
  get: () => props.mergeWindowSeconds,
  set: (value: number) => emit('update:mergeWindowSeconds', value)
})

const isDefaultSentinel = computed(() => props.live2DModelId === DEFAULT_LIVE2D_MODEL_ID)

const activePixelStyle = computed<PixelPetStyle>(
  () => modelIdToPixelStyle(props.live2DModelId) ?? defaultPixelStyle.value
)

const speciesScheduleRecommendation = computed(() =>
  getSpeciesRecommendedSchedule(props.live2DModelId)
)

function selectPixelStyle(style: PixelPetStyle): void {
  emit('update:live2DModelId', pixelStyleToModelId(style))
}

function applySpeciesRecommendedSchedule(): void {
  const recommended = speciesScheduleRecommendation.value
  if (!recommended) return
  emit('update:live2DProactiveFrequencyMode', recommended.frequencyMode)
  emit('update:live2DQuietHoursEnabled', recommended.quietHoursEnabled)
  emit('update:live2DQuietHoursStartHour', recommended.quietHoursStartHour)
  emit('update:live2DQuietHoursEndHour', recommended.quietHoursEndHour)
}

onMounted(() => {
  void window.api?.live2dPet
    ?.getSyncSnapshot()
    .then((snapshot) => {
      defaultPixelStyle.value = snapshot.rendererPreferences.defaultPixelStyle
    })
    .catch(() => undefined)
})

const live2DProactiveFrequencyModeModel = computed({
  get: () => props.live2DProactiveFrequencyMode,
  set: (value: Live2DProactiveFrequencyMode) => emit('update:live2DProactiveFrequencyMode', value)
})

const live2DProactiveCustomIntervalMinutesModel = computed({
  get: () => props.live2DProactiveCustomIntervalMinutes,
  set: (value: number) => emit('update:live2DProactiveCustomIntervalMinutes', value)
})

const live2DProactiveCustomProbabilityModel = computed({
  get: () => props.live2DProactiveCustomProbability,
  set: (value: number) => emit('update:live2DProactiveCustomProbability', value)
})

const live2DQuietHoursEnabledModel = computed({
  get: () => props.live2DQuietHoursEnabled,
  set: (value: boolean) => emit('update:live2DQuietHoursEnabled', value)
})

const live2DQuietHoursStartHourModel = computed({
  get: () => props.live2DQuietHoursStartHour,
  set: (value: number) => emit('update:live2DQuietHoursStartHour', value)
})

const live2DQuietHoursEndHourModel = computed({
  get: () => props.live2DQuietHoursEndHour,
  set: (value: number) => emit('update:live2DQuietHoursEndHour', value)
})

const hourOptions = Array.from({ length: 24 }, (_, hour) => hour)

function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

const activeFrequencyDescription = computed(() => {
  return (
    live2DProactiveFrequencyOptions.find(
      (option) => option.mode === props.live2DProactiveFrequencyMode
    )?.description ?? ''
  )
})

async function toggleScreenObservation(): Promise<void> {
  if (props.live2DProactiveScreenObservationEnabled) {
    emit('update:live2DProactiveScreenObservationEnabled', false)
    return
  }

  try {
    await confirmDialog(
      h('div', { class: 'screen-observation-consent-content' }, [
        h(
          'p',
          '开启后，桌宠会在每次周期主动互动前，按你选择的窗口范围截图并交给 AI 进行内容分析。'
        ),
        h(
          'p',
          '若选择固定窗口，切到其他应用后仍会按主动消息频率截取该目标；这不是实时录屏，目标窗口最小化后若系统无法捕获，或已关闭、不可用时会暂停观察。'
        ),
        h(
          'p',
          '图像全程在内存中流转分析，不会写入本地或服务端磁盘；后续连续判断仅保留轻量文本摘要，不会留存原始截图。'
        ),
        h('div', { class: 'screen-observation-consent-warning' }, [
          h('strong', '介意屏幕被截取时，请勿开启。'),
          h('span', '开启前，请确认屏幕中没有你不希望被分析的敏感内容。')
        ]),
        h('ul', [
          h('li', '截图仅用于屏幕内容与连续变化分析，不会作为其他任何用途'),
          h('li', '你可以随时关闭此开关暂停后续观察'),
          h('li', '服务端不落盘保存任何原始截图图像')
        ])
      ]),
      '开启屏幕观察？',
      {
        confirmButtonText: '了解并开启',
        cancelButtonText: '暂不开启',
        type: 'warning',
        customClass: 'screen-observation-consent-dialog',
        closeOnClickModal: false
      }
    )
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') {
      console.error('Failed to confirm screen observation consent.', error)
    }
    return
  }

  emit('update:live2DProactiveScreenObservationEnabled', true)
}
</script>

<style scoped>
.card {
  height: auto;
  max-height: none;
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 0;
  box-sizing: border-box;
  overflow: visible;
}

.card-header {
  padding-bottom: 12px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--em-border);
}

.card-kicker {
  display: block;
  margin-bottom: 4px;
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 700;
}

.card h2 {
  margin: 0;
  font-size: 18px;
  color: var(--em-text);
}

.form-section {
  display: grid;
  gap: 12px;
}

.form-section + .form-section {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--em-border);
}

.form-section h3 {
  margin: 0;
  color: var(--em-text);
  font-size: 14px;
  font-weight: 800;
}

.field {
  display: grid;
  gap: 6px;
}

.field label {
  color: var(--em-text-soft);
  font-weight: 600;
  font-size: 13px;
}

.field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

input,
select,
textarea {
  width: 100%;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  padding: 9px 12px;
  font-size: var(--em-font-base);
  outline: none;
  box-sizing: border-box;
  font-family: inherit;
  background: var(--em-panel);
  color: var(--em-text);
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

input,
select {
  height: var(--em-control-h-lg);
  padding: 0 12px;
}

input::placeholder,
textarea::placeholder {
  color: var(--em-muted-2);
}

input:focus,
select:focus,
textarea:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:global(html[data-theme='dark']) input:focus,
:global(html[data-theme='dark']) select:focus,
:global(html[data-theme='dark']) textarea:focus {
  box-shadow: 0 0 0 3px rgba(108, 142, 255, 0.22);
}

textarea {
  resize: vertical;
  min-height: 92px;
}

.number-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.compact-number-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.number-field {
  position: relative;
}

.number-field input {
  padding-right: 42px;
}

.number-field span {
  position: absolute;
  right: 12px;
  bottom: 10px;
  color: var(--em-muted);
  font-size: 12px;
  pointer-events: none;
}

.field-hint {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.45;
}

.pixel-style-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.pixel-style-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  color: var(--em-text);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.pixel-style-card:hover {
  border-color: var(--em-border-strong);
  background: var(--em-panel-soft);
}

.pixel-style-card.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
  box-shadow: 0 4px 12px color-mix(in srgb, var(--em-accent) 16%, transparent);
}

.pixel-style-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.pixel-style-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.pixel-style-title strong {
  font-size: 13px;
  color: var(--em-text);
}

.pixel-style-copy small {
  font-size: 11px;
  color: var(--em-muted);
  line-height: 1.35;
}

.pixel-default-badge {
  padding: 1px 6px;
  border-radius: var(--em-radius-pill);
  font-size: 10px;
  font-weight: 700;
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.species-schedule-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 11px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
  font-size: 12px;
  line-height: 1.45;
}

.species-schedule-btn {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 10px;
  border: 1px solid color-mix(in srgb, var(--em-accent) 36%, var(--em-border));
  border-radius: var(--em-radius-sm);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.species-schedule-btn:hover {
  background: var(--em-accent);
  color: #ffffff;
}

.screen-observation-card {
  display: grid;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: color-mix(in srgb, var(--em-panel-soft) 58%, var(--em-panel));
  transition:
    border-color var(--em-duration-normal) ease,
    box-shadow var(--em-duration-normal) ease,
    background var(--em-duration-normal) ease;
}

.screen-observation-card.enabled {
  border-color: color-mix(in srgb, var(--em-accent) 44%, var(--em-border));
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--em-accent-soft) 64%, var(--em-panel)),
    var(--em-panel)
  );
  box-shadow: var(--em-shadow-card);
}

.screen-observation-main {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}

.screen-observation-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.screen-observation-icon svg {
  width: 21px;
  height: 21px;
}

.screen-observation-copy {
  min-width: 0;
}

.screen-observation-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.screen-observation-title-row strong {
  color: var(--em-text);
  font-size: 14px;
}

.screen-observation-copy p {
  margin: 5px 0 0;
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.5;
}

.status-badge {
  padding: 2px 7px;
  border-radius: var(--em-radius-pill);
  color: var(--em-muted);
  background: color-mix(in srgb, var(--em-panel-soft) 80%, var(--em-border));
  font-size: 11px;
  font-weight: 700;
}

.enabled .status-badge {
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.screen-observation-toggle {
  min-width: 84px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-pill);
  padding: 7px 10px 7px 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  color: var(--em-text-soft);
  background: var(--em-panel-soft);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition:
    color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    transform var(--em-duration-fast) ease;
}

.screen-observation-toggle:hover {
  border-color: var(--em-border-strong);
  background: var(--em-panel);
  transform: translateY(-1px);
}

.screen-observation-toggle:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.screen-observation-toggle.active {
  border-color: transparent;
  color: #ffffff;
  background: var(--em-accent-hover);
}

.toggle-track {
  position: relative;
  width: 27px;
  height: 16px;
  border-radius: var(--em-radius-pill);
  background: var(--em-border-strong);
  transition: background var(--em-duration-fast) ease;
}

.toggle-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(30, 40, 65, 0.28);
  transition: transform var(--em-duration-fast) ease;
}

.screen-observation-toggle.active .toggle-track {
  background: rgba(255, 255, 255, 0.35);
}

.screen-observation-toggle.active .toggle-thumb {
  transform: translateX(11px);
}

.privacy-note {
  min-height: 32px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  padding: 8px 10px;
  display: flex;
  align-items: flex-start;
  gap: 7px;
  color: var(--em-muted);
  background: var(--em-panel-soft);
  font-size: 11px;
  line-height: 1.45;
}

.privacy-note-icon {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  margin-top: 1px;
  color: var(--em-accent-strong);
}

.privacy-note-content {
  display: grid;
  gap: 10px;
}

:global(.screen-observation-consent-dialog) {
  max-width: 460px;
  border-radius: 16px;
  padding: 20px;
}

:global(.screen-observation-consent-content) {
  color: var(--em-text-soft);
  font-size: 14px;
  line-height: 1.65;
}

:global(.screen-observation-consent-content > p) {
  margin: 0 0 12px;
}

:global(.screen-observation-consent-warning) {
  border: 1px solid var(--em-warning-border);
  border-radius: var(--em-radius-sm);
  padding: 10px 12px;
  display: grid;
  gap: 2px;
  color: var(--em-warning);
  background: var(--em-warning-soft);
}

:global(.screen-observation-consent-warning strong) {
  color: var(--em-warning);
}

:global(.screen-observation-consent-content ul) {
  margin: 12px 0 0;
  padding-left: 20px;
}

:global(.screen-observation-consent-content li + li) {
  margin-top: 4px;
}

@media (max-width: 960px) {
  .field-row,
  .number-grid,
  .pixel-style-grid {
    grid-template-columns: 1fr;
  }

  .screen-observation-main {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .screen-observation-toggle {
    grid-column: 1 / -1;
    justify-self: stretch;
  }
}

@media (prefers-reduced-motion: reduce) {
  input,
  select,
  textarea,
  .pixel-style-card,
  .screen-observation-card,
  .screen-observation-toggle,
  .toggle-track,
  .toggle-thumb {
    transition: none;
  }

  .screen-observation-toggle:hover {
    transform: none;
  }
}
</style>
