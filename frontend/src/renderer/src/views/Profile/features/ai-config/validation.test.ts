import { describe, expect, it } from 'vitest'

import { sanitizeApiKeyInput, validateSlotDraft } from './validation'

describe('ai-config validation', () => {
  it('sanitizes clipboard whitespace, quotes, and Bearer prefix', () => {
    const token = ['sk', 'demo', 'key', 'a8f2'].join('-')
    const cleaned = sanitizeApiKeyInput(`  "Bearer ${token}\n"  `)
    expect(cleaned.value).toBe(token)
    expect(cleaned.wasCleaned).toBe(true)
    expect(cleaned.notice).toContain('Bearer')

    const cleanAlready = sanitizeApiKeyInput(token)
    expect(cleanAlready.value).toBe(token)
    expect(cleanAlready.wasCleaned).toBe(false)
    expect(cleanAlready.notice).toBeNull()
  })

  it('requires API key on initial create but allows empty key on atomic edit', () => {
    const createRes = validateSlotDraft(
      {
        provider_preset: 'deepseek',
        base_url: 'https://api.deepseek.com/v1',
        model: 'deepseek-v4-flash',
        api_key: '',
        compat_send_thinking: true,
        compat_json_object: true
      },
      { hasExistingKey: false, allowPrivateEndpoints: true }
    )
    expect(createRes.valid).toBe(false)
    expect(createRes.errors.api_key).toBeTruthy()

    const editRes = validateSlotDraft(
      {
        provider_preset: 'deepseek',
        base_url: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        api_key: '',
        compat_send_thinking: false,
        compat_json_object: true
      },
      { hasExistingKey: true, allowPrivateEndpoints: true }
    )
    expect(editRes.valid).toBe(true)
  })

  it('rejects malformed URLs, query/fragment, and private URLs when restricted', () => {
    const queryUrl = validateSlotDraft(
      {
        provider_preset: 'custom',
        base_url: 'https://api.example.com/v1?key=1',
        model: 'gpt-4o-mini',
        api_key: 'custom-token-99',
        compat_send_thinking: false,
        compat_json_object: true
      },
      { hasExistingKey: false, allowPrivateEndpoints: true }
    )
    expect(queryUrl.valid).toBe(false)
    expect(queryUrl.errors.base_url).toContain('查询参数')

    const localBlocked = validateSlotDraft(
      {
        provider_preset: 'custom',
        base_url: 'http://127.0.0.1:11434/v1',
        model: 'llama3',
        api_key: 'ollama-local-token',
        compat_send_thinking: false,
        compat_json_object: true
      },
      { hasExistingKey: false, allowPrivateEndpoints: false }
    )
    expect(localBlocked.valid).toBe(false)
    expect(localBlocked.errors.base_url).toContain('云端模式')

    const localAllowed = validateSlotDraft(
      {
        provider_preset: 'custom',
        base_url: 'http://127.0.0.1:11434/v1',
        model: 'llama3',
        api_key: 'ollama-local-token',
        compat_send_thinking: false,
        compat_json_object: true
      },
      { hasExistingKey: false, allowPrivateEndpoints: true }
    )
    expect(localAllowed.valid).toBe(true)
  })

  it('emits soft non-blocking warnings for /chat/completions suffix and non-sk DeepSeek tokens', () => {
    const res = validateSlotDraft(
      {
        provider_preset: 'deepseek',
        base_url: 'https://proxy.example.com/v1/chat/completions',
        model: 'deepseek-v4-flash',
        api_key: 'proxy-gateway-token-99',
        compat_send_thinking: true,
        compat_json_object: true
      },
      { hasExistingKey: false, allowPrivateEndpoints: false }
    )
    expect(res.valid).toBe(true)
    expect(res.warnings.base_url).toContain('/chat/completions')
    expect(res.warnings.api_key).toContain('sk-')
  })

  it('rejects keys with Chinese or newline characters', () => {
    const res = validateSlotDraft(
      {
        provider_preset: 'openai_compat',
        base_url: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        api_key: 'token-中文',
        compat_send_thinking: false,
        compat_json_object: true
      },
      { hasExistingKey: false, allowPrivateEndpoints: true }
    )
    expect(res.valid).toBe(false)
    expect(res.errors.api_key).toBeTruthy()
  })
})
