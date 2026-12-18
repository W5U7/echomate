<template>
  <section class="live2d-event-debug">
    <header class="event-header">
      <div>
        <h2>主动任务</h2>
        <p class="subtitle">查看最近主动任务的模型输入输出和原始调试数据。</p>
      </div>
      <button
        class="icon-btn"
        type="button"
        title="刷新"
        :disabled="loadingList"
        @click="loadTasks"
      >
        <Refresh class="icon" />
      </button>
    </header>

    <StateBlock
      v-if="errorMessage"
      class="debug-state"
      title="加载主动任务失败"
      :description="errorMessage"
      tone="danger"
      compact
    />
    <StateBlock
      v-else-if="loadingList"
      class="debug-state"
      title="正在加载主动任务"
      tone="loading"
      compact
    />

    <div class="debug-layout">
      <ProactiveTaskList
        :tasks="tasks"
        :selected-task-id="selectedTaskSummary?.task_id"
        :loading="loadingList"
        @select="selectTask"
      />
      <ProactiveTaskDetail
        :summary="selectedTaskSummary"
        :task="selectedTask"
        :loading="loadingTask"
        :error="taskErrorMessage"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { toRef } from 'vue'
import { Refresh } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import 'element-plus/es/components/message/style/css'

import StateBlock from '@renderer/components/StateBlock.vue'

import ProactiveTaskDetail from './live2d-proactive/ProactiveTaskDetail.vue'
import ProactiveTaskList from './live2d-proactive/ProactiveTaskList.vue'
import { useLive2DProactiveTaskExplorer } from './live2d-proactive/useLive2DProactiveTaskExplorer'

interface Props {
  characterId: number
}

const props = defineProps<Props>()

const {
  tasks,
  selectedTaskSummary,
  selectedTask,
  loadingList,
  loadingTask,
  errorMessage,
  taskErrorMessage,
  loadTasks,
  selectTask
} = useLive2DProactiveTaskExplorer(toRef(props, 'characterId'), {
  onListError: (message) => ElMessage.error(message)
})
</script>

<style scoped>
.live2d-event-debug {
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 0;
}

.event-header,
.debug-layout {
  display: flex;
}

.event-header {
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--em-border);
}

.live2d-event-debug h2 {
  margin: 0;
  color: var(--em-text);
  font-size: 18px;
}

.subtitle {
  margin: 6px 0 0;
  color: var(--em-muted);
  font-size: 13px;
}

.debug-state {
  margin-bottom: 12px;
}

.icon-btn {
  width: 34px;
  height: 34px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-accent-strong);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.icon-btn:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}

.icon {
  width: 16px;
  height: 16px;
}

.debug-layout {
  align-items: stretch;
  gap: 12px;
  min-height: 340px;
}

@media (max-width: 980px) {
  .debug-layout {
    display: grid;
  }
}
</style>
