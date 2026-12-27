<template>
  <main class="live2d-pet-page" :class="{ dragging: isDragging }">
    <PixelPetStage
      ref="characterComponentRef"
      class="pet-stage"
      variant="pet"
      :activity="petState.phase"
      :character-key="characterKey"
      :desktop-perch-surface="desktopPerchSurface"
      :desktop-work-rhythm="desktopWorkRhythm"
      :emotion="petState.emotion"
      :emotion-sync-sequence="petState.emotionSyncSequence"
      :micro-action="petState.microAction"
      :model-id="petState.modelId"
      :power-paused="systemPowerPaused"
      :preserve-cat-sulking="preserveCatSulking"
      :reaction-sequence="petState.reactionSequence"
      :renderer-preferences="petState.rendererPreferences"
      :talking-sequence="petState.talkingSequence"
      @bubble-anchor-change="handleBubbleAnchorChange"
      @companion-signal="handleCompanionSignal"
    />

    <Live2DPetBubble
      ref="bubbleComponentRef"
      :compact-text="bubbleCompactText"
      :interactive="isBubbleInteractive"
      :max-bottom-px="bubbleMaxBottomPx"
      :pixel-style="effectivePixelStyle"
      :text="bubbleText"
      :tone="bubbleTone"
      :viewport-insets="viewportInsets"
      :visible="bubbleVisible"
      @dismiss="handleBubbleDismiss"
      @handoff="handleBubbleHandoff"
      @hover-change="handleBubbleHoverChange"
      @bubble-pointer-down="handlePointerDown"
      @bubble-context-menu="openContextMenu"
    />

    <div
      v-if="reactionBadge && !bubbleVisible && !quickReplyVisible && !preserveCatSulking"
      class="pet-reaction-badge"
      :class="[`style-${effectivePixelStyle}`, { 'is-compact': isCompactScale }]"
      :style="reactionBadgeStyle"
      :data-reaction-kind="reactionBadge.kind"
      :aria-label="reactionBadge.label"
      :title="reactionBadge.label"
      role="status"
      aria-live="polite"
    >
      <span class="pet-reaction-badge-icon" aria-hidden="true">{{ reactionBadge.icon }}</span>
    </div>

    <div
      v-if="isTryOnOverrideActive && !quickReplyVisible"
      ref="tryOnPillRef"
      class="pet-tryon-pill"
      :class="[`style-${effectivePixelStyle}`, { 'is-compact': isCompactScale }]"
      :style="tryOnPillStyle"
      role="status"
      aria-label="当前处于桌宠外观临时试穿模式"
      title="临时试穿中：点击应用保存为伙伴形态，或点击还原退出试穿"
      @pointerdown.stop
      @contextmenu.prevent.stop="openContextMenu($event)"
    >
      <span v-if="!isCompactScale" class="pet-tryon-label">试穿中</span>
      <button
        type="button"
        class="pet-tryon-btn primary"
        :disabled="applyingTryOnStyle"
        @click.stop="handleApplyTryOnStyle"
      >
        {{ applyingTryOnStyle ? '...' : '应用' }}
      </button>
      <button
        type="button"
        class="pet-tryon-btn"
        :disabled="applyingTryOnStyle"
        @click.stop="handleRevertTryOnStyle"
      >
        还原
      </button>
    </div>

    <Live2DPetQuickReply
      ref="quickReplyComponentRef"
      :visible="quickReplyVisible"
      :sending="quickReplySending"
      :pixel-style="effectivePixelStyle"
      :scale-multiplier="scaleMultiplier"
      :viewport-insets="viewportInsets"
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue'

import { getCharacterDetail, updateCharacter } from '@renderer/services/characterService'
import { parseChatStreamEvent } from '@renderer/services/chatStreamManager'
import {
  getLive2DCompanionBondByCharacter,
  syncLive2DCompanionBondByCharacter
} from '@renderer/services/companionBondService'
import { sendConversationMessageByCharacter } from '@renderer/services/conversationService'
import { triggerLive2DProactiveMessageByCharacter } from '@renderer/services/live2dProactiveService'
import { reportLive2DProactiveFeedbackByCharacter } from '@renderer/services/screenObservationService'
import type { ChatStreamEvent } from '@renderer/types/chatStreamContract'
import { getErrorMessage } from '@renderer/utils'
import type {
  DesktopPerchSurfaceKind,
  Live2DPetCharacterContext,
  Live2DPetCommand,
  Live2DPetViewportInsets,
  ProactiveContextAnchor
} from '@shared/electronIpcContract'
import {
  DEFAULT_LIVE2D_MODEL_ID,
  DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER,
  isLive2DEmotion,
  type Live2DModelId,
  type Live2DPetScaleMultiplier
} from '@shared/live2dModelContract'
import {
  pixelStyleToModelId,
  resolvePetRenderTarget,
  type PixelPetStyle
} from '@shared/petRendererContract'

import PixelPetStage, {
  type PixelPetStageExposed
} from '@renderer/components/pet/PixelPetStage.vue'
import { getSpeciesGestureProfile } from '@renderer/pet/pixel/speciesGestureProfile'
import type {
  CompanionBehaviorSignal,
  DesktopWorkRhythmPayload,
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

const BOND_SYNC_THROTTLE_MS = 10_000
const SLIME_STRESS_PROACTIVE_COOLDOWN_MS = 5 * 60_000
const DOG_ATTENTION_WELCOME_COOLDOWN_MS = 30_000
const RECENT_BUBBLE_HIDE_WINDOW_MS = 60_000
const SEDENTARY_REMINDER_BUBBLE_COOLDOWN_MS = 55 * 60_000

const SEDENTARY_REMINDER_COPY_BY_STYLE: Readonly<Record<PixelPetStyle, string>> = {
  cat: '……盯屏幕快一小时了，本喵都看累了，快起来喝口水吧。',
  dog: '汪！已经连续专注满 1 小时啦，起来伸个懒腰喝口水吧～',
  slime: '啵唧～核心温度有点高啦，活动一下肩膀放松下吧！'
}

interface ReactionBadgePresentation {
  icon: string
  label: string
  kind: string
}

const REACTION_BADGE_META: Readonly<Record<string, { icon: string; label: string }>> = {
  peek: { icon: '👀', label: '静默陪看' },
  nod: { icon: '✨', label: '轻轻点头' },
  cheer: { icon: '🎉', label: '悄悄加油' },
  sigh: { icon: '💭', label: '轻轻叹气' }
}
const MANUAL_OBSERVE_SKIP_MESSAGES: Readonly<Record<string, string>> = {
  observation_paused: '屏幕观察已暂停，请先恢复后再试～',
  screen_observation_disabled: '请先在伙伴配置中开启屏幕观察～',
  proactive_silent: '当前伙伴处于静默模式，请先调整主动频率～',
  frequency_cooldown: '刚刚才看过屏幕，稍等一会儿再看吧～',
  quiet_hours: '当前处于免打扰安静时段，稍后再帮你看屏幕～',
  chat_active_suppressed: '刚在主窗口聊过天，稍后再帮你看屏幕～',
  unchanged_frame: '当前画面和刚才差不多，切换内容后再试试吧～',
  short_dwell: '窗口刚切换过来，停留几秒后再让我看看吧～',
  self_window_active: '先切到你想让我看的应用窗口再试试吧～',
  not_in_allowlist: '当前窗口不在屏幕观察白名单中哦～'
}

const petState = live2DPetState
const characterComponentRef = ref<PixelPetStageExposed | null>(null)
const bubbleComponentRef = ref<Live2DPetBubbleExposed | null>(null)
const quickReplyComponentRef = ref<Live2DPetQuickReplyExposed | null>(null)
const tryOnPillRef = ref<HTMLElement | null>(null)
const gravityEnabled = ref(false)
const scaleMultiplier = ref<Live2DPetScaleMultiplier>(DEFAULT_LIVE2D_PET_SCALE_MULTIPLIER)
const systemPowerPaused = ref(false)
const desktopWorkRhythm = ref<DesktopWorkRhythmPayload | null>(null)
const desktopPerchSurface = ref<DesktopPerchSurfaceKind>('none')
const viewportInsets = ref<Live2DPetViewportInsets>({ left: 0, right: 0, top: 0, bottom: 0 })
const viewportHeight = ref<number>(typeof window !== 'undefined' ? window.innerHeight : 520)
const bubbleMaxBottomPx = ref<number | null>(null)
const quickReplyVisible = ref(false)
const quickReplySending = ref(false)
const applyingTryOnStyle = ref(false)
const catSulkingActive = ref(false)
const characterKey = computed(() =>
  petState.characterId === null ? 'default' : String(petState.characterId)
)
let manualProactiveBusy = false
let manualProactiveGeneration = 0
let manualObserveBusy = false
let runtimeInitialized = false
let pendingQuickReplyToggleOnInit = false
const pendingQuickReplyCharacterId = ref<number | null>(null)
let pendingQuickReplyRequestId: string | null = null
let pendingQuickReplyTimer: ReturnType<typeof setTimeout> | null = null
let quickReplySubmitGeneration = 0
let lastScreenObservationPaused = false
let lastPetWindowVisible = true
let lastShownBubbleForHideFeedback: {
  meta: Live2DPetBubbleMetadata
  shownAtMs: number
} | null = null
let pendingBondSyncTimer: ReturnType<typeof setTimeout> | null = null
let pendingBondPlayDelta = 0
let pendingBondInteractionKind: string | null = null
let lastSlimeStressProactiveAtMs = -Infinity
let lastDogAttentionWelcomeAtMs = -Infinity
let lastSedentaryBubbleAtMs = -Infinity
let catSulkingResetTimer: ReturnType<typeof setTimeout> | null = null

const bubble = useLive2DPetBubble({
  onAutoHide: (meta) => {
    lastShownBubbleForHideFeedback = null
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
const isTryOnOverrideActive = computed(() => {
  const overrideStyle = petState.rendererPreferences.pixelStyleOverride
  if (petState.characterId === null || petState.modelId === DEFAULT_LIVE2D_MODEL_ID) return false
  if (!overrideStyle) return false
  return pixelStyleToModelId(overrideStyle) !== petState.modelId
})
const preserveCatSulking = computed(
  () =>
    effectivePixelStyle.value === 'cat' &&
    catSulkingActive.value &&
    pendingQuickReplyCharacterId.value === null
)
const isCompactScale = computed(() => scaleMultiplier.value <= 0.5)
const reactionBadge = computed<ReactionBadgePresentation | null>(() => {
  const badge = petState.reactionBadge
  if (!badge) return null
  if (effectivePixelStyle.value === 'slime' && badge.microAction === 'nod') {
    return {
      icon: '🫧',
      label: '咕噜冒泡',
      kind: 'bubble'
    }
  }
  const meta = REACTION_BADGE_META[badge.microAction]
  if (meta) {
    return {
      icon: meta.icon,
      label: meta.label,
      kind: badge.microAction
    }
  }
  return {
    icon: '✨',
    label: '静默陪伴',
    kind: badge.microAction || 'companion'
  }
})
function normalizeViewportInsets(
  insets: Live2DPetViewportInsets | undefined
): Live2DPetViewportInsets {
  return {
    left: Math.max(0, Math.round(insets?.left ?? 0)),
    right: Math.max(0, Math.round(insets?.right ?? 0)),
    top: Math.max(0, Math.round(insets?.top ?? 0)),
    bottom: Math.max(0, Math.round(insets?.bottom ?? 0))
  }
}

function buildClampedHorizontalCenterStyle(
  insets: Live2DPetViewportInsets,
  baseEdgePx: number
): Pick<CSSProperties, 'left' | 'maxWidth'> {
  const leftPad = insets.left > 0 ? Math.max(baseEdgePx, insets.left + 8) : baseEdgePx
  const rightPad = insets.right > 0 ? Math.max(baseEdgePx, insets.right + 8) : baseEdgePx
  const offsetPx = (leftPad - rightPad) / 2
  const left =
    offsetPx === 0
      ? '50%'
      : offsetPx > 0
        ? `calc(50% + ${offsetPx}px)`
        : `calc(50% - ${Math.abs(offsetPx)}px)`
  return {
    left,
    maxWidth: `calc(100% - ${leftPad + rightPad}px)`
  }
}

const reactionBadgeStyle = computed<CSSProperties>(() => {
  const insets = viewportInsets.value
  const topFloor = insets.top > 0 ? Math.max(8, insets.top + 8) : 8
  const rawTop =
    bubbleMaxBottomPx.value === null
      ? Math.max(14, topFloor)
      : Math.max(topFloor, Math.round(bubbleMaxBottomPx.value - 26))
  const bottomLimit =
    insets.bottom > 0 && viewportHeight.value > 0
      ? Math.max(topFloor, viewportHeight.value - insets.bottom - 8 - 24)
      : rawTop
  const top = Math.min(rawTop, bottomLimit)
  return {
    top: `${top}px`,
    ...buildClampedHorizontalCenterStyle(insets, 4)
  }
})

const tryOnPillStyle = computed<CSSProperties>(() => {
  const insets = viewportInsets.value
  const baseBottom = isCompactScale.value ? 4 : 6
  const rawBottom = insets.bottom > 0 ? Math.max(baseBottom, insets.bottom + 8) : baseBottom
  const topFloor = insets.top > 0 ? Math.max(8, insets.top + 8) : 8
  const maxBottom =
    viewportHeight.value > 0
      ? Math.max(baseBottom, viewportHeight.value - topFloor - 26)
      : rawBottom
  const bottom = Math.min(rawBottom, maxBottom)
  return {
    bottom: `${bottom}px`,
    ...buildClampedHorizontalCenterStyle(insets, 3)
  }
})

const pointer = useLive2DPetPointer({
  getBubbleElement: () => bubbleComponentRef.value?.getElement() ?? null,
  getExtraInteractiveElements: () => [
    quickReplyComponentRef.value?.getElement() ?? null,
    tryOnPillRef.value
  ],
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

function clearPendingBondSync(): void {
  if (pendingBondSyncTimer !== null) {
    clearTimeout(pendingBondSyncTimer)
    pendingBondSyncTimer = null
  }
  pendingBondPlayDelta = 0
  pendingBondInteractionKind = null
}

function scheduleCompanionBondSync(interactionKind: string, playDelta = 0): void {
  const characterId = petState.characterId
  if (characterId === null) return
  pendingBondPlayDelta += playDelta
  pendingBondInteractionKind = interactionKind
  if (pendingBondSyncTimer !== null) return
  pendingBondSyncTimer = setTimeout(() => {
    pendingBondSyncTimer = null
    const targetCharacterId = petState.characterId
    const delta = pendingBondPlayDelta
    const kind = pendingBondInteractionKind
    pendingBondPlayDelta = 0
    pendingBondInteractionKind = null
    if (targetCharacterId === null) return
    const affinity = characterComponentRef.value?.getAffinitySnapshot?.()?.affinity
    void syncLive2DCompanionBondByCharacter(targetCharacterId, {
      ...(affinity !== undefined ? { pet_affinity: Number(affinity.toFixed(3)) } : {}),
      ...(delta > 0 ? { play_delta: Math.min(50, delta) } : {}),
      ...(kind ? { interaction_kind: kind } : {})
    }).catch(() => undefined)
  }, BOND_SYNC_THROTTLE_MS)
}

function setCatSulkingWindow(durationMs: number): void {
  if (catSulkingResetTimer !== null) {
    clearTimeout(catSulkingResetTimer)
    catSulkingResetTimer = null
  }
  if (durationMs <= 0) {
    catSulkingActive.value = false
    return
  }
  catSulkingActive.value = true
  catSulkingResetTimer = setTimeout(() => {
    catSulkingResetTimer = null
    catSulkingActive.value = false
  }, durationMs)
}

function handleCompanionSignal(signal: CompanionBehaviorSignal): void {
  const characterId = petState.characterId
  if (signal.kind === 'cat_sulking_entered') {
    setCatSulkingWindow(20_000)
    if (characterId !== null) {
      const affinity = characterComponentRef.value?.getAffinitySnapshot?.()?.affinity
      void syncLive2DCompanionBondByCharacter(characterId, {
        ...(affinity !== undefined ? { pet_affinity: Number(affinity.toFixed(3)) } : {}),
        mood_stance: 'sulking',
        cool_down_seconds: 30,
        interaction_kind: 'cat_sulking_entered'
      }).catch(() => undefined)
    }
    return
  }

  if (signal.kind === 'cat_sulking_thawed') {
    setCatSulkingWindow(0)
    if (characterId !== null) {
      const affinity = characterComponentRef.value?.getAffinitySnapshot?.()?.affinity
      void syncLive2DCompanionBondByCharacter(characterId, {
        ...(affinity !== undefined ? { pet_affinity: Number(affinity.toFixed(3)) } : {}),
        mood_stance: 'soothed',
        clear_cooldown: true,
        interaction_kind: 'cat_sulking_thawed'
      }).catch(() => undefined)
      const meta = bubbleMetadata.value
      if (isBubbleInteractive.value && meta?.interactionId) {
        if (bubble.acknowledgePositiveFeedback(BUBBLE_AUTO_HIDE_MS)) {
          lastShownBubbleForHideFeedback = null
          void reportLive2DProactiveFeedbackByCharacter(meta.characterId, {
            interaction_id: meta.interactionId,
            observation_id: meta.observationId,
            signal_type: 'bubble_positive',
            topic_tag: meta.topicTag,
            app_category: meta.appCategory
          }).catch(() => undefined)
        }
      } else {
        void reportLive2DProactiveFeedbackByCharacter(characterId, {
          interaction_id: `thaw_${Date.now()}`,
          observation_id: null,
          signal_type: 'bubble_positive',
          topic_tag: 'cat_sulking_thawed',
          app_category: null
        }).catch(() => undefined)
      }
    }
    return
  }

  if (signal.kind === 'cat_sustained_headpat') {
    const meta = bubbleMetadata.value
    if (isBubbleInteractive.value && meta?.interactionId) {
      const newlyAcknowledged = bubble.acknowledgePositiveFeedback(BUBBLE_AUTO_HIDE_MS)
      if (newlyAcknowledged) {
        lastShownBubbleForHideFeedback = null
        void reportLive2DProactiveFeedbackByCharacter(meta.characterId, {
          interaction_id: meta.interactionId,
          observation_id: meta.observationId,
          signal_type: 'bubble_positive',
          topic_tag: meta.topicTag,
          app_category: meta.appCategory
        }).catch(() => undefined)
      }
    }
    scheduleCompanionBondSync('cat_sustained_headpat', 1)
    return
  }

  if (signal.kind === 'slime_stress_bounce' && characterId !== null) {
    const nowMs = Date.now()
    const canTriggerStressProactive =
      nowMs - lastSlimeStressProactiveAtMs >= SLIME_STRESS_PROACTIVE_COOLDOWN_MS
    const affinity = characterComponentRef.value?.getAffinitySnapshot?.()?.affinity
    void syncLive2DCompanionBondByCharacter(characterId, {
      ...(affinity !== undefined ? { pet_affinity: Number(affinity.toFixed(3)) } : {}),
      bounce_delta: 1,
      mood_stance: 'playful',
      interaction_kind: 'slime_stress_bounce',
      record_stress_relief_memory: canTriggerStressProactive
    }).catch(() => undefined)

    if (canTriggerStressProactive) {
      lastSlimeStressProactiveAtMs = nowMs
      void triggerSlimeStressBounceProactive(characterId)
    }
  }
}

async function triggerSlimeStressBounceProactive(characterId: number): Promise<void> {
  try {
    const result = await triggerLive2DProactiveMessageByCharacter(characterId, {
      trigger_type: 'manual',
      source: 'system_nudge',
      topic: 'slime_stress_bounce'
    })
    if (!mounted || petState.characterId !== characterId) return
    if (result.status !== 'queued' && !bubbleVisible.value) {
      bubble.show('啵唧！弹得晕乎乎吐星星啦，压力消掉一点没～', 'normal', BUBBLE_AUTO_HIDE_MS)
    }
  } catch {
    if (mounted && petState.characterId === characterId && !bubbleVisible.value) {
      bubble.show('啵唧！弹得晕乎乎吐星星啦，压力消掉一点没～', 'normal', BUBBLE_AUTO_HIDE_MS)
    }
  }
}

async function triggerDogAttentionWelcome(characterId: number): Promise<void> {
  try {
    const result = await triggerLive2DProactiveMessageByCharacter(characterId, {
      trigger_type: 'manual',
      source: 'system_nudge',
      topic: 'dog_attention_beg'
    })
    if (!mounted || petState.characterId !== characterId) return
    if (result.status !== 'queued' && !bubbleVisible.value) {
      bubble.show('汪！终于注意到我啦，今天也要一起加油哦～', 'normal', BUBBLE_AUTO_HIDE_MS)
    }
  } catch {
    if (mounted && petState.characterId === characterId && !bubbleVisible.value) {
      bubble.show('汪！终于注意到我啦，今天也要一起加油哦～', 'normal', BUBBLE_AUTO_HIDE_MS)
    }
  }
}

function handlePetInteraction(event: PetInteractionEvent): void {
  // OPT-DOG-E1: single-tapping a dog actively performing 45s dog_attention_beg triggers welcome greeting
  const currentIdleBeforeEvent = characterComponentRef.value?.getCurrentIdleState?.() ?? null
  const shouldTriggerDogWelcome =
    event.type === 'poke' &&
    event.comboCount === 1 &&
    effectivePixelStyle.value === 'dog' &&
    currentIdleBeforeEvent === 'dog_attention_beg' &&
    !bubbleVisible.value &&
    petState.characterId !== null &&
    Date.now() - lastDogAttentionWelcomeAtMs >= DOG_ATTENTION_WELCOME_COOLDOWN_MS

  const stageOutcome = characterComponentRef.value?.handleInteraction(event)
  const outcome = stageOutcome ?? inferFallbackInteractionOutcome(event, effectivePixelStyle.value)

  if (outcome.handled && outcome.style === 'cat' && outcome.resultingState === 'poke_hiss') {
    // Protect the 1.4s poke_hiss -> cat_ignore_turnaway transition from background proactive speech
    setCatSulkingWindow(21_400)
  }

  if (outcome.handled && (event.type === 'headpat' || event.type === 'poke')) {
    scheduleCompanionBondSync(outcome.resultingState, outcome.sentiment === 'positive' ? 1 : 0)
  }

  if (shouldTriggerDogWelcome && petState.characterId !== null) {
    lastDogAttentionWelcomeAtMs = Date.now()
    void triggerDogAttentionWelcome(petState.characterId)
  }

  if (!isBubbleInteractive.value || !outcome.handled) return
  const meta = bubbleMetadata.value
  if (!meta?.interactionId) return

  if (outcome.sentiment === 'positive') {
    const newlyAcknowledged = bubble.acknowledgePositiveFeedback(BUBBLE_AUTO_HIDE_MS)
    if (newlyAcknowledged) {
      lastShownBubbleForHideFeedback = null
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

async function handleApplyTryOnStyle(): Promise<void> {
  const overrideStyle = petState.rendererPreferences.pixelStyleOverride
  const characterId = petState.characterId
  if (!overrideStyle || characterId === null) return
  await applyStyleToCharacterProfile(characterId, pixelStyleToModelId(overrideStyle))
}

function handleRevertTryOnStyle(): void {
  void window.api?.live2dPet
    ?.setRendererPreferences?.({ pixelStyleOverride: null })
    .catch(() => undefined)
}

async function applyStyleToCharacterProfile(
  characterId: number,
  modelId: Live2DModelId
): Promise<void> {
  if (applyingTryOnStyle.value) return
  applyingTryOnStyle.value = true
  try {
    const detail = await getCharacterDetail(characterId)
    if (!mounted || petState.characterId !== characterId || !detail.profile) return
    const currentStrategy = detail.profile.reply_strategy
    await updateCharacter(characterId, {
      profile: {
        reply_strategy: {
          ...currentStrategy,
          live2d: {
            ...currentStrategy.live2d,
            model_id: modelId
          }
        }
      }
    })
    if (!mounted || petState.characterId !== characterId) return
    window.api?.live2dPet?.sendCommand?.({
      type: 'character-config-changed',
      characterId,
      modelId
    })
    void window.api?.live2dPet
      ?.setRendererPreferences?.({ pixelStyleOverride: null })
      .catch(() => undefined)
    bubble.show('已将当前试穿形态保存为伙伴默认外观～', 'normal', 2600)
  } catch (error) {
    if (mounted && petState.characterId === characterId) {
      bubble.show(getErrorMessage(error, '保存伙伴形态失败，请稍后重试'), 'error', 3200)
    }
  } finally {
    applyingTryOnStyle.value = false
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
  lastShownBubbleForHideFeedback = null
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
  lastShownBubbleForHideFeedback = null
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
  pendingQuickReplyCharacterId.value = null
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
    pendingQuickReplyCharacterId.value = characterId
    pendingQuickReplyRequestId =
      typeof queued?.request_id === 'string' && queued.request_id.trim()
        ? queued.request_id.trim()
        : null
    pendingQuickReplyTimer = setTimeout(() => {
      pendingQuickReplyCharacterId.value = null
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

async function triggerManualObserve(): Promise<void> {
  const characterId = petState.characterId
  if (characterId === null) {
    bubble.show('请先在主窗口选择一位伙伴～', 'normal', 2800)
    return
  }
  if (manualObserveBusy) return

  manualObserveBusy = true
  const candidateId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `manual_obs_${Date.now()}`
  try {
    // Report positive manual_observe feedback first so backend AIMD resets before observeNow checks cooldown
    await reportLive2DProactiveFeedbackByCharacter(characterId, {
      interaction_id: `manual_obs_${candidateId.slice(0, 16)}`,
      signal_type: 'manual_observe',
      topic_tag: 'manual_observe'
    }).catch(() => undefined)
    if (!mounted || petState.characterId !== characterId) return

    if (
      typeof window.api?.screenObservation?.captureAndDiff === 'function' &&
      typeof proactiveScheduler.observeNow === 'function'
    ) {
      const result = await proactiveScheduler.observeNow(characterId, candidateId)
      if (!mounted || petState.characterId !== characterId) return
      if (result.status === 'queued') {
        bubble.show('正在看你的屏幕…', 'normal', 3200)
      } else {
        const skipCopy =
          (result.skip_reason && MANUAL_OBSERVE_SKIP_MESSAGES[result.skip_reason]) ||
          '暂时无法捕获当前屏幕，请确认已开启屏幕观察～'
        bubble.show(skipCopy, 'normal', 2800)
      }
    } else {
      await triggerManualProactive()
    }
  } catch (error) {
    if (mounted && petState.characterId === characterId) {
      bubble.show(getErrorMessage(error, '屏幕观察失败，请稍后重试'), 'error', 3400)
    }
  } finally {
    manualObserveBusy = false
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

  if (command.type === 'trigger-manual-observe') {
    void triggerManualObserve()
    return
  }

  if (command.type === 'apply-style-to-profile') {
    void applyStyleToCharacterProfile(command.characterId, command.modelId)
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

  if (command.type === 'desktop-perch-state') {
    desktopPerchSurface.value = command.perched ? command.surface : 'none'
    return
  }

  if (command.type === 'viewport-insets-update') {
    viewportInsets.value = normalizeViewportInsets(command.insets)
    return
  }

  if (command.type === 'desktop-rhythm-update') {
    desktopWorkRhythm.value = command.enabled
      ? {
          enabled: true,
          state: command.state,
          idleSeconds: command.idleSeconds,
          continuousActiveMinutes: command.continuousActiveMinutes,
          windowSwitchesPerMin: command.windowSwitchesPerMin,
          sedentaryReminderDue: command.sedentaryReminderDue
        }
      : null
    if (
      command.enabled &&
      command.sedentaryReminderDue &&
      !bubbleVisible.value &&
      !quickReplyVisible.value &&
      !isDragging.value &&
      !systemPowerPaused.value &&
      !preserveCatSulking.value &&
      Date.now() - lastSedentaryBubbleAtMs >= SEDENTARY_REMINDER_BUBBLE_COOLDOWN_MS
    ) {
      lastSedentaryBubbleAtMs = Date.now()
      bubble.show(
        SEDENTARY_REMINDER_COPY_BY_STYLE[effectivePixelStyle.value],
        'normal',
        BUBBLE_AUTO_HIDE_MS
      )
    }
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
      clearPendingBondSync()
      setCatSulkingWindow(0)
      lastShownBubbleForHideFeedback = null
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
  if (
    (event.event === 'reply_done' || event.event === 'reply_chunk') &&
    event.data.display_target === 'live2d' &&
    event.data.character_id === petState.characterId &&
    event.data.mood_stance === 'sulking' &&
    effectivePixelStyle.value === 'cat'
  ) {
    setCatSulkingWindow(20_000)
    characterComponentRef.value?.hydrateCompanionBond?.({
      moodStance: 'sulking',
      coolDownRemainingMs: 20_000
    })
  }

  const result = streamDelivery.handleEvent(event)
  if (result === 'applied' && streamCarriesEmotion(event)) hydrationVersion += 1

  if (
    event.event === 'reply_done' &&
    event.data.display_target !== 'live2d' &&
    pendingQuickReplyCharacterId.value !== null &&
    event.data.character_id === pendingQuickReplyCharacterId.value &&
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
    pendingQuickReplyCharacterId.value !== null &&
    event.data.character_id === pendingQuickReplyCharacterId.value &&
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
  clearPendingBondSync()
  setCatSulkingWindow(0)
  lastShownBubbleForHideFeedback = null
  clearPendingQuickReply()
  closeQuickReply()
  quickReplyComponentRef.value?.clear()
  streamDelivery.reset()
  bubble.reset()
  pointer.resetGestures()
  if (context.characterId !== null) {
    void hydrateSelectionEmotion(context.characterId, hydrationVersion)
    void hydrateCompanionBondFromBackend(context.characterId, hydrationVersion)
  }
}

async function initializePetRuntime(): Promise<void> {
  try {
    const snapshot = await window.api.live2dPet.getSyncSnapshot()
    if (!mounted) return
    gravityEnabled.value = snapshot.gravityEnabled
    scaleMultiplier.value = snapshot.scaleMultiplier
    if (snapshot.viewportInsets) {
      viewportInsets.value = normalizeViewportInsets(snapshot.viewportInsets)
    }
    lastScreenObservationPaused = Boolean(snapshot.screenObservationPaused)
    lastPetWindowVisible = Boolean(snapshot.visible)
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

async function hydrateCompanionBondFromBackend(
  characterId: number,
  version: number
): Promise<void> {
  try {
    const bond = await getLive2DCompanionBondByCharacter(characterId)
    if (!mounted || hydrationVersion !== version || petState.characterId !== characterId || !bond) {
      return
    }
    let coolDownRemainingMs = 0
    if (bond.mood_stance === 'sulking' && bond.cool_down_until) {
      const parsed = Date.parse(bond.cool_down_until)
      if (Number.isFinite(parsed) && parsed > Date.now()) {
        coolDownRemainingMs = parsed - Date.now()
      }
    }
    if (coolDownRemainingMs > 0) {
      setCatSulkingWindow(coolDownRemainingMs)
    }
    characterComponentRef.value?.hydrateCompanionBond?.({
      petAffinity: bond.pet_affinity,
      moodStance: bond.mood_stance,
      coolDownRemainingMs
    })
  } catch {
    // Offline or mocked environment: keep local default affinity without interrupting startup
  }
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
  if (typeof window !== 'undefined') {
    viewportHeight.value = window.innerHeight
  }
  syncBubbleAnchor()
}

watch(
  () => [bubbleVisible.value, bubbleMetadata.value] as const,
  ([visible, meta]) => {
    if (visible && meta?.interactionId) {
      lastShownBubbleForHideFeedback = { meta, shownAtMs: Date.now() }
    }
  },
  { flush: 'sync' }
)

watch(
  effectivePixelStyle,
  (nextStyle) => {
    pointer.setPixelStyle(nextStyle)
    if (nextStyle !== 'cat') {
      setCatSulkingWindow(0)
    }
  },
  { flush: 'sync' }
)

watch(
  () => [bubbleVisible.value, quickReplyVisible.value, isTryOnOverrideActive.value],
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
  if (typeof window !== 'undefined') {
    viewportHeight.value = window.innerHeight
  }
  pointer.start()
  window.addEventListener('resize', handleWindowResize)
  removeCommandListener = window.api.live2dPet.onCommand(handleCommand)
  removeStateSyncListener = window.api.live2dPet.onStateSync((snapshot) => {
    gravityEnabled.value = snapshot.gravityEnabled
    scaleMultiplier.value = snapshot.scaleMultiplier
    if (snapshot.viewportInsets) {
      viewportInsets.value = normalizeViewportInsets(snapshot.viewportInsets)
    }
    if (snapshot.windowPerchEnabled === false) {
      desktopPerchSurface.value = 'none'
    }
    if (snapshot.workRhythmEnabled === false) {
      desktopWorkRhythm.value = null
    }

    const nextVisible = Boolean(snapshot.visible)
    const nextPaused = Boolean(snapshot.screenObservationPaused)
    // Deduplicate with DesktopSettingsPanel: pet window owns observation_paused only while visible (or transitioning out of visible)
    if (
      nextPaused &&
      !lastScreenObservationPaused &&
      (lastPetWindowVisible || nextVisible) &&
      petState.characterId !== null
    ) {
      void reportLive2DProactiveFeedbackByCharacter(petState.characterId, {
        interaction_id: `obs_paused_${Date.now()}`,
        signal_type: 'observation_paused',
        topic_tag: 'screen_observation'
      }).catch(() => undefined)
    }
    lastScreenObservationPaused = nextPaused

    if (!nextVisible && lastPetWindowVisible) {
      closeQuickReply()
      const recentBubble = lastShownBubbleForHideFeedback
      const wasBubbleVisible = bubbleVisible.value
      const wasPositivelyAcknowledged = bubble.hasPositiveFeedback()
      bubble.reset()
      if (
        recentBubble &&
        recentBubble.meta.interactionId &&
        !wasPositivelyAcknowledged &&
        (wasBubbleVisible || Date.now() - recentBubble.shownAtMs <= RECENT_BUBBLE_HIDE_WINDOW_MS)
      ) {
        lastShownBubbleForHideFeedback = null
        void reportLive2DProactiveFeedbackByCharacter(recentBubble.meta.characterId, {
          interaction_id: recentBubble.meta.interactionId,
          observation_id: recentBubble.meta.observationId,
          signal_type: 'pet_hidden_after_bubble',
          topic_tag: recentBubble.meta.topicTag,
          app_category: recentBubble.meta.appCategory
        }).catch(() => undefined)
      }
    }
    lastPetWindowVisible = nextVisible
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
  manualObserveBusy = false
  quickReplySubmitGeneration += 1
  quickReplySending.value = false
  clearPendingBondSync()
  setCatSulkingWindow(0)
  desktopWorkRhythm.value = null
  desktopPerchSurface.value = 'none'
  viewportInsets.value = { left: 0, right: 0, top: 0, bottom: 0 }
  lastShownBubbleForHideFeedback = null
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

.pet-reaction-badge {
  --badge-bg: #fffdf8;
  --badge-border: #3d4d6b;
  --badge-shadow: rgba(45, 62, 92, 0.18);
  --badge-color: #23344d;

  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  z-index: 25;
  box-sizing: border-box;
  max-width: calc(100% - 8px);
  min-width: 24px;
  height: 22px;
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  border: 2px solid var(--badge-border);
  background: var(--badge-bg);
  background-clip: padding-box;
  color: var(--badge-color);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  box-shadow: 0 2px 0 var(--badge-shadow);
  pointer-events: none;
}

.pet-reaction-badge-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.pet-reaction-badge.is-compact {
  min-width: 20px;
  height: 18px;
  padding: 0 4px;
  border-radius: 7px;
  font-size: 10px;
}

.pet-reaction-badge.style-cat {
  --badge-bg: #fff9f0;
  --badge-border: #3b2830;
  --badge-shadow: rgba(59, 40, 48, 0.18);
  --badge-color: #3b2830;
}

.pet-reaction-badge.style-dog {
  --badge-bg: #fffbf2;
  --badge-border: #6e4328;
  --badge-shadow: rgba(201, 126, 54, 0.24);
  --badge-color: #3d261c;
}

.pet-reaction-badge.style-slime {
  --badge-bg: rgba(236, 250, 255, 0.94);
  --badge-border: #163973;
  --badge-shadow: rgba(59, 184, 242, 0.26);
  --badge-color: #163973;
}

.pet-tryon-pill {
  --tryon-bg: rgba(255, 253, 248, 0.94);
  --tryon-border: #4e6080;
  --tryon-shadow: rgba(45, 62, 92, 0.16);
  --tryon-text: #344a6e;
  --tryon-btn-bg: rgba(61, 77, 107, 0.08);
  --tryon-btn-bg-hover: rgba(61, 77, 107, 0.15);
  --tryon-btn-border: rgba(61, 77, 107, 0.24);
  --tryon-btn-text: #344a6e;
  --tryon-primary-bg: #3b6ea8;
  --tryon-primary-bg-hover: #2f5c8f;
  --tryon-primary-text: #ffffff;

  position: absolute;
  bottom: 6px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 32;
  box-sizing: border-box;
  max-width: calc(100% - 6px);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  overflow: hidden;
  border-radius: 9px;
  border: 2px solid var(--tryon-border);
  background: var(--tryon-bg);
  background-clip: padding-box;
  box-shadow: 0 2px 0 var(--tryon-shadow);
  color: var(--tryon-text);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  pointer-events: auto;
}

.pet-tryon-pill.style-cat {
  --tryon-bg: rgba(255, 249, 240, 0.94);
  --tryon-border: #5b414c;
  --tryon-shadow: rgba(59, 40, 48, 0.18);
  --tryon-text: #563a45;
  --tryon-btn-bg: rgba(59, 40, 48, 0.07);
  --tryon-btn-bg-hover: rgba(59, 40, 48, 0.14);
  --tryon-btn-border: rgba(59, 40, 48, 0.22);
  --tryon-btn-text: #563a45;
  --tryon-primary-bg: #d95f76;
  --tryon-primary-bg-hover: #c44a62;
  --tryon-primary-text: #ffffff;
}

.pet-tryon-pill.style-dog {
  --tryon-bg: rgba(255, 251, 242, 0.94);
  --tryon-border: #8a5432;
  --tryon-shadow: rgba(201, 126, 54, 0.22);
  --tryon-text: #5e3b25;
  --tryon-btn-bg: rgba(138, 84, 50, 0.08);
  --tryon-btn-bg-hover: rgba(138, 84, 50, 0.15);
  --tryon-btn-border: rgba(138, 84, 50, 0.24);
  --tryon-btn-text: #5e3b25;
  --tryon-primary-bg: #df8334;
  --tryon-primary-bg-hover: #c96f22;
  --tryon-primary-text: #ffffff;
}

.pet-tryon-pill.style-slime {
  --tryon-bg: rgba(236, 250, 255, 0.94);
  --tryon-border: #235c9c;
  --tryon-shadow: rgba(47, 163, 247, 0.24);
  --tryon-text: #1b4a85;
  --tryon-btn-bg: rgba(47, 163, 247, 0.1);
  --tryon-btn-bg-hover: rgba(47, 163, 247, 0.18);
  --tryon-btn-border: rgba(30, 91, 158, 0.24);
  --tryon-btn-text: #1b4a85;
  --tryon-primary-bg: #2fa3f7;
  --tryon-primary-bg-hover: #1c8ee0;
  --tryon-primary-text: #ffffff;
}

.pet-tryon-pill.is-compact {
  bottom: 4px;
  gap: 2px;
  padding: 1px 4px;
  border-radius: 7px;
  font-size: 9px;
}

.pet-tryon-pill.is-compact .pet-tryon-btn {
  padding: 1px 4px;
  border-radius: 5px;
  font-size: 9px;
}

.pet-tryon-label {
  min-width: 0;
  padding-left: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pet-tryon-btn {
  flex-shrink: 0;
  border: 1px solid var(--tryon-btn-border);
  border-radius: 6px;
  background: var(--tryon-btn-bg);
  color: var(--tryon-btn-text);
  padding: 1px 6px;
  font: inherit;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.25;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.pet-tryon-btn:not(:disabled):hover {
  background: var(--tryon-btn-bg-hover);
}

.pet-tryon-btn.primary {
  border-color: transparent;
  background: var(--tryon-primary-bg);
  color: var(--tryon-primary-text);
}

.pet-tryon-btn.primary:not(:disabled):hover {
  background: var(--tryon-primary-bg-hover);
}

.pet-tryon-btn:disabled {
  opacity: 0.56;
  cursor: not-allowed;
}

@media (prefers-reduced-motion: reduce) {
  .pet-tryon-btn {
    transition: none;
  }
}
</style>
