<template>
  <section class="state-block" :class="[`tone-${tone}`, { compact }]" role="status">
    <div class="state-mark" aria-hidden="true">
      <span></span>
    </div>
    <div class="state-copy">
      <strong>{{ title }}</strong>
      <p v-if="description">{{ description }}</p>
      <slot></slot>
    </div>
  </section>
</template>

<script setup lang="ts">
type StateTone = 'neutral' | 'loading' | 'danger'

withDefaults(
  defineProps<{
    title: string
    description?: string
    tone?: StateTone
    compact?: boolean
  }>(),
  {
    description: '',
    tone: 'neutral',
    compact: false
  }
)
</script>

<style scoped>
.state-block {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: color-mix(in srgb, var(--em-panel) 94%, transparent);
  color: var(--em-text-soft);
  padding: var(--em-space-4);
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  box-shadow: var(--em-shadow-xs);
}

.state-block.compact {
  padding: var(--em-space-3);
  border-radius: var(--em-radius-md);
  grid-template-columns: 22px minmax(0, 1fr);
  gap: 8px;
  box-shadow: none;
}

.state-mark {
  width: 28px;
  height: 28px;
  border-radius: var(--em-radius-sm);
  display: grid;
  place-items: center;
  background: var(--em-accent-soft);
}

.compact .state-mark {
  width: 22px;
  height: 22px;
  border-radius: 7px;
}

.state-mark span {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--em-accent);
  box-shadow: 0 0 0 4px rgba(82, 119, 255, 0.12);
}

.tone-loading .state-mark span {
  animation: state-pulse 1s ease-in-out infinite;
}

.tone-danger {
  border-color: var(--em-danger-border);
  background: var(--em-danger-soft);
}

.tone-danger .state-mark {
  background: color-mix(in srgb, var(--em-danger) 14%, transparent);
}

.tone-danger .state-mark span {
  background: var(--em-danger);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--em-danger) 16%, transparent);
}

.state-copy {
  min-width: 0;
  display: grid;
  gap: 4px;
}

.state-copy strong {
  color: var(--em-text);
  font-size: 14px;
  line-height: 1.35;
}

.compact .state-copy strong {
  font-size: 13px;
}

.tone-danger .state-copy strong {
  color: var(--em-danger);
}

.state-copy p {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.5;
}

@keyframes state-pulse {
  0%,
  100% {
    transform: scale(0.9);
    opacity: 0.55;
  }

  50% {
    transform: scale(1.1);
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tone-loading .state-mark span {
    animation: none;
  }
}
</style>
