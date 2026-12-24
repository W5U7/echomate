<template>
  <div class="layout-container">
    <Sidebar />

    <div class="content-container">
      <AppMain />
    </div>

    <CommandPalette :open="commandPaletteOpen" @close="commandPaletteOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { getApiOrigin } from '@renderer/config/runtime'
import CommandPalette from '@renderer/components/CommandPalette.vue'
import { chatStreamManager } from '@renderer/services/chatStreamManager'
import { setPendingProactiveAnchor } from '@renderer/services/proactiveChatHandoffStore'
import { expireSession, getSessionEpoch } from '@renderer/services/sessionCoordinator'
import { refreshAccessToken } from '@renderer/services/util/api'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import { ApiAuthenticationExpiredError } from '@renderer/types/common'
import Sidebar from './sidebar/index.vue'
import AppMain from './mainapp/index.vue'

const route = useRoute()
const router = useRouter()
const commandPaletteOpen = ref(false)

function handleGlobalKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    commandPaletteOpen.value = !commandPaletteOpen.value
  }
}

let unsubscribeChatStream: (() => void) | null = null
let unsubscribeChatStreamState: (() => void) | null = null
let unsubscribePetStateSync: (() => void) | null = null
let unsubscribeMainWindowNavigate: (() => void) | null = null
let unsubscribeOpenMainChat: (() => void) | null = null

watch(
  () => route.name,
  (routeName) => {
    chatWorkspaceStore.setDashboardRouteActive(routeName === 'dashboard')
  },
  { immediate: true }
)

onMounted(() => {
  chatStreamManager.setAuthRecoveryHandler(async () => {
    const recoveryEpoch = getSessionEpoch()
    const recoveryOrigin = getApiOrigin()
    try {
      await refreshAccessToken()
      return 'recovered'
    } catch (error) {
      if (error instanceof ApiAuthenticationExpiredError) {
        if (getSessionEpoch() === recoveryEpoch && getApiOrigin() === recoveryOrigin) {
          await expireSession({ reason: 'expired' })
        }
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
  const initialStreamState = chatStreamManager.getState()
  window.api.chatStream.reportStatus(initialStreamState)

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

  unsubscribeOpenMainChat = window.api.live2dPet.onOpenMainChat((anchor) => {
    setPendingProactiveAnchor(anchor)
    chatWorkspaceStore.setActiveHistoryChannel('chat')
    chatWorkspaceStore.setActiveCharacterId(anchor.characterId)
    if (router.currentRoute.value.name !== 'dashboard') {
      void router.push({ name: 'dashboard' })
    }
  })

  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown)
  chatWorkspaceStore.setDashboardRouteActive(false)
  chatStreamManager.setAuthRecoveryHandler(null)
  unsubscribeOpenMainChat?.()
  unsubscribeOpenMainChat = null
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
  background: var(--em-bg);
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
