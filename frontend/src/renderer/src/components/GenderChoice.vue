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
  gap: 8px;
  height: var(--field-control-height, 40px);
}

.gender-option {
  height: 100%;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel, #ffffff);
  color: var(--em-text-soft);
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    color 0.16s ease,
    box-shadow 0.16s ease;
}

.gender-option:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--em-accent) 34%, var(--em-border));
  color: var(--em-text);
}

.gender-option[aria-checked='true'] {
  border-color: color-mix(in srgb, var(--em-accent) 55%, var(--em-border));
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.12);
}

.gender-option:disabled {
  opacity: 0.7;
  cursor: not-allowed;
}
</style>
