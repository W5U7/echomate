<template>
  <div class="birthday-fields" role="group" :aria-label="label">
    <label class="date-shell">
      <span class="sr-only">年</span>
      <select
        class="date-select"
        data-part="year"
        :value="draft.year"
        :disabled="disabled"
        @change="updatePart('year', $event)"
      >
        <option value="">年</option>
        <option v-for="year in years" :key="year" :value="String(year)">{{ year }}年</option>
      </select>
    </label>

    <label class="date-shell">
      <span class="sr-only">月</span>
      <select
        class="date-select"
        data-part="month"
        :value="draft.month"
        :disabled="disabled"
        @change="updatePart('month', $event)"
      >
        <option value="">月</option>
        <option v-for="month in months" :key="month" :value="pad2(month)">{{ month }}月</option>
      </select>
    </label>

    <label class="date-shell">
      <span class="sr-only">日</span>
      <select
        class="date-select"
        data-part="day"
        :value="draft.day"
        :disabled="disabled"
        @change="updatePart('day', $event)"
      >
        <option value="">日</option>
        <option v-for="day in days" :key="day" :value="pad2(day)">{{ day }}日</option>
      </select>
    </label>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import {
  birthDayOptions,
  birthMonthOptions,
  birthYearOptions,
  joinIsoDate,
  pad2,
  splitIsoDate,
  type BirthdayParts
} from './birthdayFields'

interface Props {
  modelValue: string
  disabled?: boolean
  label?: string
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false,
  label: '生日'
})

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void
  (event: 'incompleteChange', incomplete: boolean): void
}>()

const today = new Date()
const years = birthYearOptions(today)
const draft = ref<BirthdayParts>(splitIsoDate(props.modelValue))
const months = computed(() => birthMonthOptions(draft.value.year, today))
const days = computed(() => birthDayOptions(draft.value.year, draft.value.month, today))

function isDraftIncomplete(parts: BirthdayParts): boolean {
  const filledCount = [parts.year, parts.month, parts.day].filter(Boolean).length
  return filledCount > 0 && filledCount < 3
}

let lastEmittedModelValue: string | null = null

watch(
  () => props.modelValue,
  (value, previous) => {
    if (lastEmittedModelValue !== null && value === lastEmittedModelValue) {
      lastEmittedModelValue = null
      return
    }
    lastEmittedModelValue = null
    if (value) {
      draft.value = splitIsoDate(value)
      emit('incompleteChange', false)
      return
    }
    if (previous) {
      draft.value = { year: '', month: '', day: '' }
      emit('incompleteChange', false)
    }
  }
)

function updatePart(part: keyof BirthdayParts, event: Event): void {
  draft.value = {
    ...draft.value,
    [part]: (event.target as HTMLSelectElement).value
  }
  const joined = joinIsoDate(draft.value, today)
  lastEmittedModelValue = joined !== props.modelValue ? joined : null
  emit('incompleteChange', isDraftIncomplete(draft.value))
  emit('update:modelValue', joined)
}
</script>

<style scoped>
.birthday-fields {
  display: grid;
  grid-template-columns: 1.2fr 1fr 1fr;
  gap: 8px;
}

.date-shell {
  position: relative;
  min-width: 0;
}

.date-shell::after {
  position: absolute;
  top: 50%;
  right: 12px;
  width: 7px;
  height: 7px;
  border-right: 1.5px solid var(--em-muted);
  border-bottom: 1.5px solid var(--em-muted);
  transform: translateY(-70%) rotate(45deg);
  pointer-events: none;
  content: '';
}

.date-select {
  width: 100%;
  height: var(--field-control-height, 40px);
  box-sizing: border-box;
  appearance: none;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel, #ffffff);
  padding: 0 28px 0 12px;
  color: var(--em-text);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}

.date-select:focus {
  outline: none;
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.date-select:disabled {
  opacity: 0.7;
  cursor: not-allowed;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
