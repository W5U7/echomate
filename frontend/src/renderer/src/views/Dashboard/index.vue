<template>
  <main class="dashboard-shell">
    <FriendListPanel
      ref="friendListRef"
      @select="activeCharacter = $event"
      @characters-loaded="hasCharacters = $event"
    />
    <ChatPanel
      :active-character="activeCharacter"
      :has-characters="hasCharacters"
      @conversation-updated="syncConversationPreview"
    />
  </main>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import type { ConversationSummary } from '@renderer/types/conversationContract'
import type { CharacterItem } from '@renderer/types/characterServiceType'
import ChatPanel from '@renderer/views/Dashboard/components/ChatPanel.vue'
import FriendListPanel from '@renderer/views/Dashboard/components/FriendListPanel.vue'

defineOptions({
  name: 'DashboardView'
})

type FriendListPanelExpose = {
  patchConversation: (conversation: ConversationSummary) => void
}

const activeCharacter = ref<CharacterItem | null>(null)
const hasCharacters = ref<boolean | null>(null)
const friendListRef = ref<FriendListPanelExpose | null>(null)

function syncConversationPreview(conversation: ConversationSummary): void {
  friendListRef.value?.patchConversation(conversation)
}
</script>

<style scoped>
.dashboard-shell {
  width: 100%;
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: 318px minmax(0, 1fr);
  overflow: hidden;
  background: transparent;
}

@media (max-width: 960px) {
  .dashboard-shell {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
  }
}
</style>
