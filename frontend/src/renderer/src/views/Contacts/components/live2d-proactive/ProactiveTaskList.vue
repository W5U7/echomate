<template>
  <aside class="event-list">
    <button
      v-for="task in tasks"
      :key="task.task_id"
      class="event-row"
      :class="{
        active: task.task_id === selectedTaskId,
        skipped: task.status === 'skipped',
        failed: task.status === 'failed'
      }"
      type="button"
      @click="emit('select', task)"
    >
      <strong>{{ statusLabel(task.status) }}</strong>
      <span>{{ task.source }} / {{ task.trigger_type }}</span>
      <small v-if="task.skip_reason"
        >原因: {{ task.skip_reason
        }}<template v-if="typeof task.skip_similarity === 'number'">
          ({{ Math.round(task.skip_similarity * 100) }}%)</template
        ></small
      >
      <small>{{ formatDate(task.updated_at || task.created_at) }}</small>
    </button>
    <StateBlock
      v-if="!loading && !tasks.length"
      title="暂无主动任务"
      description="主动消息被触发后会在这里显示模型与原始调试数据。"
      compact
    />
  </aside>
</template>

<script setup lang="ts">
import StateBlock from '@renderer/components/StateBlock.vue'
import type { Live2DProactiveTaskSummaryDebug } from '@renderer/types/debugServiceType'

import { formatDate, statusLabel } from './presentation'

interface Props {
  tasks: Live2DProactiveTaskSummaryDebug[]
  selectedTaskId?: string | null
  loading: boolean
}

defineProps<Props>()

const emit = defineEmits<{
  (event: 'select', value: Live2DProactiveTaskSummaryDebug): void
}>()
</script>

<style scoped>
.event-list {
  width: 230px;
  flex: 0 0 230px;
  display: grid;
  align-content: start;
  gap: 8px;
  max-height: 560px;
  overflow: auto;
  padding-right: 2px;
}

.event-row {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text);
  padding: 10px;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease;
}

.event-row:hover {
  border-color: var(--em-border-strong);
  background: var(--em-panel-soft);
}

.event-row:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 1px;
}

.event-row.active {
  border-color: color-mix(in srgb, var(--em-accent) 38%, var(--em-border));
  box-shadow: inset 3px 0 0 var(--em-accent);
  background: var(--em-accent-soft);
}

.event-row.skipped strong {
  color: var(--em-pink-strong);
}

.event-row.failed strong {
  color: var(--em-danger);
}

.event-row strong,
.event-row span,
.event-row small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.event-row span,
.event-row small {
  margin-top: 4px;
  color: var(--em-muted);
  font-size: 12px;
}

@media (max-width: 980px) {
  .event-list {
    width: auto;
    flex: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .event-row {
    transition: none;
  }
}
</style>
