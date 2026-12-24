<template>
  <main class="live2d-pet-page" :class="{ dragging: isDragging }">
    <PixelPetStage
      ref="characterComponentRef"
      class="pet-stage"
      variant="pet"
      :activity="petState.phase"
      :character-key="characterKey"
      :emotion="petState.emotion"
      :emotion-sync-sequence="petState.emotionSyncSequence"
      :micro-action="petState.microAction"
      :model-id="petState.modelId"
      :power-paused="systemPowerPaused"
      :reaction-sequence="petState.reactionSequence"
      :renderer-preferences="petState.rendererPreferences"
      :talking-sequence="petState.talkingSequence"
      @bubble-anchor-change="handleBubbleAnchorChange"
    />

    <Live2DPetBubble
      ref="bubbleComponentRef"
      :compact-text="bubbleCompactText"
      :interactive="isBubbleInteractive"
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

    <Live2DPetQuickReply
      ref="quickReplyComponentRef"
      :visible="quickReplyVisible"
      :sending="quickReplySending"
      :scale-multiplier="scaleMultiplier"
      @submit="handleQuickReplySubmit"
      @close="closeQuickReply"
      @open-chat="handleQuickReplyOpenChat"
    />

    <div
      class="pet-hit-layer"
      @contextmenu.prevent.stop="openContextMenu($event)"
      @pointerdown="handlePointerDown"
    ></div>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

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
import {
  DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER,
  isLive2DEmotion,
  type Live2DPetScaleMultiplier
} from '@shared/live2dModelContract'
import { resolvePetRenderTarget, type PixelPetStyle } from '@shared/petRendererContract'

import PixelPetStage, {
  type PixelPetStageExposed
} from '@renderer/components/pet/PixelPetStage.vue'
import { getSpeciesGestureProfile } from '@renderer/pet/pixel/speciesGestureProfile'
import type {
  PetBubbleAnchor,
  PetInteractionEvent,
  PetInteractionOutcome
} from '@renderer/pet/rendererContract'
import { createLive2DProactiveScheduler } from './application/proactiveScheduler'
import Live2DPetBubble from './components/Live2DPetBubble.vue'
import Live2DPetQuickReply from './components/Live2DPetQuickReply.vue'
import {
  BUBBLE_AUTO_HIDE_MS,
  useLive2DPetBubble,
  type Live2DPetBubbleMetadata
} from './composables/useLive2DPetBubble'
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
const characterComponentRef = ref<PixelPetStageExposed | null>(null)
const bubbleComponentRef = ref<Live2DPetBubbleExposed | null>(null)
const quickReplyComponentRef = ref<Live2DPetQuickReplyExposed | null>(null)
const gravityEnabled = ref(false)
const scaleMultiplier = ref<Live2DPetScaleMultiplier>(DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER)
const systemPowerPaused = ref(false)
const bubbleMaxBottomPx = ref<number | null>(null)
const quickReplyVisible = ref(false)
const quickReplySending = ref(false)
const characterKey = computed(() =>
  petState.characterId === null ? 'default' : String(petState.characterId)
)
let manualProactiveBusy = false
let manualProactiveGeneration = 0
let runtimeInitialized = false
let pendingQuickReplyToggleOnInit = false
let pendingQuickReplyCharacterId: number | null = null
let pendingQuickReplyRequestId: string | null = null
let pendingQuickReplyTimer: ReturnType<typeof setTimeout> | null = null
let quickReplySubmitGeneration = 0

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
const isBubbleInteractive = computed(
  () => bubbleVisible.value && bubbleTone.value === 'normal' && bubbleText.value !== '...'
)
const proactiveScheduler = createLive2DProactiveScheduler()
const effectivePixelStyle = computed<PixelPetStyle>(
  () =>
    resolvePetRenderTarget(petState.modelId, {
      preferences: petState.rendererPreferences
    }).pixelStyle
)
const pointer = useLive2DPetPointer({
  getBubbleElement: () => bubbleComponentRef.value?.getElement() ?? null,
  getExtraInteractiveElements: () => [quickReplyComponentRef.value?.getElement() ?? null],
  hitTestPet: (clientX, clientY) => characterComponentRef.value?.hitTest(clientX, clientY) ?? false,
  resolveHitZone: (clientX, clientY) =>
    characterComponentRef.value?.resolveHitZone?.(clientX, clientY) ?? null,
  getInteractiveBounds: () => characterComponentRef.value?.getInteractiveBounds() ?? null,
  getPixelStyle: () => effectivePixelStyle.value,
  isGravityEnabled: () => gravityEnabled.value,
  onInteraction: (event) => handlePetInteraction(event),
  onBubbleClick: () => handleBubbleActivate()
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

function inferFallbackInteractionOutcome(
  event: PetInteractionEvent,
  style: PixelPetStyle
): PetInteractionOutcome {
  if (event.type === 'headpat') {
    return { handled: true, style, resultingState: 'headpat', sentiment: 'positive' }
  }
  if (event.type === 'poke') {
    const angryThreshold = getSpeciesGestureProfile(style).pokeAngryComboThreshold
    if (event.comboCount >= angryThreshold) {
      return {
        handled: true,
        style,
        resultingState:
          style === 'dog' ? 'poke_flustered' : style === 'cat' ? 'poke_hiss' : 'poke_pancake_burst',
        sentiment: style === 'slime' ? 'neutral' : 'negative'
      }
    }
    if (style === 'dog') {
      return { handled: true, style, resultingState: 'poke_play_bow', sentiment: 'positive' }
    }
    if (style === 'cat') {
      return { handled: true, style, resultingState: 'poke_annoyed', sentiment: 'negative' }
    }
    return { handled: true, style, resultingState: 'poke_jelly_wobble', sentiment: 'neutral' }
  }
  return { handled: true, style, resultingState: 'idle', sentiment: 'neutral' }
}

function handlePetInteraction(event: PetInteractionEvent): void {
  const stageOutcome = characterComponentRef.value?.handleInteraction(event)
  const outcome = stageOutcome ?? inferFallbackInteractionOutcome(event, effectivePixelStyle.value)

  if (!isBubbleInteractive.value || !outcome.handled) return
  const meta = bubbleMetadata.value
  if (!meta?.interactionId) return

  if (outcome.sentiment === 'positive') {
    const newlyAcknowledged = bubble.acknowledgePositiveFeedback(BUBBLE_AUTO_HIDE_MS)
    if (newlyAcknowledged) {
      void reportLive2DProactiveFeedbackByCharacter(meta.characterId, {
        interaction_id: meta.interactionId,
        observation_id: meta.observationId,
        signal_type: 'bubble_positive',
        topic_tag: meta.topicTag,
        app_category: meta.appCategory
      }).catch(() => undefined)
    }
    return
  }

  if (event.type === 'poke' && outcome.style === 'dog' && outcome.sentiment === 'negative') {
    handleBubbleDismiss()
  }
}

function handleQuickReplyOpenChat(): void {
  closeQuickReply()
  window.api.live2dPet.openChat()
}

function handleBubbleHandoff(): void {
  if (!isBubbleInteractive.value) return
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
  if (!isBubbleInteractive.value) return
  if (bubbleMetadata.value) {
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

function clearPendingQuickReply(): void {
  pendingQuickReplyCharacterId = null
  pendingQuickReplyRequestId = null
  if (pendingQuickReplyTimer !== null) {
    clearTimeout(pendingQuickReplyTimer)
    pendingQuickReplyTimer = null
  }
}

function matchesPendingQuickReplyRequest(payload: {
  request_id?: string | null
  request_ids?: readonly string[]
}): boolean {
  if (!pendingQuickReplyRequestId) return true
  const hasPayloadRequestIds =
    (typeof payload.request_id === 'string' && payload.request_id.length > 0) ||
    (Array.isArray(payload.request_ids) && payload.request_ids.length > 0)
  if (!hasPayloadRequestIds) return true
  if (payload.request_id === pendingQuickReplyRequestId) return true
  return (
    Array.isArray(payload.request_ids) && payload.request_ids.includes(pendingQuickReplyRequestId)
  )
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

  const submitGeneration = ++quickReplySubmitGeneration
  quickReplySending.value = true
  try {
    const queued = await sendConversationMessageByCharacter(characterId, { message })
    if (
      !mounted ||
      submitGeneration !== quickReplySubmitGeneration ||
      petState.characterId !== characterId
    ) {
      return
    }
    quickReplyComponentRef.value?.clear()
    closeQuickReply()
    clearPendingQuickReply()
    pendingQuickReplyCharacterId = characterId
    pendingQuickReplyRequestId =
      typeof queued?.request_id === 'string' && queued.request_id.trim()
        ? queued.request_id.trim()
        : null
    pendingQuickReplyTimer = setTimeout(() => {
      pendingQuickReplyCharacterId = null
      pendingQuickReplyRequestId = null
      pendingQuickReplyTimer = null
    }, 60_000)
    bubble.show('已发送，正在等待回复…', 'normal', 4000)
  } catch (error) {
    if (
      !mounted ||
      submitGeneration !== quickReplySubmitGeneration ||
      petState.characterId !== characterId
    ) {
      return
    }
    bubble.show(getErrorMessage(error, '快捷发送失败，请稍后重试'), 'error', 3600)
  } finally {
    if (submitGeneration === quickReplySubmitGeneration) {
      quickReplySending.value = false
    }
  }
}

async function triggerManualProactive(): Promise<void> {
  const characterId = petState.characterId
  if (characterId === null) {
    bubble.show('请先在主窗口选择一位伙伴～', 'normal', 2800)
    return
  }
  if (manualProactiveBusy) return

  const requestGeneration = ++manualProactiveGeneration
  manualProactiveBusy = true
  try {
    const result = await triggerLive2DProactiveMessageByCharacter(characterId, {
      trigger_type: 'manual',
      source: 'system_nudge'
    })
    if (
      !mounted ||
      requestGeneration !== manualProactiveGeneration ||
      petState.characterId !== characterId
    ) {
      return
    }
    if (result.status === 'queued') {
      if (!bubble.hasReplyText() && petState.phase !== 'talking') {
        bubble.show('正在想跟你说什么…', 'normal', 3600)
      }
    } else {
      bubble.show('刚刚聊过啦，稍后再戳我一下吧～', 'normal', 2800)
    }
  } catch (error) {
    if (
      !mounted ||
      requestGeneration !== manualProactiveGeneration ||
      petState.characterId !== characterId
    ) {
      return
    }
    bubble.show(getErrorMessage(error, '暂时没能回应，稍后再试试～'), 'error', 3600)
  } finally {
    if (requestGeneration === manualProactiveGeneration) {
      manualProactiveBusy = false
    }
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
    systemPowerPaused.value = command.paused
    proactiveScheduler.setSystemPowerPaused(command.paused)
    return
  }

  if (command.type === 'trigger-manual-proactive') {
    void triggerManualProactive()
    return
  }

  if (command.type === 'toggle-quick-reply') {
    if (!runtimeInitialized) {
      pendingQuickReplyToggleOnInit = !pendingQuickReplyToggleOnInit
      return
    }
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
      manualProactiveGeneration += 1
      manualProactiveBusy = false
      quickReplySubmitGeneration += 1
      quickReplySending.value = false
      clearPendingQuickReply()
      closeQuickReply()
      quickReplyComponentRef.value?.clear()
      streamDelivery.reset()
      bubble.reset()
      pointer.resetGestures()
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
    event.data.character_id === pendingQuickReplyCharacterId &&
    matchesPendingQuickReplyRequest(event.data)
  ) {
    clearPendingQuickReply()
    const replyText = event.data.assistant_messages
      .map((item) => item.content.trim())
      .filter((text) => text.length > 0)
      .join('\n')
    if (replyText) {
      const singleLineReply = replyText.replace(/\s+/g, ' ').trim()
      const compactReplyText =
        singleLineReply.length > 28 ? `${singleLineReply.slice(0, 27)}…` : singleLineReply
      const quickReplyMetadata: Live2DPetBubbleMetadata = {
        characterId: event.data.character_id,
        interactionId: null,
        observationId: null,
        proactiveMessageId: null,
        bubbleText: replyText,
        compactText: compactReplyText,
        topicTag: 'quick_reply',
        appCategory: null
      }
      bubble.show(replyText, 'normal', BUBBLE_AUTO_HIDE_MS, compactReplyText, quickReplyMetadata)
    }
  } else if (
    event.event === 'error' &&
    event.data.display_target !== 'live2d' &&
    pendingQuickReplyCharacterId !== null &&
    event.data.character_id === pendingQuickReplyCharacterId &&
    matchesPendingQuickReplyRequest(event.data)
  ) {
    clearPendingQuickReply()
    bubble.show(event.data.message?.trim() || '快捷回复失败，请稍后重试', 'error', 3600)
  }
}

function applySelection(context: Live2DPetCharacterContext): void {
  const previousCharacterId = petState.characterId
  dispatchLive2DPetEvent({ type: 'select-character', ...context })
  if (previousCharacterId === context.characterId) return

  hydrationVersion += 1
  manualProactiveGeneration += 1
  manualProactiveBusy = false
  quickReplySubmitGeneration += 1
  quickReplySending.value = false
  clearPendingQuickReply()
  closeQuickReply()
  quickReplyComponentRef.value?.clear()
  streamDelivery.reset()
  bubble.reset()
  pointer.resetGestures()
  if (context.characterId !== null) {
    void hydrateSelectionEmotion(context.characterId, hydrationVersion)
  }
}

async function initializePetRuntime(): Promise<void> {
  try {
    const snapshot = await window.api.live2dPet.getSyncSnapshot()
    if (!mounted) return
    gravityEnabled.value = snapshot.gravityEnabled
    scaleMultiplier.value = snapshot.scaleMultiplier
    dispatchLive2DPetEvent({
      type: 'set-renderer-preference',
      preferences: snapshot.rendererPreferences
    })
    if (!receivedSelectionCommand) applySelection(snapshot.context)
    syncBubbleAnchor()
  } catch (error) {
    console.error('failed to initialize Live2D pet character context', error)
  }

  if (!mounted) return
  runtimeInitialized = true
  if (pendingQuickReplyToggleOnInit) {
    pendingQuickReplyToggleOnInit = false
    toggleQuickReply()
  }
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

function handleBubbleAnchorChange(anchor: PetBubbleAnchor): void {
  if (bubbleMaxBottomPx.value !== anchor.maxBubbleBottomPx) {
    bubbleMaxBottomPx.value = anchor.maxBubbleBottomPx
  }
}

function syncBubbleAnchor(): void {
  void nextTick(() => {
    const anchor = characterComponentRef.value?.getBubbleAnchor()
    bubbleMaxBottomPx.value = anchor ? anchor.maxBubbleBottomPx : null
  })
}

function handleWindowResize(): void {
  syncBubbleAnchor()
}

watch(
  effectivePixelStyle,
  (nextStyle) => {
    pointer.setPixelStyle(nextStyle)
  },
  { flush: 'sync' }
)

watch(
  () => [bubbleVisible.value, quickReplyVisible.value],
  () => {
    pointer.syncInteractiveState()
  },
  { flush: 'post' }
)

watch(
  () => [
    petState.modelId,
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
    gravityEnabled.value = snapshot.gravityEnabled
    scaleMultiplier.value = snapshot.scaleMultiplier
    if (!snapshot.visible) {
      closeQuickReply()
    }
  })
  unsubscribeChatStream = window.api.chatStream.onEvent((event, rawData) => {
    try {
      handleStreamEvent(parseChatStreamEvent(event, rawData))
    } catch (error) {
      console.warn('[Live2DPet] failed to handle chat stream event', error)
    }
  })
  void initializePetRuntime()
})

onBeforeUnmount(() => {
  mounted = false
  runtimeInitialized = false
  pendingQuickReplyToggleOnInit = false
  manualProactiveGeneration += 1
  manualProactiveBusy = false
  quickReplySubmitGeneration += 1
  quickReplySending.value = false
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

.pet-stage {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  min-height: 0;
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
