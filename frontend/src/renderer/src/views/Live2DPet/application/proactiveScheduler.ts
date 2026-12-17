import { getCharacterDetail } from '@renderer/services/characterService'
import { resolveCharacterLive2DProactiveFrequencyConfig } from '@renderer/services/live2dProactiveFrequency'
import { resolveCharacterLive2DProactiveScreenObservationConfig } from '@renderer/services/live2dProactiveScreenObservation'
import { reportLive2DProactiveSignalByCharacter } from '@renderer/services/live2dProactiveService'
import { ApiAuthenticationExpiredError, ApiServerError } from '@renderer/types/common'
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
  getMainStreamReady?: () => Promise<{ ready: boolean }>
  isStreamReady: () => Promise<boolean>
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
  onScreenObservationConfigChange?: (enabled: boolean) => void
  createCandidateId: () => string
}

export interface Live2DProactiveScheduler {
  start: () => void
  stop: () => void
  setCharacter: (characterId: number | null) => Promise<void>
  handleCharacterConfigChanged: (characterId: number) => void
  setSystemPowerPaused: (paused: boolean) => void
}

function isTerminalSchedulerError(error: unknown): boolean {
  if (error instanceof ApiAuthenticationExpiredError) return true
  if (error instanceof ApiServerError && error.status === 404) return true
  return false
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
    isStreamReady: async () => {
      if (typeof window.api.chatStream.getStatus === 'function') {
        return (await window.api.chatStream.getStatus()) === 'open'
      }
      return (await window.api.chatStream.getReadyState()).ready
    },
    reportSignal: reportLive2DProactiveSignalByCharacter,
    reportWithScreenObservation: screenWorkflow.observeAndTrigger,
    resolveFrequencyConfig: resolveCharacterLive2DProactiveFrequencyConfig,
    resolveScreenObservationConfig: resolveCharacterLive2DProactiveScreenObservationConfig,
    createCandidateId: () => crypto.randomUUID(),
    ...dependencyOverrides
  }
  let disposed = true
  let systemPowerPaused = false
  let generation = 0
  let currentCharacterId: number | null = null
  let activeCharacter: CharacterItem | null = null
  let proactiveTimer: ReturnType<typeof setTimeout> | null = null
  let inFlightGeneration: number | null = null

  function emitScreenObservationArmed(character: CharacterItem | null): void {
    const armed = Boolean(
      character &&
      resolveInterval(character) !== null &&
      dependencies.resolveScreenObservationConfig(character).enabled
    )
    dependencies.onScreenObservationConfigChange?.(armed)
  }

  function start(): void {
    disposed = false
  }

  function stop(): void {
    disposed = true
    generation += 1
    inFlightGeneration = null
    clearProactiveTimer()
    dependencies.onScreenObservationConfigChange?.(false)
  }

  function setSystemPowerPaused(paused: boolean): void {
    if (systemPowerPaused === paused) return
    systemPowerPaused = paused
    if (paused) {
      clearProactiveTimer()
      return
    }
    if (!disposed && activeCharacter) {
      scheduleProactiveAttempt(PET_PERIODIC_RECHECK_MS)
    }
  }

  async function setCharacter(characterId: number | null): Promise<void> {
    generation += 1
    const loadGeneration = generation
    currentCharacterId = characterId
    activeCharacter = null
    clearProactiveTimer()
    emitScreenObservationArmed(null)

    if (disposed || !characterId) return

    try {
      const detail = await dependencies.getCharacterDetail(characterId)
      if (!isCurrent(loadGeneration, characterId)) return

      activeCharacter = detail
      emitScreenObservationArmed(detail)
      scheduleProactiveAttempt()
    } catch (error) {
      if (isTerminalSchedulerError(error)) {
        if (isCurrent(loadGeneration, characterId)) {
          activeCharacter = null
          emitScreenObservationArmed(null)
          clearProactiveTimer()
        }
        return
      }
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
    if (disposed || systemPowerPaused) return

    const character = activeCharacter
    if (!character) {
      scheduleConfigRecheck()
      return
    }

    const intervalMs = resolveInterval(character)
    if (intervalMs === null) {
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

    const initialIntervalMs = resolveInterval(character)
    if (initialIntervalMs === null) {
      return
    }

    if (inFlightGeneration === signalGeneration) {
      scheduleProactiveAttempt(PET_PERIODIC_RECHECK_MS)
      return
    }

    inFlightGeneration = signalGeneration
    let nextDelayMs: number | undefined
    let stopScheduling = false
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
      const streamReady = dependencies.getMainStreamReady
        ? (await dependencies.getMainStreamReady()).ready
        : await dependencies.isStreamReady()
      if (!isCurrent(signalGeneration, character.id)) return
      if (!streamReady) {
        nextDelayMs = PET_PERIODIC_RECHECK_MS
        return
      }

      const result = await sendProactiveAttempt(character, signalGeneration)
      if (!isCurrent(signalGeneration, character.id)) return

      const latestCharacter = activeCharacter ?? character
      const latestIntervalMs = resolveInterval(latestCharacter)
      if (latestIntervalMs === null) {
        stopScheduling = true
        return
      }

      nextDelayMs = resolveNextPetProactiveDelayMs(
        result,
        shouldWaitFullProactiveInterval(result),
        latestIntervalMs
      )
    } catch (error) {
      if (
        error instanceof Live2DProactiveWorkflowCancelledError ||
        !isCurrent(signalGeneration, character.id)
      ) {
        return
      }
      if (isTerminalSchedulerError(error)) {
        activeCharacter = null
        stopScheduling = true
        return
      }
      console.error('failed to report periodic Live2D proactive attempt', error)
      nextDelayMs = PET_PERIODIC_RECHECK_MS
    } finally {
      if (inFlightGeneration === signalGeneration) {
        inFlightGeneration = null
      }
      if (!stopScheduling && isCurrent(signalGeneration, character.id)) {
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
    emitScreenObservationArmed(latestCharacter)

    if (resolveInterval(latestCharacter) === null) {
      return {
        status: 'skipped',
        skip_reason: 'silent_mode'
      }
    }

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
    handleCharacterConfigChanged,
    setSystemPowerPaused
  }
}
