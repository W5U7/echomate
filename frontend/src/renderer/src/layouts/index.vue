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
import { useRouter } from 'vue-router'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { setPendingProactiveAnchor } from '@renderer/services/proactiveChatHandoffStore'
import Sidebar from './sidebar/index.vue'
import AppMain from './mainapp/index.vue'

const router = useRouter()

let unsubscribeChatStream: (() => void) | null = null
let unsubscribeStreamState: (() => void) | null = null
let unsubscribeOpenMainChat: (() => void) | null = null

onMounted(() => {
  unsubscribeStreamState = chatStreamManager.subscribeState((state) => {
    window.api.chatStream.reportReadyState(state === 'open')
  })
  unsubscribeChatStream = chatStreamManager.subscribe((event) => {
    window.api.chatStream.forward(event.event, JSON.stringify(event.data))
  })
  unsubscribeOpenMainChat = window.api.live2dPet.onOpenMainChat((anchor) => {
    setPendingProactiveAnchor(anchor)
    if (router.currentRoute.value.name !== 'dashboard') {
      void router.push({ name: 'dashboard' })
    }
  })
})

onBeforeUnmount(() => {
  unsubscribeOpenMainChat?.()
  unsubscribeOpenMainChat = null
  unsubscribeStreamState?.()
  unsubscribeStreamState = null
  window.api.chatStream.reportReadyState(false)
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
