<template>
  <form class="server-form" :class="{ compact }" novalidate @submit.prevent="handleSave">
    <div class="input-row">
      <input
        v-model="originInput"
        type="url"
        inputmode="url"
        autocomplete="off"
        spellcheck="false"
        placeholder="http://127.0.0.1:8000 或 https://echomate.example.com"
        aria-label="后端服务器地址"
        :disabled="busy"
        @input="clearStatusMessage"
      />
      <button
        type="button"
        class="secondary-btn"
        :disabled="busy || !originInput.trim()"
        @click="handleTest"
      >
        {{ testing ? '检测中...' : '测试连接' }}
      </button>
    </div>

    <p v-if="statusMessage" class="status-note" :class="statusTone" role="status">
      {{ statusMessage }}
    </p>

    <div class="form-actions">
      <button
        v-if="showReset && isCustomOrigin"
        type="button"
        class="ghost-btn"
        :disabled="busy"
        @click="handleReset"
      >
        恢复默认
      </button>
      <button type="submit" class="primary-btn" :disabled="busy || !originInput.trim()">
        {{ saving ? '保存中...' : submitLabel }}
      </button>
    </div>
  </form>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { getApiOrigin, getDefaultApiOrigin, setRuntimeApiOrigin } from '@renderer/config/runtime'
import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { advanceSessionEpoch } from '@renderer/services/sessionCoordinator'
import { resetBackendReadyState } from '@renderer/services/startupService'
import { isRecord } from '@shared/guards'
import { normalizeServerApiOrigin } from '@shared/serverOriginContract'

interface Props {
  compact?: boolean
  submitLabel?: string
  showReset?: boolean
}

withDefaults(defineProps<Props>(), {
  compact: false,
  submitLabel: '保存并应用',
  showReset: true
})

const emit = defineEmits<{
  (event: 'saved', payload: { origin: string; changed: boolean }): void
}>()

const originInput = ref(getApiOrigin())
const testing = ref(false)
const saving = ref(false)
const statusMessage = ref('')
const statusTone = ref<'success' | 'danger' | 'neutral'>('neutral')

const busy = computed(() => testing.value || saving.value)
const defaultOrigin = getDefaultApiOrigin()
const isCustomOrigin = computed(() => getApiOrigin() !== defaultOrigin)

watch(
  () => getApiOrigin(),
  (nextOrigin) => {
    originInput.value = nextOrigin
  }
)

function clearStatusMessage(): void {
  if (statusMessage.value) {
    statusMessage.value = ''
    statusTone.value = 'neutral'
  }
}

async function probeOrigin(normalizedOrigin: string): Promise<{ ok: boolean; message: string }> {
  const serverConfig = typeof window !== 'undefined' ? window.api?.serverConfig : undefined
  if (serverConfig?.testConnection) {
    const result = await serverConfig.testConnection(normalizedOrigin)
    return { ok: result.ok, message: result.message }
  }

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 3000)
  try {
    const response = await fetch(`${normalizedOrigin}/api/system/ready`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      signal: controller.signal
    })
    const payload = (await response.json().catch(() => null)) as unknown
    if (
      response.ok &&
      isRecord(payload) &&
      payload.success === true &&
      isRecord(payload.data) &&
      payload.data.status === 'ready'
    ) {
      return { ok: true, message: '连接成功，后端服务已就绪' }
    }
    return {
      ok: false,
      message: `目标地址响应异常（HTTP ${response.status}）`
    }
  } catch {
    return { ok: false, message: '无法连接到服务器，请确认后端服务已启动且网络可达' }
  } finally {
    window.clearTimeout(timer)
  }
}

async function handleTest(): Promise<void> {
  if (busy.value) return
  const normalized = normalizeServerApiOrigin(originInput.value)
  if (!normalized) {
    statusTone.value = 'danger'
    statusMessage.value =
      '地址格式无效，请输入 http:// 或 https:// 开头且不含路径的服务器地址（如 http://127.0.0.1:8000）'
    return
  }

  originInput.value = normalized
  testing.value = true
  try {
    const result = await probeOrigin(normalized)
    statusTone.value = result.ok ? 'success' : 'danger'
    statusMessage.value = result.message
  } finally {
    testing.value = false
  }
}

async function handleSave(): Promise<void> {
  if (busy.value) return
  const normalized = normalizeServerApiOrigin(originInput.value)
  if (!normalized) {
    statusTone.value = 'danger'
    statusMessage.value =
      '地址格式无效，请输入 http:// 或 https:// 开头且不含路径的服务器地址（如 http://127.0.0.1:8000）'
    return
  }

  saving.value = true
  const previousOrigin = getApiOrigin()
  if (normalized !== previousOrigin) {
    advanceSessionEpoch()
    chatStreamManager.disconnect()
  }
  try {
    const serverConfig = typeof window !== 'undefined' ? window.api?.serverConfig : undefined
    const persisted = serverConfig?.setOrigin
      ? await serverConfig.setOrigin(normalized)
      : setRuntimeApiOrigin(normalized)
    setRuntimeApiOrigin(persisted)
    originInput.value = persisted
    resetBackendReadyState()
    statusTone.value = 'success'
    statusMessage.value = '服务器地址已保存'
    emit('saved', { origin: persisted, changed: persisted !== previousOrigin })
  } catch (error) {
    statusTone.value = 'danger'
    statusMessage.value = error instanceof Error ? error.message : '保存服务器地址失败'
  } finally {
    saving.value = false
  }
}

async function handleReset(): Promise<void> {
  if (busy.value) return
  saving.value = true
  const previousOrigin = getApiOrigin()
  if (defaultOrigin !== previousOrigin) {
    advanceSessionEpoch()
    chatStreamManager.disconnect()
  }
  try {
    const serverConfig = typeof window !== 'undefined' ? window.api?.serverConfig : undefined
    const restored = serverConfig?.resetOrigin
      ? await serverConfig.resetOrigin()
      : setRuntimeApiOrigin(defaultOrigin)
    setRuntimeApiOrigin(restored)
    originInput.value = restored
    resetBackendReadyState()
    statusTone.value = 'success'
    statusMessage.value = `已恢复默认地址（${restored}）`
    emit('saved', { origin: restored, changed: restored !== previousOrigin })
  } catch (error) {
    statusTone.value = 'danger'
    statusMessage.value = error instanceof Error ? error.message : '恢复默认地址失败'
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.server-form {
  display: grid;
  gap: 10px;
  min-width: 0;
}

.input-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.input-row input {
  flex: 1;
  min-width: 0;
  height: var(--em-control-h-md);
  padding: 0 12px;
  border-radius: var(--em-radius-sm);
  border: 1px solid var(--em-border);
  background: var(--em-panel);
  color: var(--em-text);
  font: inherit;
  font-size: var(--em-font-sm);
  box-sizing: border-box;
  outline: none;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.input-row input:hover:not(:focus):not(:disabled) {
  border-color: var(--em-border-strong);
}

.input-row input:focus {
  border-color: var(--em-accent);
  box-shadow: var(--em-focus-ring);
}

.status-note {
  margin: 0;
  font-size: var(--em-font-xs);
  line-height: 1.45;
  color: var(--em-muted);
}

.status-note.success {
  color: var(--em-success);
}

.status-note.danger {
  color: var(--em-danger);
}

.form-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.primary-btn,
.secondary-btn,
.ghost-btn {
  height: var(--em-control-h-md);
  padding: 0 13px;
  border-radius: var(--em-radius-sm);
  border: 1px solid transparent;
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

.server-form.compact .input-row input,
.server-form.compact .primary-btn,
.server-form.compact .secondary-btn,
.server-form.compact .ghost-btn {
  height: var(--em-control-h-sm);
}

.primary-btn {
  background: var(--em-accent);
  color: #ffffff;
}

.primary-btn:hover:not(:disabled) {
  background: var(--em-accent-hover);
}

.secondary-btn {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.secondary-btn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--em-accent) 42%, var(--em-border));
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.ghost-btn {
  background: transparent;
  color: var(--em-muted);
}

.ghost-btn:hover:not(:disabled) {
  background: var(--em-panel-soft);
  color: var(--em-text);
}

.primary-btn:disabled,
.secondary-btn:disabled,
.ghost-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 520px) {
  .input-row {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
