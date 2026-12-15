<template>
  <nav class="detail-tabs" aria-label="调试详情视图">
    <button
      v-for="tab in tabs"
      :key="tab.id"
      class="detail-tab"
      :class="{ active: active === tab.id }"
      type="button"
      @click="emit('update:active', tab.id)"
    >
      {{ tab.label }}
      <small v-if="tab.meta">{{ tab.meta }}</small>
    </button>
  </nav>
</template>

<script setup lang="ts">
interface DebugDetailTab {
  id: string
  label: string
  meta?: string | number
}

interface Props {
  active: string
  tabs: DebugDetailTab[]
}

defineProps<Props>()

const emit = defineEmits<{
  (event: 'update:active', value: string): void
}>()
</script>

<style scoped>
.detail-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  padding: 3px;
  border: 1px solid var(--em-border);
  border-radius: 9px;
  background: var(--em-panel-soft);
  scrollbar-width: none;
}

.detail-tabs::-webkit-scrollbar {
  display: none;
}

.detail-tab {
  flex: 0 0 auto;
  min-height: 31px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--em-muted);
  padding: 0 10px;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.detail-tab:hover {
  color: var(--em-text);
}

.detail-tab:focus-visible {
  outline: 2px solid rgba(82, 119, 255, 0.42);
  outline-offset: -1px;
}

.detail-tab.active {
  background: #ffffff;
  color: var(--em-accent-strong);
  box-shadow: 0 2px 8px rgba(31, 38, 54, 0.08);
}

.detail-tab small {
  margin-left: 4px;
  color: inherit;
  font-size: 10px;
  opacity: 0.72;
}
</style>
