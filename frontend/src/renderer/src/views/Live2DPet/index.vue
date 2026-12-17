<template>
  <main class="live2d-pet-page" :class="{ dragging: isDragging }">
    <Live2DPetCharacter ref="characterComponentRef" :scale-multiplier="scaleMultiplier" />

    <Live2DPetBubble
      ref="bubbleComponentRef"
      :compact-text="bubbleCompactText"
      :interactive="Boolean(bubbleMetadata && bubbleTone === 'normal')"
      :max-bottom-px="bubbleMaxBottomPx"
      :text="bubbleText"
      :tone="bubbleTone"
      :visible="bubbleVisible"
      @dismiss="handleBubbleDismiss"
      @handoff="handleBubbleHandoff"
      @hover-end="bubble.resumeHide()"
      @hover-start="bubble.pauseHide()"
    />

    <div
      class="pet-hit-layer"
      @contextmenu.prevent.stop="openContextMenu($event)"
      @pointerdown="handlePointerDown"
    ></div>
  </main>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { parseChatStreamEvent } from '@renderer/services/chatStreamManager'
import { reportLive2DProactiveFeedbackByCharacter } from '@renderer/services/screenObservationService'
import type { ChatStreamEvent } from '@renderer/types/chatStreamContract'
import type {
  Live2DPetCharacterContext,
  Live2DPetCommand,
  ProactiveContextAnchor
} from '@shared/electronIpcContract'
import { isLive2DEmotion } from '@shared/live2dModelContract'

import { createLive2DProactiveScheduler } from './application/proactiveScheduler'
import Live2DPetBubble from './components/Live2DPetBubble.vue'
import Live2DPetCharacter, {
  type Live2DPetCharacterExposed
} from './components/Live2DPetCharacter.vue'
import { useLive2DPetBubble } from './composables/useLive2DPetBubble'
import { useLive2DPetPointer } from './composables/useLive2DPetPointer'
import { useLive2DPetStreamDelivery } from './composables/useLive2DPetStreamDelivery'
import { loadLatestAssistantEmotion } from './live2dPetEmotionHydration'
import { dispatchLive2DPetEvent, live2DPetState } from './live2dPetState'

interface Live2DPetBubbleExposed {
  getElement: () => HTMLElement | null
}

const petState = live2DPetState
const characterComponentRef = ref<Live2DPetCharacterExposed | null>(null)
const bubbleComponentRef = ref<Live2DPetBubbleExposed | null>(null)
const scaleMultiplier = ref(1)
const bubbleMaxBottomPx = ref<number | null>(null)

const bubble = useLive2DPetBubble({
  onAutoHide: (meta) => {
    if (!meta?.interactionId) return
    void reportLive2DProactiveFeedbackByCharacter(meta.characterId, {
      interaction_id: meta.interactionId,
      observation_id: meta.observationId,
      signal_type: 'bubble_ignored',
      topic_tag: meta.topicTag,
      app_category: meta.appCategory
    }).catch(() => undefined)
  }
})
const {
  text: bubbleText,
  compactText: bubbleCompactText,
  metadata: bubbleMetadata,
  visible: bubbleVisible,
  tone: bubbleTone
} = bubble
const proactiveScheduler = createLive2DProactiveScheduler({
  notifyScreenObservation: () => {
    if (petState.characterId !== null) {
      dispatchLive2DPetEvent({ type: 'observing', characterId: petState.characterId })
    }
  }
})
const pointer = useLive2DPetPointer({
  getBubbleElement: () => bubbleComponentRef.value?.getElement() ?? null,
  hitTestPet: (clientX, clientY) => characterComponentRef.value?.hitTest(clientX, clientY) ?? false,
  getInteractiveBounds: () => characterComponentRef.value?.getInteractiveBounds() ?? null,
  onInteraction: (event) => characterComponentRef.value?.handleInteraction(event)
})
const { isDragging, openContextMenu, handlePointerDown } = pointer
const streamDelivery = useLive2DPetStreamDelivery({ bubble })

let removeCommandListener: (() => void) | null = null
let unsubscribeChatStream: (() => void) | null = null
let stopActivePetCharacterWatcher: (() => void) | null = null
let mounted = false
let receivedSelectionCommand = false
let hydrationVersion = 0

function handleBubbleHandoff(): void {
  const meta = bubbleMetadata.value
  if (!meta) return
  const anchor: ProactiveContextAnchor = {
    characterId: meta.characterId,
    proactiveMessageId: meta.proactiveMessageId,
    observationId: meta.observationId,
    interactionId: meta.interactionId,
    bubbleText: meta.bubbleText || bubbleText.value,
    topicTag: meta.topicTag,
    appCategory: meta.appCategory
  }
  window.api.live2dPet.openMainChat(anchor)
  if (meta.interactionId) {
    void reportLive2DProactiveFeedbackByCharacter(meta.characterId, {
      interaction_id: meta.interactionId,
      observation_id: meta.observationId,
      signal_type: 'bubble_reply',
      topic_tag: meta.topicTag,
      app_category: meta.appCategory
    }).catch(() => undefined)
  }
  bubble.reset()
}

function handleBubbleDismiss(): void {
  const meta = bubbleMetadata.value
  if (meta?.interactionId) {
    void reportLive2DProactiveFeedbackByCharacter(meta.characterId, {
      interaction_id: meta.interactionId,
      observation_id: meta.observationId,
      signal_type: 'bubble_dismiss',
      topic_tag: meta.topicTag,
      app_category: meta.appCategory
    }).catch(() => undefined)
  }
  bubble.reset()
}

function handleCommand(command: Live2DPetCommand): void {
  if (command.type === 'select-character') {
    receivedSelectionCommand = true
    applySelection(command)
    return
  }

  if (command.type === 'set-renderer-preference') {
    dispatchLive2DPetEvent(command)
    return
  }

  const result = dispatchLive2DPetEvent(command)
  if (result === 'applied') {
    proactiveScheduler.handleCharacterConfigChanged(command.characterId)
  }
}

function handleStreamEvent(event: ChatStreamEvent): void {
  const result = streamDelivery.handleEvent(event)
  if (result === 'applied' && streamCarriesEmotion(event)) hydrationVersion += 1
}

function applySelection(context: Live2DPetCharacterContext): void {
  const previousCharacterId = petState.characterId
  dispatchLive2DPetEvent({ type: 'select-character', ...context })
  if (previousCharacterId === context.characterId) return

  hydrationVersion += 1
  bubble.reset()
  if (context.characterId !== null) {
    void hydrateSelectionEmotion(context.characterId, hydrationVersion)
  }
}

async function initializePetRuntime(): Promise<void> {
  try {
    const [context, preferences, settings] = await Promise.all([
      window.api.live2dPet.getContext(),
      window.api.live2dPet.getRendererPreferences(),
      window.api.live2dPet.getSettings()
    ])
    if (!mounted) return
    scaleMultiplier.value = settings.scaleMultiplier
    dispatchLive2DPetEvent({ type: 'set-renderer-preference', preferences })
    if (!receivedSelectionCommand) applySelection(context)
    syncBubbleAnchor()
  } catch (error) {
    console.error('failed to initialize Live2D pet character context', error)
  }

  if (!mounted) return
  proactiveScheduler.start()
  stopActivePetCharacterWatcher = watch(
    () => petState.characterId,
    (characterId) => {
      void proactiveScheduler.setCharacter(characterId)
    },
    { immediate: true }
  )
}

async function hydrateSelectionEmotion(characterId: number, version: number): Promise<void> {
  const restoredEmotion = await loadLatestAssistantEmotion(characterId)
  if (
    !mounted ||
    hydrationVersion !== version ||
    petState.characterId !== characterId ||
    !restoredEmotion
  ) {
    return
  }

  dispatchLive2DPetEvent({
    type: 'hydrate-emotion',
    characterId,
    emotion: restoredEmotion
  })
}

function streamCarriesEmotion(event: ChatStreamEvent): boolean {
  if (event.event === 'pet_reaction') return isLive2DEmotion(event.data.emotion)
  if (event.event === 'reply_chunk') return isLive2DEmotion(event.data.emotion)
  if (event.event !== 'reply_done') return false
  return event.data.assistant_messages.some((message) => isLive2DEmotion(message.emotion))
}

function syncBubbleAnchor(): void {
  void nextTick(() => {
    const anchor = characterComponentRef.value?.getBubbleAnchor()
    bubbleMaxBottomPx.value = anchor ? anchor.maxBubbleBottomPx : null
  })
}

function handleWindowResize(): void {
  syncBubbleAnchor()
  void window.api.live2dPet
    .getSettings()
    .then((settings) => {
      if (mounted) scaleMultiplier.value = settings.scaleMultiplier
    })
    .catch(() => undefined)
}

watch(
  () => [
    petState.modelId,
    petState.rendererPreferences.rendererMode,
    petState.rendererPreferences.defaultPixelStyle,
    petState.rendererPreferences.pixelStyleOverride,
    bubbleVisible.value
  ],
  () => syncBubbleAnchor()
)

onMounted(() => {
  mounted = true
  pointer.start()
  window.addEventListener('resize', handleWindowResize)
  removeCommandListener = window.api.live2dPet.onCommand(handleCommand)
  unsubscribeChatStream = window.api.chatStream.onEvent((event, rawData) => {
    handleStreamEvent(parseChatStreamEvent(event, rawData))
  })
  void initializePetRuntime()
})

onBeforeUnmount(() => {
  mounted = false
  window.removeEventListener('resize', handleWindowResize)
  hydrationVersion += 1
  removeCommandListener?.()
  removeCommandListener = null
  unsubscribeChatStream?.()
  unsubscribeChatStream = null
  stopActivePetCharacterWatcher?.()
  stopActivePetCharacterWatcher = null
  proactiveScheduler.stop()
  streamDelivery.dispose()
  bubble.stop()
  pointer.stop()
})
</script>

<style scoped>
.live2d-pet-page {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background: transparent;
  user-select: none;
}

.live2d-pet-page.dragging {
  cursor: grabbing;
}

.pet-hit-layer {
  position: absolute;
  inset: 0;
  z-index: 10;
  background: transparent;
  cursor: grab;
}

.live2d-pet-page.dragging .pet-hit-layer {
  cursor: grabbing;
}
</style>
