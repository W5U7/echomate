import { getCharacterDetail } from '@renderer/services/characterService'
import { resolveCharacterLive2DProactiveFrequencyConfig } from '@renderer/services/live2dProactiveFrequency'
import { resolveCharacterLive2DProactiveScreenObservationConfig } from '@renderer/services/live2dProactiveScreenObservation'
import { reportLive2DProactiveSignalByCharacter } from '@renderer/services/live2dProactiveService'
import type { Live2DProactiveAttemptResult } from '@renderer/types/live2dProactiveContract'
import type {
  CharacterItem,
  Live2DProactiveFrequencyConfig,
  Live2DProactiveScreenObservationConfig
} from '@renderer/types/characterServiceType'

import {
  PET_PERIODIC_RECHECK_MS,
  resolveNextPetProactiveDelayMs,
  resolvePetProactiveIntervalMs,
  shouldWaitFullProactiveInterval
} from '../domain/proactiveSchedulePolicy'
import {
  createScreenObservationWorkflow,
  Live2DProactiveWorkflowCancelledError,
  type ScreenObservationWorkflowRequest
} from './screenObservationWorkflow'

const CHAT_ACTIVE_SUPPRESS_DELAY_MS = 180_000

export interface ProactiveSchedulerDependencies {
  getCharacterDetail: typeof getCharacterDetail
  getPetSettings: () => Promise<{ visible: boolean }>
  getMainStreamReady: () => Promise<{ ready: boolean }>
  isChatRecentlyActive?: () => boolean
  reportSignal: typeof reportLive2DProactiveSignalByCharacter
  reportWithScreenObservation: (
    request: ScreenObservationWorkflowRequest
  ) => Promise<Live2DProactiveAttemptResult>
  resolveFrequencyConfig: (character: CharacterItem) => Live2DProactiveFrequencyConfig
  resolveScreenObservationConfig: (
    character: CharacterItem
  ) => Live2DProactiveScreenObservationConfig
  notifyScreenObservation?: () => void
  createCandidateId: () => string
}

export interface Live2DProactiveScheduler {
  start: () => void
  stop: () => void
  setCharacter: (characterId: number | null) => Promise<void>
  handleCharacterConfigChanged: (characterId: number) => void
}

export function createLive2DProactiveScheduler(
  dependencyOverrides: Partial<ProactiveSchedulerDependencies> = {}
): Live2DProactiveScheduler {
  const screenWorkflow = createScreenObservationWorkflow({
    ...(dependencyOverrides.notifyScreenObservation
      ? { notifyCapture: dependencyOverrides.notifyScreenObservation }
      : {})
  })
  const dependencies: ProactiveSchedulerDependencies = {
    getCharacterDetail,
    getPetSettings: () => window.api.live2dPet.getSettings(),
    getMainStreamReady: () => window.api.chatStream.getReadyState(),
    reportSignal: reportLive2DProactiveSignalByCharacter,
    reportWithScreenObservation: screenWorkflow.observeAndTrigger,
    resolveFrequencyConfig: resolveCharacterLive2DProactiveFrequencyConfig,
    resolveScreenObservationConfig: resolveCharacterLive2DProactiveScreenObservationConfig,
    createCandidateId: () => crypto.randomUUID(),
    ...dependencyOverrides
  }
  let disposed = true
  let generation = 0
  let currentCharacterId: number | null = null
  let activeCharacter: CharacterItem | null = null
  let proactiveTimer: ReturnType<typeof setTimeout> | null = null
  let sendingProactiveAttempt = false

  function start(): void {
    disposed = false
  }

  function stop(): void {
    disposed = true
    generation += 1
    clearProactiveTimer()
  }

  async function setCharacter(characterId: number | null): Promise<void> {
    generation += 1
    const loadGeneration = generation
    currentCharacterId = characterId
    activeCharacter = null
    clearProactiveTimer()

    if (disposed || !characterId) return

    try {
      const detail = await dependencies.getCharacterDetail(characterId)
      if (!isCurrent(loadGeneration, characterId)) return

      activeCharacter = detail
      scheduleProactiveAttempt()
    } catch (error) {
      console.error('failed to refresh active Live2D pet character', error)
      if (isCurrent(loadGeneration, characterId)) {
        scheduleCharacterRefresh(characterId, PET_PERIODIC_RECHECK_MS, loadGeneration)
      }
    }
  }

  function handleCharacterConfigChanged(characterId: number): void {
    if (currentCharacterId !== characterId) return
    void setCharacter(characterId)
  }

  function scheduleProactiveAttempt(delayMs?: number): void {
    clearProactiveTimer()
    if (disposed) return

    const character = activeCharacter
    if (!character) {
      scheduleConfigRecheck()
      return
    }

    const intervalMs = resolveInterval(character)
    if (intervalMs === null) {
      scheduleConfigRecheck()
      return
    }

    const nextDelayMs = delayMs ?? intervalMs
    const scheduledGeneration = generation
    proactiveTimer = setTimeout(() => {
      if (!isCurrent(scheduledGeneration, character.id)) return
      void reportProactiveAttempt(scheduledGeneration)
    }, nextDelayMs)
  }

  function clearProactiveTimer(): void {
    if (!proactiveTimer) return
    clearTimeout(proactiveTimer)
    proactiveTimer = null
  }

  function scheduleConfigRecheck(delayMs = PET_PERIODIC_RECHECK_MS): void {
    const characterId = currentCharacterId
    if (disposed || !characterId) return

    const scheduledGeneration = generation
    proactiveTimer = setTimeout(() => {
      proactiveTimer = null
      if (!isCurrent(scheduledGeneration, characterId)) return
      void setCharacter(characterId)
    }, delayMs)
  }

  function scheduleCharacterRefresh(
    characterId: number,
    delayMs: number,
    scheduledGeneration: number
  ): void {
    proactiveTimer = setTimeout(() => {
      proactiveTimer = null
      if (!isCurrent(scheduledGeneration, characterId)) return
      void setCharacter(characterId)
    }, delayMs)
  }

  async function reportProactiveAttempt(signalGeneration: number): Promise<void> {
    proactiveTimer = null
    const character = activeCharacter
    if (!character || !isCurrent(signalGeneration, character.id)) {
      scheduleConfigRecheck()
      return
    }

    const intervalMs = resolveInterval(character)
    if (intervalMs === null) {
      scheduleConfigRecheck()
      return
    }

    if (sendingProactiveAttempt) {
      scheduleProactiveAttempt(PET_PERIODIC_RECHECK_MS)
      return
    }

    sendingProactiveAttempt = true
    let nextDelayMs: number | undefined
    try {
      const petSettings = await dependencies.getPetSettings()
      if (!isCurrent(signalGeneration, character.id)) return
      if (!petSettings.visible) {
        nextDelayMs = PET_PERIODIC_RECHECK_MS
        return
      }

      if (dependencies.isChatRecentlyActive?.()) {
        nextDelayMs = CHAT_ACTIVE_SUPPRESS_DELAY_MS
        return
      }

      // 仅复用主窗口共享 SSE，未就绪时延迟复检，不建立冗余 EventSource 也不浪费远程推理
      const streamState = await dependencies.getMainStreamReady()
      if (!isCurrent(signalGeneration, character.id)) return
      if (!streamState.ready) {
        nextDelayMs = PET_PERIODIC_RECHECK_MS
        return
      }

      const result = await sendProactiveAttempt(character, signalGeneration)
      if (!isCurrent(signalGeneration, character.id)) return

      nextDelayMs = resolveNextPetProactiveDelayMs(
        result,
        shouldWaitFullProactiveInterval(result),
        intervalMs
      )
    } catch (error) {
      if (
        error instanceof Live2DProactiveWorkflowCancelledError ||
        !isCurrent(signalGeneration, character.id)
      ) {
        return
      }
      console.error('failed to report periodic Live2D proactive attempt', error)
      nextDelayMs = PET_PERIODIC_RECHECK_MS
    } finally {
      sendingProactiveAttempt = false
      if (isCurrent(signalGeneration, character.id)) {
        scheduleProactiveAttempt(nextDelayMs)
      }
    }
  }

  async function sendProactiveAttempt(
    character: CharacterItem,
    signalGeneration: number
  ): Promise<Live2DProactiveAttemptResult> {
    const candidateId = dependencies.createCandidateId()
    const latestCharacter = await dependencies.getCharacterDetail(character.id)
    assertCurrent(signalGeneration, character.id)
    activeCharacter = latestCharacter

    const screenConfig = dependencies.resolveScreenObservationConfig(latestCharacter)
    if (screenConfig.enabled) {
      return dependencies.reportWithScreenObservation({
        characterId: latestCharacter.id,
        candidateId,
        isCurrent: () => isCurrent(signalGeneration, character.id)
      })
    }

    return dependencies.reportSignal(latestCharacter.id, {
      candidate_id: candidateId
    })
  }

  function resolveInterval(character: CharacterItem): number | null {
    return resolvePetProactiveIntervalMs(dependencies.resolveFrequencyConfig(character))
  }

  function assertCurrent(expectedGeneration: number, characterId: number): void {
    if (!isCurrent(expectedGeneration, characterId)) {
      throw new Live2DProactiveWorkflowCancelledError()
    }
  }

  function isCurrent(expectedGeneration: number, characterId: number): boolean {
    return !disposed && generation === expectedGeneration && currentCharacterId === characterId
  }

  return {
    start,
    stop,
    setCharacter,
    handleCharacterConfigChanged
  }
}
