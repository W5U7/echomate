<template>
  <div
    class="gender-choice"
    role="radiogroup"
    :aria-label="label"
    :aria-disabled="disabled ? 'true' : undefined"
  >
    <button
      v-for="option in USER_GENDER_OPTIONS"
      :key="option.value"
      type="button"
      class="gender-option"
      role="radio"
      :data-gender="option.value"
      :aria-checked="modelValue === option.value"
      :disabled="disabled"
      @click="select(option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<script setup lang="ts">
import type { UserGender } from '@renderer/types/authServiceType'
import { USER_GENDER_OPTIONS } from '@renderer/utils/authPolicy'

interface Props {
  modelValue: UserGender | ''
  disabled?: boolean
  clearable?: boolean
  label?: string
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false,
  clearable: false,
  label: '性别'
})

const emit = defineEmits<{
  (event: 'update:modelValue', value: UserGender | ''): void
}>()

function select(value: UserGender): void {
  if (props.disabled) return
  if (props.clearable && props.modelValue === value) {
    emit('update:modelValue', '')
    return
  }
  emit('update:modelValue', value)
}
</script>

<style scoped>
.gender-choice {
  display: grid;
  grid-template-columns: 1fr 1fr 1.35fr;
  gap: 3px;
  padding: 3px;
  height: var(--field-control-height, 42px);
  box-sizing: border-box;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-panel-soft);
}

.gender-option {
  height: 100%;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--em-muted);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.gender-option:hover:not(:disabled):not([aria-checked='true']) {
  background: color-mix(in srgb, var(--em-panel) 62%, transparent);
  color: var(--em-text);
}

.gender-option[aria-checked='true'] {
  border-color: var(--em-segmented-active-border);
  background: var(--em-segmented-active-bg);
  color: var(--em-accent-strong);
  font-weight: 700;
  box-shadow: var(--em-segmented-active-shadow);
}

.gender-option:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 1px;
}

.gender-option:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}
</style>
