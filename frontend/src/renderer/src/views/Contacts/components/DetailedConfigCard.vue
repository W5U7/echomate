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

      <div v-if="live2dUiEnabled" class="field">
        <label>渲染模式</label>
        <div class="renderer-mode-switch" role="tablist" aria-label="桌宠渲染模式">
          <button
            type="button"
            class="renderer-mode-btn"
            :class="{ active: rendererTab === 'pixel' }"
            :aria-selected="rendererTab === 'pixel'"
            @click="switchRendererTab('pixel')"
          >
            像素桌宠（默认）
          </button>
          <button
            type="button"
            class="renderer-mode-btn"
            :class="{ active: rendererTab === 'live2d' }"
            :aria-selected="rendererTab === 'live2d'"
            @click="switchRendererTab('live2d')"
          >
            Live2D 模型
          </button>
        </div>
      </div>

      <div v-if="!live2dUiEnabled || rendererTab === 'pixel'" class="field">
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
      </div>

      <div v-else-if="live2dUiEnabled" class="field">
        <label>Live2D 模型</label>
        <select v-model="live2DSelectModel" :disabled="live2DModelOptions.length === 0">
          <option v-if="uninstalledExplicitLive2DModelId" :value="uninstalledExplicitLive2DModelId">
            {{ uninstalledExplicitLive2DModelId }}（未安装）
          </option>
          <option
            v-if="live2DModelOptions.length === 0 && !uninstalledExplicitLive2DModelId"
            value=""
            disabled
          >
            未安装模型
          </option>
          <option v-for="option in live2DModelOptions" :key="option.id" :value="option.id">
            {{ option.label }}
          </option>
        </select>
        <p v-if="live2DModelOptions.length === 0" class="field-hint">
          未安装 Live2D 模型；保存时将保留原桌宠配置。如需使用请按 docs/live2d-setup.md 放入 Cubism
          Core 与 manifest.json。
        </p>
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
          :enabled="live2DProactiveScreenObservationEnabled"
          class="screen-observation-window-picker"
        />

        <div class="privacy-note">
          <Lock class="privacy-note-icon" aria-hidden="true" />
          <div class="privacy-note-content">
            <span>
              截图仅用于 AI
              屏幕内容与连续变化分析，不作其他用途。固定窗口模式会在目标位于后台时按主动消息频率截图，但不是实时录屏；目标最小化后若系统无法捕获，或已关闭、不可用时暂停。生产环境会在分析结束、失败或取消后自动删除原图；连续判断仅保留摘要与不可逆指纹。你也可以随时关闭观察，或立即清理此前保留的原图。
            </span>
            <button
              class="screen-observation-toggle privacy-cleanup-button"
              type="button"
              :disabled="privacyCleanupPending"
              @click="handlePrivacyCleanup"
            >
              {{ privacyCleanupPending ? '清理中…' : '删除已保留原图' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, h, onMounted, ref, watch } from 'vue'
import { Lock, Monitor } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'

import { PIXEL_PET_STYLE_OPTIONS } from '@renderer/assets/pixel-pets/pixelPetManifest'
import PixelPetThumbnail from '@renderer/components/pet/PixelPetThumbnail.vue'
import { LIVE2D_PROACTIVE_FREQUENCY_OPTIONS } from '@renderer/services/live2dProactiveFrequency'
import {
  DEFAULT_INSTALLED_LIVE2D_MODEL_ID,
  DEFAULT_LIVE2D_MODEL_ID,
  LIVE2D_MODEL_OPTIONS,
  type Live2DModelId
} from '@renderer/services/live2dModelRegistry'
import { deleteScreenObservationImagesByCharacter } from '@renderer/services/screenObservationService'
import type { Live2DProactiveFrequencyMode } from '@renderer/types/characterServiceType'
import {
  DEFAULT_PIXEL_PET_STYLE,
  LIVE2D_UI_ENABLED,
  isPixelPetModelId,
  modelIdToPixelStyle,
  pixelStyleToModelId,
  type PetRendererType,
  type PixelPetStyle
} from '@shared/petRendererContract'
import ScreenObservationWindowPicker from './ScreenObservationWindowPicker.vue'

interface Props {
  characterId: number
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
}

const props = defineProps<Props>()
const privacyCleanupPending = ref(false)
const live2DModelOptions = LIVE2D_MODEL_OPTIONS
const pixelPetStyleOptions = PIXEL_PET_STYLE_OPTIONS
const live2DProactiveFrequencyOptions = LIVE2D_PROACTIVE_FREQUENCY_OPTIONS
const live2dUiEnabled = LIVE2D_UI_ENABLED
const defaultPixelStyle = ref<PixelPetStyle>(DEFAULT_PIXEL_PET_STYLE)

function resolveTabForModelId(modelId: Live2DModelId): PetRendererType {
  if (!LIVE2D_UI_ENABLED) return 'pixel'
  return !isPixelPetModelId(modelId) && modelId !== DEFAULT_LIVE2D_MODEL_ID ? 'live2d' : 'pixel'
}

const rendererTab = ref<PetRendererType>(resolveTabForModelId(props.live2DModelId))
const lastPixelStyle = ref<PixelPetStyle>(
  modelIdToPixelStyle(props.live2DModelId) ?? DEFAULT_PIXEL_PET_STYLE
)
const lastLive2DModelId = ref<Live2DModelId | null>(
  resolveTabForModelId(props.live2DModelId) === 'live2d' ? props.live2DModelId : null
)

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

const uninstalledExplicitLive2DModelId = computed<Live2DModelId | null>(() => {
  if (isPixelPetModelId(props.live2DModelId) || props.live2DModelId === DEFAULT_LIVE2D_MODEL_ID) {
    return null
  }
  return live2DModelOptions.some((option) => option.id === props.live2DModelId)
    ? null
    : props.live2DModelId
})

const live2DSelectModel = computed({
  get: () => {
    if (isPixelPetModelId(props.live2DModelId) || props.live2DModelId === DEFAULT_LIVE2D_MODEL_ID) {
      return ''
    }
    return props.live2DModelId
  },
  set: (value: string) => {
    if (!value) return
    lastLive2DModelId.value = value as Live2DModelId
    emit('update:live2DModelId', value as Live2DModelId)
  }
})

function selectPixelStyle(style: PixelPetStyle): void {
  lastPixelStyle.value = style
  emit('update:live2DModelId', pixelStyleToModelId(style))
}

function switchRendererTab(nextTab: PetRendererType): void {
  if (!LIVE2D_UI_ENABLED && nextTab === 'live2d') return
  if (rendererTab.value === nextTab) return
  rendererTab.value = nextTab

  if (nextTab === 'pixel') {
    emit('update:live2DModelId', pixelStyleToModelId(lastPixelStyle.value))
    return
  }

  if (live2DModelOptions.length > 0) {
    const candidate =
      lastLive2DModelId.value ?? DEFAULT_INSTALLED_LIVE2D_MODEL_ID ?? live2DModelOptions[0].id
    lastLive2DModelId.value = candidate
    emit('update:live2DModelId', candidate)
  }
}

watch(
  () => props.characterId,
  () => {
    const nextTab = resolveTabForModelId(props.live2DModelId)
    rendererTab.value = nextTab
    lastPixelStyle.value = modelIdToPixelStyle(props.live2DModelId) ?? defaultPixelStyle.value
    lastLive2DModelId.value = nextTab === 'live2d' ? props.live2DModelId : null
  }
)

watch(
  () => props.live2DModelId,
  (nextModelId) => {
    const parsedPixel = modelIdToPixelStyle(nextModelId)
    if (parsedPixel) {
      lastPixelStyle.value = parsedPixel
      rendererTab.value = 'pixel'
      return
    }
    if (nextModelId !== DEFAULT_LIVE2D_MODEL_ID) {
      lastLive2DModelId.value = nextModelId
      rendererTab.value = LIVE2D_UI_ENABLED ? 'live2d' : 'pixel'
    }
  }
)

onMounted(() => {
  void window.api?.live2dPet
    ?.getRendererPreferences()
    .then((preferences) => {
      defaultPixelStyle.value = preferences.defaultPixelStyle
      if (isDefaultSentinel.value) {
        lastPixelStyle.value = preferences.defaultPixelStyle
      }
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
    await ElMessageBox.confirm(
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
          '生产环境会在每次分析结束、失败或取消后自动删除原图；后续连续判断使用已保存的摘要与不可逆指纹，不会再次发送旧原图。'
        ),
        h('div', { class: 'screen-observation-consent-warning' }, [
          h('strong', '介意屏幕被截取时，请勿开启。'),
          h('span', '开启前，请确认屏幕中没有你不希望被分析的敏感内容。')
        ]),
        h('ul', [
          h('li', '截图仅用于屏幕内容与连续变化分析，不会作为其他任何用途'),
          h('li', '你可以随时关闭此开关暂停后续观察，也可以在本页立即删除此前保留的原图'),
          h('li', '仅在明确启用的开发调试环境中，诊断负载和原图才会被保留供排查')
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

async function handlePrivacyCleanup(): Promise<void> {
  try {
    await ElMessageBox.confirm(
      '将删除这位伙伴所有已完成屏幕观察所保留的原图。分析摘要会继续保留，是否继续？',
      '删除屏幕观察原图',
      {
        confirmButtonText: '删除原图',
        cancelButtonText: '取消',
        type: 'warning'
      }
    )
  } catch (error) {
    if (error !== 'cancel' && error !== 'close') {
      console.error('Failed to confirm screen observation image cleanup.', error)
    }
    return
  }

  privacyCleanupPending.value = true
  try {
    const result = await deleteScreenObservationImagesByCharacter(props.characterId)
    ElMessage.success(
      result.deleted_images > 0 ? `已删除 ${result.deleted_images} 张原图` : '没有需要删除的原图'
    )
  } catch (error) {
    console.error('Failed to delete retained screen observation images.', error)
    ElMessage.error('删除失败，请稍后重试')
  } finally {
    privacyCleanupPending.value = false
  }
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
  border-radius: 8px;
  padding: 9px 12px;
  font-size: 14px;
  outline: none;
  box-sizing: border-box;
  font-family: inherit;
  background: #fff;
}

input:focus,
textarea:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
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

.renderer-mode-switch {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.renderer-mode-btn {
  height: 36px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: #ffffff;
  color: var(--em-text-soft);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    color 0.16s ease;
}

.renderer-mode-btn:hover {
  border-color: rgba(82, 119, 255, 0.36);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.renderer-mode-btn.active {
  border-color: var(--em-accent);
  background: var(--em-accent);
  color: #ffffff;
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
  border-radius: 10px;
  background: #ffffff;
  color: var(--em-text);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    box-shadow 0.16s ease;
}

.pixel-style-card:hover {
  border-color: rgba(82, 119, 255, 0.36);
  background: rgba(82, 119, 255, 0.04);
}

.pixel-style-card.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
  box-shadow: 0 4px 12px rgba(82, 119, 255, 0.12);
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
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  color: var(--em-accent-strong);
  background: rgba(82, 119, 255, 0.14);
}

.screen-observation-card {
  display: grid;
  gap: 12px;
  padding: 15px;
  border: 1px solid var(--em-border);
  border-radius: 12px;
  background: linear-gradient(135deg, rgba(248, 250, 255, 0.96), rgba(255, 255, 255, 0.98));
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    background 0.2s ease;
}

.screen-observation-card.enabled {
  border-color: rgba(82, 119, 255, 0.42);
  background: linear-gradient(135deg, rgba(82, 119, 255, 0.09), rgba(255, 255, 255, 0.98));
  box-shadow: 0 8px 22px rgba(50, 77, 154, 0.08);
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
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--em-accent-strong);
  background: rgba(82, 119, 255, 0.12);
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
  border-radius: 999px;
  color: var(--em-muted);
  background: rgba(120, 130, 150, 0.11);
  font-size: 11px;
  font-weight: 700;
}

.enabled .status-badge {
  color: var(--em-accent-strong);
  background: rgba(82, 119, 255, 0.13);
}

.screen-observation-toggle {
  min-width: 84px;
  border: 0;
  border-radius: 999px;
  padding: 7px 10px 7px 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  color: var(--em-text-soft);
  background: rgba(120, 130, 150, 0.12);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition:
    color 0.2s ease,
    background 0.2s ease,
    transform 0.2s ease;
}

.screen-observation-toggle:hover {
  background: rgba(120, 130, 150, 0.18);
  transform: translateY(-1px);
}

.screen-observation-toggle:focus-visible {
  outline: 3px solid rgba(82, 119, 255, 0.22);
  outline-offset: 2px;
}

.screen-observation-toggle.active {
  color: #fff;
  background: var(--em-accent-strong);
}

.toggle-track {
  position: relative;
  width: 27px;
  height: 16px;
  border-radius: 999px;
  background: rgba(95, 105, 125, 0.3);
  transition: background 0.2s ease;
}

.toggle-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(30, 40, 65, 0.28);
  transition: transform 0.2s ease;
}

.screen-observation-toggle.active .toggle-track {
  background: rgba(255, 255, 255, 0.35);
}

.screen-observation-toggle.active .toggle-thumb {
  transform: translateX(11px);
}

.privacy-note {
  min-height: 32px;
  border-radius: 8px;
  padding: 8px 10px;
  display: flex;
  align-items: flex-start;
  gap: 7px;
  color: var(--em-muted);
  background: rgba(115, 126, 150, 0.08);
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

.privacy-cleanup-button {
  color: var(--em-danger);
  justify-self: start;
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
  border: 1px solid rgba(230, 162, 60, 0.3);
  border-radius: 10px;
  padding: 10px 12px;
  display: grid;
  gap: 2px;
  color: #8a5a12;
  background: rgba(230, 162, 60, 0.1);
}

:global(.screen-observation-consent-warning strong) {
  color: #75480b;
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
</style>
