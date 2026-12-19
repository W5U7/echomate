<template>
  <div class="ai-config-stack">
    <div v-if="loading && !overview" class="loading-wrap">
      <StateBlock title="正在加载模型与密钥配置" tone="loading" />
    </div>

    <div v-else-if="loadError" class="loading-wrap">
      <StateBlock title="加载模型配置失败" :description="loadError" tone="danger">
        <div class="state-actions">
          <button type="button" class="secondary-button" @click="loadOverview">重试</button>
        </div>
      </StateBlock>
    </div>

    <template v-else-if="overview">
      <section class="settings-section">
        <div class="section-head">
          <h2>自定义密钥路由策略</h2>
          <p>
            支持仅为文本对话或屏幕观察单独配置密钥（部分槽位
            BYOK）；未配置槽位自动使用平台默认配置。密钥经服务端加密存储，保存后永不回显完整明文。
          </p>
        </div>

        <button
          type="button"
          class="toggle-row"
          :class="{
            active: overview.fallback_to_platform_enabled && overview.platform_default_available
          }"
          :disabled="savingRouting || !overview.platform_default_available"
          :aria-pressed="overview.fallback_to_platform_enabled"
          @click="toggleFallback"
        >
          <span class="toggle-copy">
            <strong>自定义 Key 不可用时自动回退至平台默认配置</strong>
            <small v-if="overview.platform_default_available">
              开启后，当您的 Key 返回 401/402/429
              或网络超时时，将自动使用平台默认额度保障对话不中断；关闭则严格仅使用自定义 Key。
            </small>
            <small v-else>
              当前后端未配置平台默认兜底 Key，所有槽位仅支持使用您配置的自定义密钥。
            </small>
          </span>
          <span
            class="pill-switch"
            :class="{
              active: overview.fallback_to_platform_enabled && overview.platform_default_available
            }"
            aria-hidden="true"
          >
            <span class="pill-thumb"></span>
          </span>
        </button>
      </section>

      <section v-for="slotView in overview.slots" :key="slotView.slot" class="settings-section">
        <div class="slot-header">
          <div class="section-head compact-head">
            <h2>
              {{ slotView.slot === 'text_primary' ? '对话与记忆主模型' : '屏幕观察视觉模型' }}
            </h2>
            <p>
              {{
                slotView.slot === 'text_primary'
                  ? '用于角色对话、记忆提取与历史摘要（平台默认：DeepSeek）。'
                  : '用于桌面主动屏幕观察的多模态视觉理解（平台默认：阿里云百炼 Qwen-VL）。'
              }}
            </p>
          </div>

          <span class="status-pill" :class="slotStatusTone(slotView)">
            <span class="status-dot" aria-hidden="true"></span>
            {{ slotStatusLabel(slotView) }}
          </span>
        </div>

        <!-- State B: Inline Create / Edit Form -->
        <form
          v-if="editingSlot === slotView.slot"
          class="slot-form"
          novalidate
          @submit.prevent="submitSlotForm(slotView)"
        >
          <label class="field">
            <span>服务商预设</span>
            <div class="select-shell">
              <select
                v-model="draft.provider_preset"
                :disabled="slotBusy"
                @change="handlePresetChange(slotView.slot)"
              >
                <option
                  v-for="option in getPresetsForSlot(slotView.slot)"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </option>
              </select>
            </div>
            <small v-if="activePresetHint(slotView.slot)" class="field-hint info">
              {{ activePresetHint(slotView.slot) }}
            </small>
          </label>

          <label class="field">
            <span>接口地址（Base URL）</span>
            <input
              ref="baseUrlInputRef"
              v-model="draft.base_url"
              type="url"
              autocomplete="off"
              spellcheck="false"
              :class="{ invalid: Boolean(formErrors.base_url) }"
              :disabled="slotBusy"
              placeholder="例如：https://api.deepseek.com/v1"
              @input="onDraftFieldMutated"
              @blur="runClientValidation(slotView)"
            />
            <small v-if="formErrors.base_url" class="field-hint error">
              {{ formErrors.base_url }}
            </small>
            <small v-else-if="formWarnings.base_url" class="field-hint info">
              {{ formWarnings.base_url }}
            </small>
            <small
              v-else-if="draft.provider_preset === 'custom' && !overview.allow_private_endpoints"
              class="field-hint"
            >
              当前云端模式不允许访问 localhost 或内网 IP；本地/自托管后端可放行本机模型服务。
            </small>
          </label>

          <div class="field">
            <label :for="`model-${slotView.slot}`">
              <span>模型名称（Model ID）</span>
            </label>
            <input
              :id="`model-${slotView.slot}`"
              ref="modelInputRef"
              v-model="draft.model"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :class="{ invalid: Boolean(formErrors.model) }"
              :disabled="slotBusy"
              :placeholder="slotView.platform_default_model"
              @input="onDraftFieldMutated"
              @blur="runClientValidation(slotView)"
            />
            <div v-if="suggestedModels(slotView.slot).length" class="model-chips">
              <button
                v-for="modelName in suggestedModels(slotView.slot)"
                :key="modelName"
                type="button"
                class="model-chip"
                :class="{ active: draft.model.trim() === modelName }"
                :disabled="slotBusy"
                @click="applySuggestedModel(modelName)"
              >
                {{ modelName }}
              </button>
            </div>
            <small v-if="formErrors.model" class="field-hint error">
              {{ formErrors.model }}
            </small>
          </div>

          <label class="field">
            <span>API Key</span>
            <div class="input-with-toggle">
              <input
                ref="apiKeyInputRef"
                v-model="draft.api_key"
                :type="showSecret ? 'text' : 'password'"
                autocomplete="off"
                spellcheck="false"
                :class="{ invalid: Boolean(formErrors.api_key) }"
                :disabled="slotBusy"
                :placeholder="
                  slotView.has_custom_key
                    ? '留空表示保持现有密钥不变，输入新值将原子替换'
                    : '请输入对应服务商的 API Key'
                "
                @paste="handleKeyPaste"
                @input="onKeyInput"
                @focus="cancelAutoHideTimer"
                @blur="handleKeyBlur(slotView)"
              />
              <button
                type="button"
                class="visibility-btn"
                :disabled="slotBusy"
                :aria-label="showSecret ? '隐藏密钥' : '显示密钥'"
                @click="toggleSecretVisibility"
              >
                <component :is="showSecret ? Hide : View" class="toggle-icon" />
              </button>
            </div>
            <small v-if="formErrors.api_key" class="field-hint error">
              {{ formErrors.api_key }}
            </small>
            <small v-else-if="cleanedKeyNotice" class="field-hint info">
              {{ cleanedKeyNotice }}
            </small>
            <small v-else-if="formWarnings.api_key" class="field-hint warning">
              {{ formWarnings.api_key }}
            </small>
            <small v-else class="field-hint">
              {{
                slotView.has_custom_key
                  ? '仅输入新密钥时替换；保存后永不回显完整明文。'
                  : '密钥仅在服务端加密持久化，保存后仅展示前缀与末四位脱敏标识。'
              }}
            </small>
          </label>

          <div class="compat-box">
            <button
              type="button"
              class="compat-toggle-head"
              :aria-expanded="compatExpanded"
              @click="compatExpanded = !compatExpanded"
            >
              <ArrowDown class="compat-chevron" :class="{ open: compatExpanded }" />
              <span>高级兼容选项（协议参数控制）</span>
            </button>

            <div v-if="compatExpanded" class="compat-body">
              <label v-if="slotView.slot === 'text_primary'" class="compat-check">
                <input
                  v-model="draft.compat_send_thinking"
                  type="checkbox"
                  :disabled="slotBusy"
                  @change="onDraftFieldMutated"
                />
                <span>
                  <strong>发送思考模式参数（thinking）</strong>
                  <small>
                    仅 DeepSeek 及兼容 thinking 扩展字段的网关支持；接入标准 OpenAI
                    或其它兼容接口时请关闭以避免 400/422 报错。
                  </small>
                </span>
              </label>

              <label class="compat-check">
                <input
                  v-model="draft.compat_json_object"
                  type="checkbox"
                  :disabled="slotBusy"
                  @change="onDraftFieldMutated"
                />
                <span>
                  <strong>结构化输出模式（response_format: json_object）</strong>
                  <small>
                    {{
                      slotView.slot === 'text_primary'
                        ? 'EchoMate 对话与记忆提取需要 JSON 输出；若部分本地模型不支持 response_format 参数，可关闭后降级为提示词约束解析。'
                        : '屏幕观察视觉理解需要 JSON 输出；若所选多模态接口不支持 response_format 参数，可关闭后降级为提示词约束解析。'
                    }}
                  </small>
                </span>
              </label>
            </div>
          </div>

          <div v-if="probeFeedback" class="probe-feedback">
            <div v-if="probeFeedback.ok" class="probe-ok-banner">
              <CircleCheck class="probe-icon" />
              <span>{{ probeFeedback.message }}</span>
            </div>
            <StateBlock
              v-else
              title="连通性测试未通过"
              :description="probeFeedback.message"
              tone="danger"
              compact
            />
          </div>

          <div class="form-actions">
            <button
              type="button"
              class="secondary-button"
              :disabled="slotBusy"
              @click="cancelEditSlot"
            >
              取消
            </button>
            <button
              type="button"
              class="secondary-button"
              :disabled="slotBusy"
              @click="handleTestDraft(slotView)"
            >
              <Refresh class="button-icon" />
              {{ testingSlot === slotView.slot ? '测试中...' : '测试连接' }}
            </button>
            <button type="submit" class="primary-button" :disabled="slotBusy">
              <Check class="button-icon" />
              {{ savingSlot === slotView.slot ? '保存中...' : '保存配置' }}
            </button>
          </div>
        </form>

        <!-- State A: Configured Summary Card -->
        <div
          v-else-if="slotView.has_custom_key"
          class="slot-summary-card"
          :class="{ disabled: !slotView.enabled }"
        >
          <dl class="summary-meta">
            <div>
              <dt>服务商</dt>
              <dd>{{ presetLabel(slotView.slot, slotView.provider_preset) }}</dd>
            </div>
            <div>
              <dt>模型名称</dt>
              <dd class="mono">{{ slotView.model }}</dd>
            </div>
            <div class="wide">
              <dt>接口地址</dt>
              <dd class="mono">{{ slotView.base_url }}</dd>
            </div>
            <div class="wide">
              <dt>已保存密钥（永久脱敏）</dt>
              <dd class="key-mask-row">
                <code class="masked-key">{{ slotView.masked_key }}</code>
                <span v-if="slotView.key_fingerprint" class="fp-tag">
                  {{ slotView.key_fingerprint }}
                </span>
                <span v-if="slotView.updated_at" class="updated-time">
                  更新于 {{ formatDateTime(slotView.updated_at) }}
                </span>
                <button
                  type="button"
                  class="inline-copy-btn"
                  @click="copyMaskedKey(slotView.masked_key)"
                >
                  <CopyDocument class="mini-icon" />
                  复制脱敏标识
                </button>
              </dd>
            </div>
          </dl>

          <div class="verification-line">
            <template v-if="slotView.verification_status === 'verified'">
              <CircleCheck class="verify-icon ok" />
              <span>
                连通性通过
                <template v-if="slotView.last_verified_at">
                  · {{ formatDateTime(slotView.last_verified_at) }}
                </template>
                <template v-if="slotView.last_latency_ms !== null">
                  （{{ slotView.last_latency_ms }}ms）
                </template>
              </span>
            </template>
            <template v-else-if="slotView.verification_status === 'failed'">
              <StateBlock
                title="最近一次校验或调用失败"
                :description="slotView.last_error_message || '请点击「立即重测」或替换有效密钥。'"
                tone="danger"
                compact
              />
            </template>
            <template v-else>
              <Warning class="verify-icon warn" />
              <span>配置已保存，但尚未通过连通性测试，建议点击「立即重测」确认可用。</span>
            </template>
          </div>

          <div class="card-actions">
            <button
              type="button"
              class="secondary-button"
              :disabled="testingSlot !== null || savingSlot !== null"
              @click="handleRetestSaved(slotView)"
            >
              <Refresh class="button-icon" />
              {{ testingSlot === slotView.slot ? '测试中...' : '立即重测' }}
            </button>
            <button
              type="button"
              class="secondary-button"
              :disabled="testingSlot !== null || savingSlot !== null"
              @click="openEditSlot(slotView)"
            >
              <Edit class="button-icon" />
              替换密钥 / 编辑
            </button>
            <button
              type="button"
              class="secondary-button"
              :disabled="testingSlot !== null || savingSlot !== null"
              @click="handleToggleSlotEnabled(slotView)"
            >
              {{ slotView.enabled ? '停用' : '重新启用' }}
            </button>
            <button
              type="button"
              class="danger-ghost-button"
              :disabled="testingSlot !== null || savingSlot !== null"
              @click="handleDeleteSlot(slotView)"
            >
              <Delete class="button-icon" />
              清除配置
            </button>
          </div>
        </div>

        <!-- State C: Unconfigured Empty State -->
        <div v-else class="slot-empty-card">
          <p v-if="slotView.platform_default_available">
            当前由平台默认配置（<code>{{ slotView.platform_default_model }}</code
            >）提供服务，无需额外操作即可使用。
          </p>
          <p v-else>当前未配置平台默认 Key，配置自定义 API Key 后即可启用该能力。</p>
          <button
            type="button"
            class="primary-button"
            :disabled="editingSlot !== null"
            @click="openCreateSlot(slotView)"
          >
            <Key class="button-icon" />
            {{
              slotView.slot === 'text_primary' ? '配置自定义对话模型 Key' : '配置自定义视觉模型 Key'
            }}
          </button>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  ArrowDown,
  Check,
  CircleCheck,
  CopyDocument,
  Delete,
  Edit,
  Hide,
  Key,
  Refresh,
  View,
  Warning
} from '@element-plus/icons-vue'

import StateBlock from '@renderer/components/StateBlock.vue'
import {
  deleteLlmSlot,
  getLlmSettingsOverview,
  testLlmSlot,
  updateLlmRouting,
  upsertLlmSlot
} from '@renderer/services/llmSettingsService'
import type {
  LlmProviderPreset,
  LlmSettingsOverview,
  LlmSlotConfigView,
  LlmSlotKey,
  LlmSlotTestResponse
} from '@renderer/types/llmSettingsType'
import { getErrorMessage } from '@renderer/utils'
import { confirmDialog, notify } from '@renderer/utils/uiFeedback'
import {
  getPresetOption,
  getPresetsForSlot,
  presetLabel,
  sanitizeApiKeyInput,
  validateSlotDraft,
  type SlotValidationResult
} from '@renderer/views/Profile/features/ai-config/validation'

const emit = defineEmits<{
  (event: 'dirty-change', dirty: boolean): void
}>()

const loading = ref(false)
const loadError = ref('')
const overview = ref<LlmSettingsOverview | null>(null)
const savingRouting = ref(false)
const editingSlot = ref<LlmSlotKey | null>(null)
const testingSlot = ref<LlmSlotKey | null>(null)
const savingSlot = ref<LlmSlotKey | null>(null)

const showSecret = ref(false)
const compatExpanded = ref(false)
const cleanedKeyNotice = ref('')
const probeFeedback = ref<LlmSlotTestResponse | null>(null)
const lastVerifiedToken = ref<string | null>(null)

const baseUrlInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null)
const modelInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null)
const apiKeyInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null)

let autoHideTimer: ReturnType<typeof setTimeout> | null = null

const draft = reactive({
  provider_preset: 'deepseek' as LlmProviderPreset,
  base_url: '',
  model: '',
  api_key: '',
  compat_send_thinking: true,
  compat_json_object: true
})

const initialSnapshot = ref<{
  provider_preset: LlmProviderPreset
  base_url: string
  model: string
  compat_send_thinking: boolean
  compat_json_object: boolean
} | null>(null)

const formErrors = ref<SlotValidationResult['errors']>({})
const formWarnings = ref<SlotValidationResult['warnings']>({})

const slotBusy = computed(() => testingSlot.value !== null || savingSlot.value !== null)

const isDirty = computed(() => {
  if (!editingSlot.value || !initialSnapshot.value) return false
  if (draft.api_key.length > 0) return true
  const snap = initialSnapshot.value
  return (
    draft.provider_preset !== snap.provider_preset ||
    draft.base_url.trim() !== snap.base_url.trim() ||
    draft.model.trim() !== snap.model.trim() ||
    draft.compat_send_thinking !== snap.compat_send_thinking ||
    draft.compat_json_object !== snap.compat_json_object
  )
})

watch(
  isDirty,
  (dirty) => {
    emit('dirty-change', dirty)
  },
  { immediate: true }
)

function cancelAutoHideTimer(): void {
  if (autoHideTimer !== null) {
    clearTimeout(autoHideTimer)
    autoHideTimer = null
  }
}

function clearDraftSecrets(): void {
  cancelAutoHideTimer()
  draft.api_key = ''
  showSecret.value = false
  cleanedKeyNotice.value = ''
  lastVerifiedToken.value = null
  probeFeedback.value = null
  formErrors.value = {}
  formWarnings.value = {}
}

function discardDraftAndClearSecrets(): void {
  clearDraftSecrets()
  editingSlot.value = null
  initialSnapshot.value = null
  compatExpanded.value = false
}

defineExpose({
  discardDraftAndClearSecrets
})

async function loadOverview(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    overview.value = await getLlmSettingsOverview()
  } catch (error) {
    loadError.value = getErrorMessage(error, '加载自定义模型设置失败')
  } finally {
    loading.value = false
  }
}

function replaceSlotInOverview(updated: LlmSlotConfigView): void {
  if (!overview.value) return
  overview.value = {
    ...overview.value,
    slots: overview.value.slots.map((item) => (item.slot === updated.slot ? updated : item))
  }
}

async function toggleFallback(): Promise<void> {
  if (!overview.value || savingRouting.value || !overview.value.platform_default_available) return
  savingRouting.value = true
  try {
    const nextEnabled = !overview.value.fallback_to_platform_enabled
    overview.value = await updateLlmRouting(nextEnabled)
    notify.success(
      nextEnabled ? '已开启自定义 Key 异常时自动回退平台默认' : '已关闭自动回退，仅使用自定义 Key'
    )
  } catch (error) {
    notify.error(getErrorMessage(error, '更新路由策略失败'))
  } finally {
    savingRouting.value = false
  }
}

function focusRefElement(target: HTMLInputElement[] | HTMLInputElement | null): void {
  const el = Array.isArray(target) ? target[0] : target
  el?.focus()
}

async function confirmDiscardActiveDraftIfDirty(): Promise<boolean> {
  if (!isDirty.value) return true
  try {
    await confirmDialog(
      '当前槽位有尚未保存的修改（包含未提交的明文密钥输入）。继续操作将清空未保存的输入，确定继续吗？',
      '放弃未保存的密钥配置',
      {
        confirmButtonText: '放弃并清空',
        cancelButtonText: '继续编辑',
        type: 'warning',
        confirmTone: 'danger'
      }
    )
    return true
  } catch {
    return false
  }
}

async function openCreateSlot(slotView: LlmSlotConfigView): Promise<void> {
  if (editingSlot.value && editingSlot.value !== slotView.slot) {
    const ok = await confirmDiscardActiveDraftIfDirty()
    if (!ok) return
  }
  clearDraftSecrets()
  const presets = getPresetsForSlot(slotView.slot)
  const defaultPreset = presets[0]
  draft.provider_preset = defaultPreset.value
  draft.base_url = defaultPreset.defaultBaseUrl || slotView.platform_default_base_url
  draft.model = defaultPreset.defaultModels[0] || slotView.platform_default_model
  draft.api_key = ''
  draft.compat_send_thinking =
    slotView.slot === 'text_primary' ? defaultPreset.defaultSendThinking : false
  draft.compat_json_object = true

  initialSnapshot.value = {
    provider_preset: draft.provider_preset,
    base_url: draft.base_url,
    model: draft.model,
    compat_send_thinking: draft.compat_send_thinking,
    compat_json_object: draft.compat_json_object
  }
  editingSlot.value = slotView.slot
  compatExpanded.value = false

  void nextTick(() => {
    focusRefElement(apiKeyInputRef.value)
  })
}

async function openEditSlot(slotView: LlmSlotConfigView): Promise<void> {
  if (editingSlot.value && editingSlot.value !== slotView.slot) {
    const ok = await confirmDiscardActiveDraftIfDirty()
    if (!ok) return
  }
  clearDraftSecrets()
  const fallbackPreset: LlmProviderPreset =
    slotView.slot === 'vision_observation' ? 'dashscope' : 'deepseek'
  draft.provider_preset = slotView.provider_preset || fallbackPreset
  draft.base_url = slotView.base_url || slotView.platform_default_base_url
  draft.model = slotView.model || slotView.platform_default_model
  draft.api_key = ''
  draft.compat_send_thinking = slotView.compat_send_thinking
  draft.compat_json_object = slotView.compat_json_object

  initialSnapshot.value = {
    provider_preset: draft.provider_preset,
    base_url: draft.base_url,
    model: draft.model,
    compat_send_thinking: draft.compat_send_thinking,
    compat_json_object: draft.compat_json_object
  }
  editingSlot.value = slotView.slot
  compatExpanded.value =
    (slotView.slot === 'text_primary' && !slotView.compat_send_thinking) ||
    !slotView.compat_json_object
}

async function cancelEditSlot(): Promise<void> {
  const ok = await confirmDiscardActiveDraftIfDirty()
  if (!ok) return
  discardDraftAndClearSecrets()
}

function handlePresetChange(slot: LlmSlotKey): void {
  const preset = getPresetOption(slot, draft.provider_preset)
  if (!preset) return
  if (preset.defaultBaseUrl) {
    draft.base_url = preset.defaultBaseUrl
  }
  if (preset.defaultModels.length) {
    draft.model = preset.defaultModels[0]
  }
  if (slot === 'text_primary') {
    draft.compat_send_thinking = preset.defaultSendThinking
    if (preset.value === 'openai_compat') {
      notify.info('已切换至标准 OpenAI 协议，默认不发送 thinking 扩展字段')
    }
  }
  onDraftFieldMutated()
}

function activePresetHint(slot: LlmSlotKey): string {
  return getPresetOption(slot, draft.provider_preset)?.hint || ''
}

function suggestedModels(slot: LlmSlotKey): readonly string[] {
  return getPresetOption(slot, draft.provider_preset)?.defaultModels || []
}

function applySuggestedModel(modelName: string): void {
  draft.model = modelName
  onDraftFieldMutated()
}

function onDraftFieldMutated(): void {
  lastVerifiedToken.value = null
  probeFeedback.value = null
}

function onKeyInput(): void {
  cleanedKeyNotice.value = ''
  onDraftFieldMutated()
}

function handleKeyPaste(event: ClipboardEvent): void {
  const pasted = event.clipboardData?.getData('text')
  if (typeof pasted !== 'string') return
  const result = sanitizeApiKeyInput(pasted)
  if (result.wasCleaned) {
    event.preventDefault()
    draft.api_key = result.value
    cleanedKeyNotice.value = result.notice || ''
    onDraftFieldMutated()
  }
}

function scheduleAutoHideSecret(): void {
  cancelAutoHideTimer()
  autoHideTimer = setTimeout(() => {
    showSecret.value = false
    autoHideTimer = null
  }, 30_000)
}

function handleKeyBlur(slotView: LlmSlotConfigView): void {
  if (draft.api_key) {
    const result = sanitizeApiKeyInput(draft.api_key)
    if (result.wasCleaned) {
      draft.api_key = result.value
      cleanedKeyNotice.value = result.notice || ''
    }
  }
  runClientValidation(slotView)
  if (showSecret.value) {
    scheduleAutoHideSecret()
  }
}

function toggleSecretVisibility(): void {
  showSecret.value = !showSecret.value
  if (showSecret.value) {
    scheduleAutoHideSecret()
  } else {
    cancelAutoHideTimer()
  }
}

function runClientValidation(slotView: LlmSlotConfigView): boolean {
  const result = validateSlotDraft(draft, {
    hasExistingKey: slotView.has_custom_key,
    allowPrivateEndpoints: overview.value?.allow_private_endpoints ?? true
  })
  formErrors.value = result.errors
  formWarnings.value = result.warnings
  return result.valid
}

function focusFirstError(): void {
  if (formErrors.value.base_url) {
    focusRefElement(baseUrlInputRef.value)
  } else if (formErrors.value.model) {
    focusRefElement(modelInputRef.value)
  } else if (formErrors.value.api_key) {
    focusRefElement(apiKeyInputRef.value)
  }
}

async function handleTestDraft(slotView: LlmSlotConfigView): Promise<void> {
  if (slotBusy.value) return
  if (draft.api_key) {
    const cleaned = sanitizeApiKeyInput(draft.api_key)
    if (cleaned.wasCleaned) {
      draft.api_key = cleaned.value
      cleanedKeyNotice.value = cleaned.notice || ''
    }
  }
  if (!runClientValidation(slotView)) {
    focusFirstError()
    return
  }

  testingSlot.value = slotView.slot
  probeFeedback.value = null
  lastVerifiedToken.value = null
  try {
    const result = await testLlmSlot(slotView.slot, {
      provider_preset: draft.provider_preset,
      base_url: draft.base_url.trim(),
      model: draft.model.trim(),
      api_key: draft.api_key || null,
      compat_send_thinking: slotView.slot === 'text_primary' ? draft.compat_send_thinking : false,
      compat_json_object: draft.compat_json_object
    })
    probeFeedback.value = result
    if (result.ok) {
      lastVerifiedToken.value = result.verification_token
      notify.success(result.message)
    } else {
      notify.error(result.message)
    }
  } catch (error) {
    const message = getErrorMessage(error, '连通性测试失败')
    probeFeedback.value = {
      ok: false,
      latency_ms: null,
      error_code: 'REQUEST_FAILED',
      message,
      verification_token: null,
      slot_config: null
    }
    notify.error(message)
  } finally {
    testingSlot.value = null
  }
}

async function submitSlotForm(slotView: LlmSlotConfigView): Promise<void> {
  if (slotBusy.value) return
  if (draft.api_key) {
    const cleaned = sanitizeApiKeyInput(draft.api_key)
    if (cleaned.wasCleaned) {
      draft.api_key = cleaned.value
      cleanedKeyNotice.value = cleaned.notice || ''
    }
  }
  if (!runClientValidation(slotView)) {
    focusFirstError()
    return
  }

  savingSlot.value = slotView.slot
  try {
    const updated = await upsertLlmSlot(slotView.slot, {
      enabled: true,
      provider_preset: draft.provider_preset,
      base_url: draft.base_url.trim(),
      model: draft.model.trim(),
      api_key: draft.api_key || null,
      compat_send_thinking: slotView.slot === 'text_primary' ? draft.compat_send_thinking : false,
      compat_json_object: draft.compat_json_object,
      verification_token: lastVerifiedToken.value
    })
    replaceSlotInOverview(updated)
    discardDraftAndClearSecrets()
    if (updated.verification_status === 'verified') {
      notify.success('自定义模型配置已保存并启用')
    } else {
      notify.warning('配置已保存，但尚未通过连通性测试，建议点击「立即重测」确认可用')
    }
  } catch (error) {
    notify.error(getErrorMessage(error, '保存自定义模型配置失败'))
  } finally {
    savingSlot.value = null
  }
}

async function handleRetestSaved(slotView: LlmSlotConfigView): Promise<void> {
  if (testingSlot.value !== null || savingSlot.value !== null) return
  testingSlot.value = slotView.slot
  try {
    const result = await testLlmSlot(slotView.slot)
    if (result.slot_config) {
      replaceSlotInOverview(result.slot_config)
    }
    if (result.ok) {
      notify.success(result.message)
    } else {
      notify.error(result.message)
    }
  } catch (error) {
    notify.error(getErrorMessage(error, '连通性测试失败'))
  } finally {
    testingSlot.value = null
  }
}

async function handleToggleSlotEnabled(slotView: LlmSlotConfigView): Promise<void> {
  if (savingSlot.value !== null || !slotView.base_url || !slotView.model) return
  savingSlot.value = slotView.slot
  try {
    const nextEnabled = !slotView.enabled
    const updated = await upsertLlmSlot(slotView.slot, {
      enabled: nextEnabled,
      provider_preset: slotView.provider_preset || 'custom',
      base_url: slotView.base_url,
      model: slotView.model,
      api_key: null,
      compat_send_thinking: slotView.compat_send_thinking,
      compat_json_object: slotView.compat_json_object
    })
    replaceSlotInOverview(updated)
    notify.info(nextEnabled ? '已重新启用自定义 Key' : '已停用自定义 Key，当前回退使用平台默认配置')
  } catch (error) {
    notify.error(getErrorMessage(error, '切换槽位状态失败'))
  } finally {
    savingSlot.value = null
  }
}

async function handleDeleteSlot(slotView: LlmSlotConfigView): Promise<void> {
  try {
    await confirmDialog(
      '清除后该槽位的自定义密钥与接口地址将被永久删除并恢复使用平台默认配置；若未配置平台默认 Key，对应功能将暂不可用。',
      '确认清除自定义密钥？',
      {
        confirmButtonText: '确认清除',
        cancelButtonText: '取消',
        type: 'warning',
        confirmTone: 'danger'
      }
    )
  } catch {
    return
  }

  savingSlot.value = slotView.slot
  try {
    const res = await deleteLlmSlot(slotView.slot)
    replaceSlotInOverview(res.slot_config)
    notify.success('已清除该槽位的自定义密钥配置')
  } catch (error) {
    notify.error(getErrorMessage(error, '清除配置失败'))
  } finally {
    savingSlot.value = null
  }
}

async function copyMaskedKey(maskedKey: string | null): Promise<void> {
  if (!maskedKey) return
  try {
    await navigator.clipboard.writeText(maskedKey)
    notify.success('已复制脱敏标识')
  } catch {
    notify.error('复制失败，请手动选中复制')
  }
}

function slotStatusTone(slotView: LlmSlotConfigView): string {
  if (slotView.active_source === 'byok') {
    if (slotView.verification_status === 'verified') return 'byok-verified'
    if (slotView.verification_status === 'failed') return 'byok-failed'
    return 'byok-unverified'
  }
  if (slotView.has_custom_key && !slotView.enabled) return 'paused'
  return 'platform'
}

function slotStatusLabel(slotView: LlmSlotConfigView): string {
  if (slotView.active_source === 'byok') {
    if (slotView.verification_status === 'verified') {
      return slotView.last_latency_ms !== null
        ? `使用自定义 Key · 已验证 ${slotView.last_latency_ms}ms`
        : '使用自定义 Key · 已验证'
    }
    if (slotView.verification_status === 'failed') {
      return '自定义 Key · 校验异常'
    }
    return '已保存 · 未验证'
  }
  if (slotView.has_custom_key && !slotView.enabled) {
    return slotView.platform_default_available ? '已停用（已回退平台默认）' : '已停用'
  }
  return slotView.platform_default_available ? '使用平台默认 · 未配置自定义' : '未配置自定义'
}

function formatDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

onMounted(() => {
  void loadOverview()
})

onBeforeUnmount(() => {
  discardDraftAndClearSecrets()
})
</script>

<style scoped>
.ai-config-stack {
  min-width: 0;
  display: grid;
}

.loading-wrap {
  padding: 24px 28px;
}

.state-actions {
  margin-top: 8px;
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

.compact-head {
  margin-bottom: 0;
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

.slot-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.status-pill {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  border: 1px solid var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-muted);
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: currentColor;
}

.status-pill.byok-verified {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.status-pill.byok-verified .status-dot {
  background: var(--em-success);
}

.status-pill.byok-unverified {
  border-color: var(--em-warning-border);
  background: var(--em-warning-soft);
  color: var(--em-warning);
}

.status-pill.byok-failed {
  border-color: var(--em-danger-border);
  background: var(--em-danger-soft);
  color: var(--em-danger);
}

.toggle-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 16px;
  border: 1px solid var(--em-border);
  border-radius: 12px;
  background: var(--em-panel-soft);
  text-align: left;
  font: inherit;
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease;
}

.toggle-row:hover:not(:disabled) {
  border-color: var(--em-border-strong);
  background: color-mix(in srgb, var(--em-panel-soft) 80%, var(--em-accent-soft));
}

.toggle-row.active {
  border-color: color-mix(in srgb, var(--em-accent) 28%, var(--em-border));
  background: color-mix(in srgb, var(--em-accent-soft) 32%, var(--em-panel));
}

.toggle-row:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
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

.slot-summary-card,
.slot-empty-card {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel-soft);
  padding: 16px 18px;
  display: grid;
  gap: 14px;
  box-shadow: var(--em-shadow-xs);
}

.slot-summary-card.disabled {
  opacity: 0.82;
}

.slot-empty-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.slot-empty-card p {
  margin: 0;
  color: var(--em-text-soft);
  font-size: 13px;
  line-height: 1.5;
}

.slot-empty-card code {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  font-size: 12px;
}

.summary-meta {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 16px;
}

.summary-meta div {
  min-width: 0;
  display: grid;
  gap: 4px;
}

.summary-meta div.wide {
  grid-column: 1 / -1;
}

.summary-meta dt {
  color: var(--em-muted);
  font-size: 12px;
}

.summary-meta dd {
  margin: 0;
  color: var(--em-text);
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.key-mask-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.masked-key {
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-text);
  font-size: 13px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.fp-tag {
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--em-panel);
  border: 1px solid var(--em-border);
  color: var(--em-muted);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.updated-time {
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 400;
}

.inline-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--em-border);
  border-radius: 6px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.inline-copy-btn:hover {
  border-color: rgba(82, 119, 255, 0.36);
  color: var(--em-accent-strong);
  background: var(--em-accent-soft);
}

.mini-icon {
  width: 13px;
  height: 13px;
}

.verification-line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--em-text-soft);
}

.verify-icon {
  width: 15px;
  height: 15px;
  flex: 0 0 auto;
}

.verify-icon.ok {
  color: var(--em-success);
}

.verify-icon.warn {
  color: var(--em-warning);
}

.card-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 2px;
}

.slot-form {
  display: grid;
  gap: 16px;
  padding: 18px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel-soft);
}

.field {
  width: min(600px, 100%);
  display: grid;
  gap: 7px;
}

.field span {
  color: var(--em-text-soft);
  font-size: var(--em-font-sm);
  font-weight: 700;
}

.select-shell {
  position: relative;
  width: 100%;
}

.select-shell::after {
  position: absolute;
  top: 50%;
  right: 12px;
  width: 7px;
  height: 7px;
  border-right: 1.5px solid var(--em-muted);
  border-bottom: 1.5px solid var(--em-muted);
  transform: translateY(-70%) rotate(45deg);
  pointer-events: none;
  content: '';
}

.field input,
.field select {
  width: 100%;
  height: var(--em-control-h-lg);
  box-sizing: border-box;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text);
  font-size: var(--em-font-base);
  padding: 0 12px;
  outline: none;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.field select {
  appearance: none;
  padding: 0 30px 0 12px;
  cursor: pointer;
}

.field input:focus,
.field select:focus {
  border-color: var(--em-accent);
  box-shadow: var(--em-focus-ring);
}

.field input.invalid {
  border-color: var(--em-danger);
}

.field input:disabled,
.field select:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.input-with-toggle {
  position: relative;
  display: flex;
  align-items: center;
}

.input-with-toggle input {
  padding-right: 40px;
}

.visibility-btn {
  position: absolute;
  right: 6px;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: var(--em-radius-xs);
  background: transparent;
  color: var(--em-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}

.visibility-btn:hover:not(:disabled) {
  background: var(--em-panel-soft);
  color: var(--em-text);
}

.visibility-btn:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.toggle-icon {
  width: 16px;
  height: 16px;
}

.model-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.model-chip {
  height: 26px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-muted);
  font-size: 12px;
  cursor: pointer;
}

.model-chip:hover:not(:disabled),
.model-chip.active {
  border-color: rgba(82, 119, 255, 0.4);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.field-hint {
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.45;
}

.field-hint.info {
  color: var(--em-accent-strong);
}

.field-hint.warning {
  color: var(--em-warning);
}

.field-hint.error {
  color: var(--em-danger);
}

.compat-box {
  width: min(600px, 100%);
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  overflow: hidden;
}

.compat-toggle-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border: 0;
  background: transparent;
  color: var(--em-text-soft);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  text-align: left;
}

.compat-chevron {
  width: 14px;
  height: 14px;
  transition: transform 0.16s ease;
  transform: rotate(-90deg);
}

.compat-chevron.open {
  transform: rotate(0deg);
}

.compat-body {
  padding: 10px 12px 12px;
  border-top: 1px solid var(--em-border);
  display: grid;
  gap: 10px;
}

.compat-check {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  gap: 8px;
  align-items: start;
  cursor: pointer;
}

.compat-check input {
  margin-top: 3px;
}

.compat-check span {
  display: grid;
  gap: 2px;
}

.compat-check strong {
  color: var(--em-text);
  font-size: 12px;
}

.compat-check small {
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.45;
}

.probe-feedback {
  width: min(600px, 100%);
}

.probe-ok-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--em-radius-sm);
  border: 1px solid color-mix(in srgb, var(--em-success) 35%, transparent);
  background: color-mix(in srgb, var(--em-success) 10%, transparent);
  color: var(--em-success);
  font-size: var(--em-font-sm);
  font-weight: 700;
}

.probe-icon {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
}

.form-actions {
  width: min(600px, 100%);
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  border-top: 1px solid var(--em-border);
  margin-top: 2px;
  padding-top: 16px;
}

.button-icon {
  width: 15px;
  height: 15px;
}

.primary-button,
.secondary-button,
.danger-ghost-button {
  height: var(--em-control-h-md);
  border-radius: var(--em-radius-sm);
  border: 1px solid transparent;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font: inherit;
  font-size: var(--em-font-sm);
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.primary-button {
  background: var(--em-accent);
  color: #ffffff;
}

.primary-button:hover:not(:disabled) {
  background: var(--em-accent-hover);
  box-shadow: 0 6px 16px rgba(82, 119, 255, 0.24);
}

.secondary-button {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.secondary-button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--em-accent) 42%, var(--em-border));
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.danger-ghost-button {
  border-color: var(--em-danger-border);
  background: var(--em-panel);
  color: var(--em-danger);
}

.danger-ghost-button:hover:not(:disabled) {
  border-color: var(--em-danger);
  background: var(--em-danger-soft);
}

.primary-button:focus-visible,
.secondary-button:focus-visible,
.danger-ghost-button:focus-visible,
.inline-copy-btn:focus-visible,
.model-chip:focus-visible,
.compat-toggle-head:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.primary-button:disabled,
.secondary-button:disabled,
.danger-ghost-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 720px) {
  .settings-section {
    padding: 20px;
  }

  .slot-header,
  .slot-empty-card {
    flex-direction: column;
    align-items: flex-start;
  }

  .summary-meta {
    grid-template-columns: 1fr;
  }

  .form-actions {
    flex-direction: column-reverse;
  }

  .form-actions button {
    width: 100%;
  }
}
</style>
