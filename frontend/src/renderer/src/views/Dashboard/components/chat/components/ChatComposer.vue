<template>
  <footer class="chat-input">
    <input
      :value="modelValue"
      type="text"
      :disabled="disabled"
      placeholder="输入消息"
      @input="handleInput"
      @keydown.enter.prevent="emit('send')"
    />
    <button type="button" class="send-btn" :disabled="disabled" @click="emit('send')">
      {{ pending ? '发送中' : '发送' }}
    </button>
  </footer>
</template>

<script setup lang="ts">
defineProps<{
  modelValue: string
  disabled: boolean
  pending: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  send: []
}>()

function handleInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}
</script>

<style scoped>
.chat-input {
  flex-shrink: 0;
  border-top: 1px solid var(--em-border);
  padding: 12px;
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
  background: #ffffff;
}

.chat-input input {
  width: 100%;
  height: 42px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  padding: 0 12px;
  outline: none;
  font-size: 14px;
  font-family: inherit;
  box-sizing: border-box;
}

.chat-input input:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.send-btn {
  border: 0;
  width: 76px;
  height: 42px;
  border-radius: 8px;
  background: var(--em-accent);
  color: #ffffff;
  font-weight: 700;
  cursor: pointer;
}

.send-btn:hover:not(:disabled) {
  background: var(--em-accent-strong);
}

.send-btn:disabled,
.chat-input input:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}
</style>
