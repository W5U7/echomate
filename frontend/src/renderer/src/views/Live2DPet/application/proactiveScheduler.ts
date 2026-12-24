import { getCharacterDetail } from '@renderer/services/characterService'
import { reportLive2DProactiveSignalByCharacter } from '@renderer/services/live2dProactiveService'
import { ApiAuthenticationExpiredError, ApiServerError } from '@renderer/types/common'
import type { Live2DProactiveAttemptResult } from '@renderer/types/live2dProactiveContract'
import type {
  CharacterItem,
  Live2DProactiveFrequencyConfig,
  Live2DProactiveScreenObservationConfig
} from '@renderer/types/characterServiceType'

import {
  createScreenObservationWorkflow,
  Live2DProactiveWorkflowCancelledError,
  type ScreenObservationWorkflowRequest
} from './screenObservationWorkflow'

const PET_PERIODIC_RECHECK_MS = 60_000
const HANDLED_SCREEN_SKIP_REASONS = new Set(['screen_unchanged', 'screen_change_not_actionable'])

function resolvePetProactiveIntervalMs(config: Live2DProactiveFrequencyConfig): number | null {
  if (config.mode === 'silent' || config.probability <= 0) return null
  return Math.max(1, config.interval_minutes) * 60 * 1000
}

function shouldWaitFullProactiveInterval(result: Live2DProactiveAttemptResult): boolean {
  if (result.status === 'queued') return true
  if (result.status !== 'skipped') return false
  return (
    result.skip_reason === 'probability_missed' ||
    HANDLED_SCREEN_SKIP_REASONS.has(result.skip_reason ?? '')
  )
}

function resolveNextPetProactiveDelayMs(
  result: Live2DProactiveAttemptResult,
  shouldRecordAttempt: boolean,
  intervalMs: number
): number | undefined {
  const nextCheckMs = secondsToDelayMs(result.next_check_after_seconds)
  if (nextCheckMs !== undefined) return nextCheckMs

  const retryMs = secondsToDelayMs(result.retry_after_seconds)
  if (retryMs !== undefined) return retryMs

  if (shouldRecordAttempt) return intervalMs
  if (result.status === 'skipped') return PET_PERIODIC_RECHECK_MS
  return undefined
}

function secondsToDelayMs(seconds?: number | null): number | undefined {
  if (seconds === null || seconds === undefined) return undefined
  return Math.max(1, Math.ceil(seconds)) * 1000
}

export interface ProactiveSchedulerDependencies {
  getCharacterDetail: typeof getCharacterDetail
  getPetSettings: () => Promise<{ visible: boolean }>
  isStreamReady: () => Promise<boolean>
  reportSignal: typeof reportLive2DProactiveSignalByCharacter
  reportWithScreenObservation: (
    request: ScreenObservationWorkflowRequest
  ) => Promise<Live2DProactiveAttemptResult>
  resolveFrequencyConfig: (character: CharacterItem) => Live2DProactiveFrequencyConfig
  resolveScreenObservationConfig: (
    character: CharacterItem
  ) => Live2DProactiveScreenObservationConfig
  createCandidateId: () => string
}

export interface Live2DProactiveScheduler {
  start: () => void
  stop: () => void
  setCharacter: (characterId: number | null) => Promise<void>
  handleCharacterConfigChanged: (characterId: number) => void
  setSystemPowerPaused: (paused: boolean) => void
  observeNow?: (characterId: number, candidateId?: string) => Promise<Live2DProactiveAttemptResult>
}

function resolveCharacterLive2DProactiveFrequencyConfig(
  character?: CharacterItem | null
): Live2DProactiveFrequencyConfig {
  if (!character?.profile) {
    throw new Error('CHARACTER_PROFILE_REQUIRED')
  }
  return character.profile.reply_strategy.live2d.proactive_frequency
}

function resolveCharacterLive2DProactiveScreenObservationConfig(
  character?: CharacterItem | null
): Live2DProactiveScreenObservationConfig {
  if (!character?.profile) {
    throw new Error('CHARACTER_PROFILE_REQUIRED')
  }
  return character.profile.reply_strategy.live2d.proactive_screen_observation
}

function isTerminalSchedulerError(error: unknown): boolean {
  if (error instanceof ApiAuthenticationExpiredError) return true
  if (error instanceof ApiServerError && error.status === 404) return true
  return false
}

export function createLive2DProactiveScheduler(
  dependencyOverrides: Partial<ProactiveSchedulerDependencies> = {}
): Live2DProactiveScheduler {
  const screenWorkflow = createScreenObservationWorkflow()
  const dependencies: ProactiveSchedulerDependencies = {
    getCharacterDetail,
    getPetSettings: () => window.api.live2dPet.getSyncSnapshot(),
    isStreamReady: async () => (await window.api.chatStream.getStatus()) === 'open',
    reportSignal: reportLive2DProactiveSignalByCharacter,
    reportWithScreenObservation: screenWorkflow.observeAndTrigger,
    resolveFrequencyConfig: resolveCharacterLive2DProactiveFrequencyConfig,
    resolveScreenObservationConfig: resolveCharacterLive2DProactiveScreenObservationConfig,
    createCandidateId: () => crypto.randomUUID(),
    ...dependencyOverrides
  }
  let disposed = true
  let systemPowerPaused = false
  let terminalErrorStopped = false
  let generation = 0
  let currentCharacterId: number | null = null
  let activeCharacter: CharacterItem | null = null
  let activeCharacterFetchedAtMs = 0
  let proactiveTimer: ReturnType<typeof setTimeout> | null = null
  let inFlightGeneration: number | null = null

  function start(): void {
    disposed = false
    terminalErrorStopped = false
  }

  function stop(): void {
    disposed = true
    terminalErrorStopped = false
    generation += 1
    inFlightGeneration = null
    clearProactiveTimer()
  }

  function setSystemPowerPaused(paused: boolean): void {
    if (systemPowerPaused === paused) return
    systemPowerPaused = paused
    if (paused) {
      clearProactiveTimer()
      return
    }
    if (!disposed && !terminalErrorStopped) {
      if (activeCharacter) {
        scheduleProactiveAttempt(PET_PERIODIC_RECHECK_MS)
      } else if (currentCharacterId !== null) {
        scheduleConfigRecheck(PET_PERIODIC_RECHECK_MS)
      }
    }
  }

  async function setCharacter(characterId: number | null): Promise<void> {
    generation += 1
    const loadGeneration = generation
    currentCharacterId = characterId
    activeCharacter = null
    terminalErrorStopped = false
    clearProactiveTimer()

    if (disposed || !characterId) return

    try {
      const detail = await dependencies.getCharacterDetail(characterId)
      if (!isCurrent(loadGeneration, characterId)) return

      activeCharacter = detail
      activeCharacterFetchedAtMs = Date.now()
      scheduleProactiveAttempt()
    } catch (error) {
      if (isTerminalSchedulerError(error)) {
        if (isCurrent(loadGeneration, characterId)) {
          activeCharacter = null
          terminalErrorStopped = true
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
    if (disposed || systemPowerPaused || terminalErrorStopped) return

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
      if (
        systemPowerPaused ||
        terminalErrorStopped ||
        !isCurrent(scheduledGeneration, character.id)
      ) {
        return
      }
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
    if (disposed || systemPowerPaused || terminalErrorStopped || !characterId) return
    scheduleCharacterRefresh(characterId, delayMs, generation)
  }

  function scheduleCharacterRefresh(
    characterId: number,
    delayMs: number,
    scheduledGeneration: number
  ): void {
    clearProactiveTimer()
    if (disposed || systemPowerPaused || terminalErrorStopped) return
    proactiveTimer = setTimeout(() => {
      proactiveTimer = null
      if (
        systemPowerPaused ||
        terminalErrorStopped ||
        !isCurrent(scheduledGeneration, characterId)
      ) {
        return
      }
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

      // 仅复用主窗口共享 SSE，未就绪时延迟复检，不建立冗余 EventSource 也不浪费远程推理
      const streamReady = await dependencies.isStreamReady()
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
        terminalErrorStopped = true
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
    const nowMs = Date.now()
    let latestCharacter = activeCharacter ?? character
    if (nowMs - activeCharacterFetchedAtMs >= 180_000) {
      latestCharacter = await dependencies.getCharacterDetail(character.id)
      assertCurrent(signalGeneration, character.id)
      activeCharacter = latestCharacter
      activeCharacterFetchedAtMs = Date.now()
    }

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

  async function observeNow(
    characterId: number,
    candidateId = dependencies.createCandidateId()
  ): Promise<Live2DProactiveAttemptResult> {
    const requestGeneration = generation
    return dependencies.reportWithScreenObservation({
      characterId,
      candidateId,
      isCurrent: () => isCurrent(requestGeneration, characterId)
    })
  }

  return {
    start,
    stop,
    setCharacter,
    handleCharacterConfigChanged,
    setSystemPowerPaused,
    observeNow
  }
}
