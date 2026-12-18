<template>
  <Teleport to="body">
    <div class="em-toast-stack" aria-live="polite" aria-atomic="false">
      <TransitionGroup name="em-toast-slide">
        <div
          v-for="item in toastItems"
          :key="item.id"
          class="em-toast"
          :class="[`em-toast--${item.type}`, item.customClass]"
          :role="item.type === 'error' ? 'alert' : 'status'"
        >
          <span class="em-toast__icon" aria-hidden="true">
            <svg v-if="item.type === 'success'" viewBox="0 0 20 20" fill="none">
              <circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.8" />
              <path
                d="M6.5 10.2L8.9 12.6L13.8 7.6"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            <svg v-else-if="item.type === 'warning'" viewBox="0 0 20 20" fill="none">
              <path
                d="M10 2.8L17.6 16.2H2.4L10 2.8Z"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linejoin="round"
              />
              <path
                d="M10 7.6V11.4"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
              <circle cx="10" cy="13.9" r="0.95" fill="currentColor" />
            </svg>
            <svg v-else-if="item.type === 'error'" viewBox="0 0 20 20" fill="none">
              <circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.8" />
              <path
                d="M7.2 7.2L12.8 12.8M12.8 7.2L7.2 12.8"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
            </svg>
            <svg v-else viewBox="0 0 20 20" fill="none">
              <circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.8" />
              <path
                d="M10 9.1V13.6"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
              <circle cx="10" cy="6.6" r="1" fill="currentColor" />
            </svg>
          </span>
          <span class="em-toast__content">{{ item.message }}</span>
          <span v-if="item.count > 1" class="em-toast__badge">{{ item.count }}</span>
          <button
            type="button"
            class="em-toast__close"
            aria-label="关闭提示"
            @click="dismissToast(item.id)"
          >
            <svg viewBox="0 0 16 16" fill="none">
              <path
                d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
              />
            </svg>
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { dismissToast, toastItems } from '@renderer/utils/uiFeedback'
</script>
