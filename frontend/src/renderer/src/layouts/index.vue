<template>
  <div class="layout-container">
    <Sidebar />

    <div class="content-container">
      <AppMain />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import Sidebar from './sidebar/index.vue'
import AppMain from './mainapp/index.vue'

let unsubscribeChatStream: (() => void) | null = null

onMounted(() => {
  unsubscribeChatStream = chatStreamManager.subscribe((event) => {
    window.api.chatStream.forward(event.event, JSON.stringify(event.data))
  })
})

onBeforeUnmount(() => {
  unsubscribeChatStream?.()
  unsubscribeChatStream = null
  chatStreamManager.disconnect()
})
</script>

<style scoped>
.layout-container {
  display: flex;
  height: 100%;
  min-height: 0;
  width: 100%;
  background:
    linear-gradient(90deg, rgba(255, 255, 255, 0.62), rgba(246, 248, 255, 0)), var(--em-bg);
  overflow: hidden;
}

.content-container {
  display: flex;
  flex: 1;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: transparent;
}
</style>
