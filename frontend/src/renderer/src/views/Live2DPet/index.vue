<template>
  <main class="live2d-pet-page" :class="{ dragging: isDragging }">
    <Live2DPetCharacter ref="characterComponentRef" :scale-multiplier="scaleMultiplier" />

    <Live2DPetBubble
      ref="bubbleComponentRef"
      :compact-text="bubbleCompactText"
      :interactive="bubbleTone === 'normal' && bubbleText !== '...'"
      :max-bottom-px="bubbleMaxBottomPx"
      :text="bubbleText"
      :tone="bubbleTone"
      :visible="bubbleVisible"
      @dismiss="handleBubbleDismiss"
      @handoff="handleBubbleHandoff"
      @hover-change="handleBubbleHoverChange"
      @bubble-pointer-down="handlePointerDown"
      @bubble-context-menu="openContextMenu"
    />

    <button
      v-if="screenObservationArmed && !quickReplyVisible"
      ref="privacyPillRef"
      type="button"
      class="pet-privacy-pill"
      :class="{ 'is-paused': screenObservationPaused }"
      :title="
        screenObservationPaused
          ? '屏幕观察已暂停，点击恢复'
          : '当前伙伴已开启屏幕观察，点击立即暂停'
      "
      @pointerdown.stop
      @click.stop="toggleScreenObservationPaused"
    >
      <span class="privacy-dot"></span>
      <span>{{ screenObservationPaused ? '观察已暂停' : '观察中' }}</span>
    </button>

    <Live2DPetQuickReply
      ref="quickReplyComponentRef"
      :visible="quickReplyVisible"
      :sending="quickReplySending"
      @submit="handleQuickReplySubmit"
      @close="closeQuickReply"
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
import { sendConversationMessageByCharacter } from '@renderer/services/conversationService'
import { triggerLive2DProactiveMessageByCharacter } from '@renderer/services/live2dProactiveService'
import { reportLive2DProactiveFeedbackByCharacter } from '@renderer/services/screenObservationService'
import type { ChatStreamEvent } from '@renderer/types/chatStreamContract'
import { getErrorMessage } from '@renderer/utils'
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
import Live2DPetQuickReply from './components/Live2DPetQuickReply.vue'
import { useLive2DPetBubble } from './composables/useLive2DPetBubble'
import { useLive2DPetPointer } from './composables/useLive2DPetPointer'
import { useLive2DPetStreamDelivery } from './composables/useLive2DPetStreamDelivery'
import { loadLatestAssistantEmotion } from './live2dPetEmotionHydration'
import { dispatchLive2DPetEvent, live2DPetState } from './live2dPetState'

interface Live2DPetBubbleExposed {
  getElement: () => HTMLElement | null
}

interface Live2DPetQuickReplyExposed {
  getElement: () => HTMLElement | null
  focus: () => void
  clear: () => void
}

const petState = live2DPetState
const characterComponentRef = ref<Live2DPetCharacterExposed | null>(null)
const bubbleComponentRef = ref<Live2DPetBubbleExposed | null>(null)
const quickReplyComponentRef = ref<Live2DPetQuickReplyExposed | null>(null)
const privacyPillRef = ref<HTMLElement | null>(null)
const scaleMultiplier = ref(1)
const gravityEnabled = ref(false)
const screenObservationArmed = ref(false)
const screenObservationPaused = ref(false)
const bubbleMaxBottomPx = ref<number | null>(null)
const quickReplyVisible = ref(false)
const quickReplySending = ref(false)
let manualProactiveBusy = false
let pendingQuickReplyCharacterId: number | null = null
let pendingQuickReplyTimer: ReturnType<typeof setTimeout> | null = null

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
  },
  onScreenObservationConfigChange: (armed) => {
    screenObservationArmed.value = armed
  }
})
const pointer = useLive2DPetPointer({
  getBubbleElement: () => bubbleComponentRef.value?.getElement() ?? null,
  getExtraInteractiveElements: () => [
    privacyPillRef.value,
    quickReplyComponentRef.value?.getElement() ?? null
  ],
  hitTestPet: (clientX, clientY) => characterComponentRef.value?.hitTest(clientX, clientY) ?? false,
  getInteractiveBounds: () => characterComponentRef.value?.getInteractiveBounds() ?? null,
  isGravityEnabled: () => gravityEnabled.value,
  onInteraction: (event) => characterComponentRef.value?.handleInteraction(event),
  onBubbleClick: () => handleBubbleActivate(),
  onPetDoubleClick: () => window.api.live2dPet.openChat()
})
const { isDragging, openContextMenu, handlePointerDown } = pointer
const streamDelivery = useLive2DPetStreamDelivery({ bubble })

let removeCommandListener: (() => void) | null = null
let removeStateSyncListener: (() => void) | null = null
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

function handleBubbleActivate(): void {
  if (bubbleMetadata.value && bubbleTone.value === 'normal') {
    handleBubbleHandoff()
    return
  }
  window.api.live2dPet.openChat()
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

function handleBubbleHoverChange(hovered: boolean): void {
  if (hovered) {
    bubble.pauseAutoHide()
  } else {
    bubble.resumeAutoHide()
  }
}

async function toggleScreenObservationPaused(): Promise<void> {
  const nextPaused = !screenObservationPaused.value
  try {
    screenObservationPaused.value = await window.api.screenObservation.setPaused(nextPaused)
  } catch {
    // Ignore when IPC handler is unavailable (e.g. sandbox smoke)
  }
}

function clearPendingQuickReply(): void {
  pendingQuickReplyCharacterId = null
  if (pendingQuickReplyTimer !== null) {
    clearTimeout(pendingQuickReplyTimer)
    pendingQuickReplyTimer = null
  }
}

function closeQuickReply(): void {
  quickReplyVisible.value = false
  pointer.setForceInteractive(false)
}

function toggleQuickReply(): void {
  if (petState.characterId === null) {
    bubble.show('请先在主窗口选择一位伙伴再发消息～', 'normal', 2800)
    return
  }
  quickReplyVisible.value = !quickReplyVisible.value
  pointer.setForceInteractive(quickReplyVisible.value)
  if (quickReplyVisible.value) {
    void nextTick(() => quickReplyComponentRef.value?.focus())
  }
}

async function handleQuickReplySubmit(message: string): Promise<void> {
  const characterId = petState.characterId
  if (characterId === null || quickReplySending.value) return

  quickReplySending.value = true
  try {
    await sendConversationMessageByCharacter(characterId, { message })
    quickReplyComponentRef.value?.clear()
    closeQuickReply()
    clearPendingQuickReply()
    pendingQuickReplyCharacterId = characterId
    pendingQuickReplyTimer = setTimeout(() => {
      pendingQuickReplyCharacterId = null
      pendingQuickReplyTimer = null
    }, 60_000)
    bubble.show('已发送，正在等待回复…', 'normal', 4000)
  } catch (error) {
    bubble.show(getErrorMessage(error, '快捷发送失败，请稍后重试'), 'error', 3600)
  } finally {
    quickReplySending.value = false
  }
}

async function triggerManualProactive(): Promise<void> {
  const characterId = petState.characterId
  if (characterId === null) {
    bubble.show('请先在主窗口选择一位伙伴～', 'normal', 2800)
    return
  }
  if (manualProactiveBusy) return

  manualProactiveBusy = true
  try {
    const result = await triggerLive2DProactiveMessageByCharacter(characterId, {
      trigger_type: 'manual',
      source: 'system_nudge'
    })
    if (result.status === 'queued') {
      bubble.show('正在想跟你说什么…', 'normal', 3600)
    } else {
      bubble.show('刚刚聊过啦，稍后再戳我一下吧～', 'normal', 2800)
    }
  } catch (error) {
    bubble.show(getErrorMessage(error, '暂时没能回应，稍后再试试～'), 'error', 3600)
  } finally {
    manualProactiveBusy = false
  }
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

  if (command.type === 'set-gravity-enabled') {
    gravityEnabled.value = command.enabled
    return
  }

  if (command.type === 'system-power-state') {
    proactiveScheduler.setSystemPowerPaused(command.paused)
    return
  }

  if (command.type === 'trigger-manual-proactive') {
    void triggerManualProactive()
    return
  }

  if (command.type === 'toggle-quick-reply') {
    toggleQuickReply()
    return
  }

  if (command.type === 'physics-event') {
    characterComponentRef.value?.handleInteraction({
      type: 'physics-event',
      phase: command.phase,
      impactSpeed: command.impactSpeed,
      vx: command.vx,
      vy: command.vy
    })
    return
  }

  if (command.type === 'character-deleted') {
    const result = dispatchLive2DPetEvent(command)
    if (result === 'applied') {
      hydrationVersion += 1
      clearPendingQuickReply()
      closeQuickReply()
      bubble.reset()
    }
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

  if (
    event.event === 'reply_done' &&
    event.data.display_target !== 'live2d' &&
    pendingQuickReplyCharacterId !== null &&
    event.data.character_id === pendingQuickReplyCharacterId
  ) {
    clearPendingQuickReply()
    const replyText = event.data.assistant_messages
      .map((item) => item.content.trim())
      .filter((text) => text.length > 0)
      .join('\n')
    if (replyText) {
      bubble.show(replyText, 'normal')
    }
  }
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
    const [context, preferences, settings, paused] = await Promise.all([
      window.api.live2dPet.getContext(),
      window.api.live2dPet.getRendererPreferences(),
      window.api.live2dPet.getSettings(),
      window.api.screenObservation.getPaused().catch(() => false)
    ])
    if (!mounted) return
    scaleMultiplier.value = settings.scaleMultiplier
    gravityEnabled.value = settings.gravityEnabled
    screenObservationPaused.value = paused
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
      if (mounted) {
        scaleMultiplier.value = settings.scaleMultiplier
        gravityEnabled.value = settings.gravityEnabled
      }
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
  removeStateSyncListener = window.api.live2dPet.onStateSync((snapshot) => {
    scaleMultiplier.value = snapshot.scaleMultiplier
    gravityEnabled.value = snapshot.gravityEnabled
    screenObservationPaused.value = snapshot.screenObservationPaused
  })
  unsubscribeChatStream = window.api.chatStream.onEvent((event, rawData) => {
    handleStreamEvent(parseChatStreamEvent(event, rawData))
  })
  void initializePetRuntime()
})

onBeforeUnmount(() => {
  mounted = false
  clearPendingQuickReply()
  closeQuickReply()
  window.removeEventListener('resize', handleWindowResize)
  hydrationVersion += 1
  removeCommandListener?.()
  removeCommandListener = null
  removeStateSyncListener?.()
  removeStateSyncListener = null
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

.pet-privacy-pill {
  position: absolute;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  z-index: 25;
  height: 22px;
  padding: 0 9px;
  border: 1px solid rgba(82, 119, 255, 0.34);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #264170;
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 4px 12px rgba(24, 34, 62, 0.14);
}

.pet-privacy-pill.is-paused {
  border-color: rgba(217, 130, 43, 0.45);
  background: rgba(255, 248, 236, 0.92);
  color: #8f4f0e;
}

.privacy-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #2f9e44;
  flex: 0 0 6px;
}

.pet-privacy-pill.is-paused .privacy-dot {
  background: #d9822b;
}
</style>
