<template>
  <div class="layout-container">
    <Sidebar />

    <div class="content-container">
      <AppMain />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { expireSession } from '@renderer/services/sessionCoordinator'
import { refreshAccessToken } from '@renderer/services/util/api'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import { ApiAuthenticationExpiredError } from '@renderer/types/common'
import Sidebar from './sidebar/index.vue'
import AppMain from './mainapp/index.vue'

const route = useRoute()
const router = useRouter()

let unsubscribeChatStream: (() => void) | null = null
let unsubscribeChatStreamState: (() => void) | null = null
let unsubscribePetStateSync: (() => void) | null = null
let unsubscribeMainWindowNavigate: (() => void) | null = null

watch(
  () => route.name,
  (routeName) => {
    chatWorkspaceStore.setDashboardRouteActive(routeName === 'dashboard')
  },
  { immediate: true }
)

onMounted(() => {
  chatStreamManager.setAuthRecoveryHandler(async () => {
    try {
      await refreshAccessToken()
      return 'recovered'
    } catch (error) {
      if (error instanceof ApiAuthenticationExpiredError) {
        await expireSession({ reason: 'expired' })
        return 'expired'
      }
      return 'transient'
    }
  })

  unsubscribeChatStreamState = chatStreamManager.onStateChange((state) => {
    window.api.chatStream.reportStatus(state)
  })
  unsubscribeChatStream = chatStreamManager.subscribe((event) => {
    chatWorkspaceStore.handleStreamEvent(event)
    window.api.chatStream.forward(event.event, JSON.stringify(event.data))
  })
  window.api.chatStream.reportStatus(chatStreamManager.getState())

  void window.api.live2dPet
    .getSyncSnapshot()
    .then((snapshot) => {
      chatWorkspaceStore.syncPetState(snapshot)
    })
    .catch(() => undefined)

  unsubscribePetStateSync = window.api.live2dPet.onStateSync((snapshot) => {
    chatWorkspaceStore.syncPetState(snapshot)
  })

  unsubscribeMainWindowNavigate = window.api.mainWindow.onNavigate((payload) => {
    if (payload.characterId) {
      chatWorkspaceStore.setActiveHistoryChannel('chat')
      chatWorkspaceStore.setActiveCharacterId(payload.characterId)
    }
    if (router.currentRoute.value.path !== payload.path) {
      void router.push(payload.path)
    }
  })
})

onBeforeUnmount(() => {
  chatWorkspaceStore.setDashboardRouteActive(false)
  chatStreamManager.setAuthRecoveryHandler(null)
  unsubscribeChatStream?.()
  unsubscribeChatStream = null
  unsubscribeChatStreamState?.()
  unsubscribeChatStreamState = null
  unsubscribePetStateSync?.()
  unsubscribePetStateSync = null
  unsubscribeMainWindowNavigate?.()
  unsubscribeMainWindowNavigate = null
  chatStreamManager.disconnect()
  window.api.chatStream.reportStatus('closed')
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
