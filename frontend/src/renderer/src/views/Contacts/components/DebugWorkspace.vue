<template>
  <section class="debug-workspace">
    <header class="workspace-header">
      <div>
        <span class="workspace-kicker">Developer tools</span>
        <h2>调试工作台</h2>
        <p>集中查看模型输入输出与屏幕识别结果，按需展开原始数据。</p>
      </div>
      <span class="workspace-badge">仅开发调试</span>
    </header>

    <nav class="workspace-nav" aria-label="调试数据类型">
      <button
        v-for="item in sections"
        :key="item.id"
        class="workspace-nav-item"
        :class="{ active: activeSection === item.id }"
        type="button"
        @click="activeSection = item.id"
      >
        <span class="nav-index">{{ item.index }}</span>
        <span class="nav-copy">
          <strong>{{ item.label }}</strong>
          <small>{{ item.description }}</small>
        </span>
      </button>
    </nav>

    <div class="workspace-content">
      <Transition enter-active-class="em-panel-enter" mode="out-in">
        <KeepAlive>
          <component :is="activeComponent" :character-id="characterId" />
        </KeepAlive>
      </Transition>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'

import PromptDebugCard from './PromptDebugCard.vue'

const Live2DProactiveEventCard = defineAsyncComponent(
  () => import('./Live2DProactiveEventCard.vue')
)
const ScreenObservationDebugCard = defineAsyncComponent(
  () => import('./ScreenObservationDebugCard.vue')
)

interface Props {
  characterId: number
}

defineProps<Props>()

type DebugSection = 'prompt' | 'proactive' | 'screen'

const activeSection = ref<DebugSection>('prompt')
const activeComponent = computed(() => {
  if (activeSection.value === 'proactive') return Live2DProactiveEventCard
  if (activeSection.value === 'screen') return ScreenObservationDebugCard
  return PromptDebugCard
})
const sections: Array<{
  id: DebugSection
  index: string
  label: string
  description: string
}> = [
  { id: 'prompt', index: '01', label: 'Prompt 与模型', description: '上下文、Token 与输出' },
  { id: 'proactive', index: '02', label: '主动任务', description: '模型与原始数据' },
  { id: 'screen', index: '03', label: '屏幕观察', description: '截图、识图与原始结果' }
]
</script>

<style scoped>
.debug-workspace {
  min-width: 0;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  box-shadow: var(--em-shadow-card);
  overflow: hidden;
}

.workspace-header {
  min-height: 90px;
  padding: 20px 22px 18px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  border-bottom: 1px solid var(--em-border);
  background:
    radial-gradient(circle at 92% 0%, rgba(82, 119, 255, 0.12), transparent 34%), var(--em-panel);
}

.workspace-kicker {
  display: block;
  margin-bottom: 5px;
  color: var(--em-accent);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.workspace-header h2 {
  margin: 0;
  color: var(--em-text);
  font-size: 21px;
  line-height: 1.25;
}

.workspace-header p {
  margin: 6px 0 0;
  color: var(--em-muted);
  font-size: 13px;
  line-height: 1.5;
}

.workspace-badge {
  flex: 0 0 auto;
  border: 1px solid rgba(82, 119, 255, 0.2);
  border-radius: 999px;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  padding: 5px 9px;
  font-size: 11px;
  font-weight: 700;
}

.workspace-nav {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 10px;
  border-bottom: 1px solid var(--em-border);
  background: var(--em-panel-soft);
}

.workspace-nav-item {
  min-width: 0;
  min-height: 58px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--em-text-soft);
  padding: 9px 10px;
  display: flex;
  align-items: center;
  gap: 10px;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.workspace-nav-item:hover {
  background: color-mix(in srgb, var(--em-panel) 72%, transparent);
}

.workspace-nav-item:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 1px;
}

.workspace-nav-item.active {
  border-color: color-mix(in srgb, var(--em-accent) 28%, var(--em-border));
  background: var(--em-panel);
  box-shadow: var(--em-shadow-xs);
}

.nav-index {
  flex: 0 0 auto;
  color: var(--em-muted);
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
}

.workspace-nav-item.active .nav-index,
.workspace-nav-item.active strong {
  color: var(--em-accent-strong);
}

.nav-copy {
  min-width: 0;
  display: grid;
  gap: 3px;
}

.nav-copy strong,
.nav-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-copy strong {
  color: var(--em-text);
  font-size: 13px;
}

.nav-copy small {
  color: var(--em-muted);
  font-size: 11px;
}

.workspace-content {
  min-width: 0;
  padding: 18px;
  background: color-mix(in srgb, var(--em-panel-soft) 68%, transparent);
}

@media (max-width: 760px) {
  .workspace-header {
    padding: 16px;
  }

  .workspace-badge,
  .nav-index,
  .nav-copy small {
    display: none;
  }

  .workspace-nav-item {
    min-height: 42px;
    justify-content: center;
    padding: 8px;
    text-align: center;
  }

  .workspace-content {
    padding: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .workspace-nav-item {
    transition: none;
  }
}
</style>
