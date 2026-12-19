<template>
  <div class="usage-summary-stack">
    <section class="settings-section">
      <div class="section-head head-row">
        <div>
          <h2>用量统计</h2>
          <p>
            按本地时区统计个人自备密钥的今日、本月与累计 Token
            及调用次数，准确账单请以服务商控制台为准。
          </p>
        </div>
        <button type="button" class="secondary-button" :disabled="loading" @click="loadSummary()">
          <Refresh class="button-icon" />
          {{ loading ? '刷新中...' : '刷新' }}
        </button>
      </div>

      <StateBlock
        v-if="loading && !summary"
        title="正在加载用量汇总"
        description="正在统计当前账号的 Token 与调用次数..."
        tone="loading"
      />

      <StateBlock
        v-else-if="errorMessage"
        title="加载用量汇总失败"
        :description="errorMessage"
        tone="danger"
      >
        <div class="state-actions">
          <button type="button" class="secondary-button" @click="loadSummary()">重试</button>
        </div>
      </StateBlock>

      <template v-else-if="summary">
        <div class="metric-grid">
          <article class="metric-card">
            <span class="metric-label">今日消耗</span>
            <strong class="metric-value">{{ formatNumber(summary.today.total_tokens) }}</strong>
            <span class="metric-sub">
              Tokens · {{ formatNumber(summary.today.request_count) }} 次调用
            </span>
          </article>

          <article class="metric-card">
            <span class="metric-label">本月消耗</span>
            <strong class="metric-value">{{ formatNumber(summary.month.total_tokens) }}</strong>
            <span class="metric-sub">
              Tokens · {{ formatNumber(summary.month.request_count) }} 次调用
            </span>
          </article>

          <article class="metric-card">
            <span class="metric-label">累计消耗</span>
            <strong class="metric-value">{{ formatNumber(summary.all_time.total_tokens) }}</strong>
            <span class="metric-sub">
              Tokens · {{ formatNumber(summary.all_time.request_count) }} 次调用
            </span>
          </article>
        </div>

        <div class="summary-foot">
          <span class="tz-hint">统计时区：{{ summary.timezone }}</span>
          <button type="button" class="link-button" @click="emit('navigate-ai-config')">
            前往配置模型与密钥
          </button>
        </div>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Refresh } from '@element-plus/icons-vue'

import StateBlock from '@renderer/components/StateBlock.vue'
import { getUsageSummary } from '@renderer/services/llmSettingsService'
import type { UsageSummaryResponse } from '@renderer/types/llmSettingsType'
import { getErrorMessage } from '@renderer/utils'

const emit = defineEmits<{
  (event: 'navigate-ai-config'): void
}>()

const loading = ref(false)
const errorMessage = ref('')
const summary = ref<UsageSummaryResponse | null>(null)
let activeController: AbortController | null = null

function detectLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
  } catch {
    return 'Asia/Shanghai'
  }
}

function formatNumber(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString('en-US')
}

async function loadSummary(): Promise<void> {
  if (activeController) {
    activeController.abort()
  }
  const controller = new AbortController()
  activeController = controller
  loading.value = true
  errorMessage.value = ''
  try {
    summary.value = await getUsageSummary(detectLocalTimezone(), { signal: controller.signal })
  } catch (error) {
    if (controller.signal.aborted) return
    errorMessage.value = getErrorMessage(error, '加载用量汇总失败')
  } finally {
    if (activeController === controller) {
      activeController = null
      loading.value = false
    }
  }
}

onMounted(() => {
  void loadSummary()
})

onBeforeUnmount(() => {
  activeController?.abort()
  activeController = null
})
</script>

<style scoped>
.usage-summary-stack {
  min-width: 0;
}

.settings-section {
  padding: 26px 32px;
  display: grid;
  gap: 18px;
}

.head-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.section-head h2,
.section-head p {
  margin: 0;
}

.section-head h2 {
  color: var(--em-text);
  font-size: 17px;
  font-weight: 700;
}

.section-head p {
  margin-top: 5px;
  color: var(--em-muted);
  font-size: var(--em-font-sm);
  line-height: 1.5;
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.metric-card {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel-soft);
  padding: 16px 18px;
  display: grid;
  gap: 6px;
}

.metric-label {
  color: var(--em-muted);
  font-size: 12.5px;
  font-weight: 600;
}

.metric-value {
  color: var(--em-text);
  font-size: 24px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.metric-sub {
  color: var(--em-text-soft);
  font-size: 12.5px;
}

.summary-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.tz-hint {
  color: var(--em-muted);
  font-size: 12px;
}

.secondary-button {
  height: var(--em-control-h-md);
  border-radius: var(--em-radius-sm);
  border: 1px solid var(--em-border);
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  font: inherit;
  font-size: var(--em-font-sm);
  font-weight: 600;
  cursor: pointer;
}

.secondary-button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--em-accent) 42%, var(--em-border));
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.secondary-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.button-icon {
  width: 14px;
  height: 14px;
}

.link-button {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--em-accent-strong);
  font: inherit;
  font-size: var(--em-font-sm);
  font-weight: 600;
  cursor: pointer;
}

.link-button:hover {
  text-decoration: underline;
}

.state-actions {
  margin-top: 8px;
}

@media (max-width: 720px) {
  .settings-section {
    padding: 20px;
  }

  .metric-grid {
    grid-template-columns: 1fr;
  }
}
</style>
