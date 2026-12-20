import type { LlmProviderPreset, LlmSlotKey } from '@renderer/types/llmSettingsType'

export interface ProviderPresetOption {
  value: LlmProviderPreset
  label: string
  defaultBaseUrl: string
  defaultModels: readonly string[]
  defaultSendThinking: boolean
  hint: string
}

export const TEXT_PROVIDER_PRESETS: readonly ProviderPresetOption[] = [
  {
    value: 'deepseek',
    label: 'DeepSeek 官方',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModels: ['deepseek-v4-flash', 'deepseek-chat', 'deepseek-reasoner'],
    defaultSendThinking: true,
    hint: '原生支持思考模式（thinking）与提示词缓存命中统计。'
  },
  {
    value: 'openai_compat',
    label: 'OpenAI / 通用兼容接口',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    defaultSendThinking: false,
    hint: '已切换至标准 OpenAI 协议，默认不发送 DeepSeek 私有 thinking 扩展字段。'
  },
  {
    value: 'dashscope',
    label: '阿里云百炼 DashScope',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModels: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
    defaultSendThinking: false,
    hint: '使用阿里云百炼 OpenAI 兼容接口（compatible-mode/v1）。'
  },
  {
    value: 'custom',
    label: '自定义网关 / 本地推理',
    defaultBaseUrl: '',
    defaultModels: [],
    defaultSendThinking: false,
    hint: '支持兼容 OpenAI Chat Completions 协议的自建网关与本机推理（如 Ollama / LM Studio / vLLM）。'
  }
]

export const VISION_PROVIDER_PRESETS: readonly ProviderPresetOption[] = [
  {
    value: 'dashscope',
    label: '阿里云百炼 DashScope (Qwen-VL)',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModels: ['qwen3-vl-flash', 'qwen-vl-plus', 'qwen-vl-max'],
    defaultSendThinking: false,
    hint: '推荐视觉多模态接口，支持桌面屏幕观察截图理解。'
  },
  {
    value: 'openai_compat',
    label: 'OpenAI / 通用多模态兼容接口',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-4o-mini', 'gpt-4o'],
    defaultSendThinking: false,
    hint: '需确保所选模型支持 image_url 多模态输入。'
  },
  {
    value: 'custom',
    label: '自定义视觉网关 / 本地推理',
    defaultBaseUrl: '',
    defaultModels: [],
    defaultSendThinking: false,
    hint: '填写支持 image_url 输入的 OpenAI 兼容接口地址。'
  }
]

export function getPresetsForSlot(slot: LlmSlotKey): readonly ProviderPresetOption[] {
  return slot === 'vision_observation' ? VISION_PROVIDER_PRESETS : TEXT_PROVIDER_PRESETS
}

export function getPresetOption(
  slot: LlmSlotKey,
  preset: LlmProviderPreset | null
): ProviderPresetOption | undefined {
  if (!preset) return undefined
  return getPresetsForSlot(slot).find((item) => item.value === preset)
}

export function presetLabel(slot: LlmSlotKey, preset: LlmProviderPreset | null): string {
  return getPresetOption(slot, preset)?.label || '自定义网关'
}

export interface SanitizedKeyResult {
  value: string
  wasCleaned: boolean
  notice: string | null
}

export function sanitizeApiKeyInput(raw: string): SanitizedKeyResult {
  let next = raw
  const notes: string[] = []

  const trimmed = next.trim()
  if (trimmed !== next) {
    next = trimmed
    notes.push('首尾空白或换行')
  }

  if (
    (next.startsWith('"') && next.endsWith('"') && next.length >= 2) ||
    (next.startsWith("'") && next.endsWith("'") && next.length >= 2)
  ) {
    next = next.slice(1, -1).trim()
    notes.push('包裹引号')
  }

  if (/^bearer\s+/i.test(next)) {
    next = next.replace(/^bearer\s+/i, '').trim()
    notes.push('Bearer 前缀')
  }

  const wasCleaned = next !== raw
  return {
    value: next,
    wasCleaned,
    notice: wasCleaned ? `已自动移除多余${notes.join('、')}` : null
  }
}

export interface SlotDraftFields {
  provider_preset: LlmProviderPreset
  base_url: string
  model: string
  api_key: string
  compat_send_thinking: boolean
  compat_json_object: boolean
}

export interface SlotValidationResult {
  valid: boolean
  errors: {
    base_url?: string
    model?: string
    api_key?: string
  }
  warnings: {
    base_url?: string
    api_key?: string
  }
}

export function validateSlotDraft(
  draft: SlotDraftFields,
  options: { hasExistingKey: boolean; allowPrivateEndpoints: boolean }
): SlotValidationResult {
  const errors: SlotValidationResult['errors'] = {}
  const warnings: SlotValidationResult['warnings'] = {}

  const baseUrl = draft.base_url.trim()
  if (!baseUrl) {
    errors.base_url = '请填写接口地址（Base URL）'
  } else if (/\s/.test(baseUrl)) {
    errors.base_url = '接口地址不能包含空格或换行'
  } else {
    try {
      const parsed = new URL(baseUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.base_url = '接口地址必须以 http:// 或 https:// 开头'
      } else if (!parsed.hostname) {
        errors.base_url = '接口地址缺少有效主机名'
      } else if (parsed.search || parsed.hash) {
        errors.base_url = '接口地址不能包含查询参数（?）或锚点（#）'
      } else if (parsed.username || parsed.password) {
        errors.base_url = '接口地址不能包含内嵌账号密码'
      } else {
        const host = parsed.hostname.toLowerCase()
        if (
          !options.allowPrivateEndpoints &&
          (host === 'localhost' ||
            host === '127.0.0.1' ||
            host === '::1' ||
            host === '[::1]' ||
            host.endsWith('.local') ||
            host.endsWith('.localhost'))
        ) {
          errors.base_url = '当前云端模式出于安全策略限制，不允许填写本地回环或内网地址'
        } else if (baseUrl.replace(/\/+$/, '').endsWith('/chat/completions')) {
          warnings.base_url = '可直接填写基础路径（如 .../v1），系统会自动补全 /chat/completions'
        }
      }
    } catch {
      errors.base_url = '接口地址格式不正确，请使用合法的 http(s):// 地址'
    }
  }

  const model = draft.model.trim()
  if (!model) {
    errors.model = '请填写模型名称（Model ID）'
  } else if (model.length > 128) {
    errors.model = '模型名称长度不能超过 128 个字符'
  }

  const rawKey = draft.api_key
  if (!rawKey) {
    if (!options.hasExistingKey) {
      errors.api_key = '首次配置自定义槽位时必须填写 API Key'
    }
  } else {
    if (/[\r\n\s]/.test(rawKey)) {
      errors.api_key = 'API Key 不能包含空格或换行符'
    } else if (/[^\x21-\x7E]/.test(rawKey)) {
      errors.api_key = 'API Key 包含非法控制字符或中文字符，请检查是否复制完整'
    } else if (rawKey.length > 512) {
      errors.api_key = 'API Key 长度超出限制'
    } else if (draft.provider_preset === 'deepseek' && !rawKey.startsWith('sk-')) {
      warnings.api_key = 'DeepSeek 官方密钥通常以 sk- 开头；若使用第三方中转网关令牌可忽略此提示。'
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    warnings
  }
}
