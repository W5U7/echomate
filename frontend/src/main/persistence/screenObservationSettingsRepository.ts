import { randomUUID } from 'node:crypto'

import type {
  ScreenObservationCaptureMode,
  ScreenObservationCaptureSettings,
  ScreenObservationForegroundScope
} from '../../shared/electronIpcContract'
import { isRecord } from '../../shared/guards'
import {
  DEFAULT_PRIVACY_DENYLIST_PATTERNS,
  normalizeAppKey,
  normalizeDenylistPatterns,
  type ScreenObservationCaptureRule
} from '../screen/privacyPolicy'
import { JsonFileRepository, type SyncFileSystem } from './jsonFileRepository'
import type { PersistenceWarningLogger } from './mainWindowSettingsRepository'

export type { ScreenObservationCaptureRule }

export type MainScreenObservationCaptureSettings = ScreenObservationCaptureSettings & {
  allowlistRules: ScreenObservationCaptureRule[]
  denylistPatterns: string[]
  pinnedAppHint: ScreenObservationCaptureRule | null
  idlePauseSeconds: number
  dwellThresholdMs: number
}

export type MainScreenObservationCaptureSettingsInput = ScreenObservationCaptureSettings & {
  allowlistRules?: ScreenObservationCaptureRule[]
  denylistPatterns?: string[]
  pinnedAppHint?: ScreenObservationCaptureRule | null
  idlePauseSeconds?: number
  dwellThresholdMs?: number
}

export const SCREEN_OBSERVATION_SETTINGS_FILE_NAME = 'screen-observation-settings.json'
export const SCREEN_OBSERVATION_SETTINGS_SCHEMA_VERSION = 3
export const DEFAULT_IDLE_PAUSE_SECONDS = 180
export const DEFAULT_DWELL_THRESHOLD_MS = 8_000

export const DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS: MainScreenObservationCaptureSettings = {
  mode: 'follow_foreground',
  foregroundScope: 'all',
  pinnedSourceId: null,
  allowlist: [],
  allowlistRules: [],
  denylistPatterns: [...DEFAULT_PRIVACY_DENYLIST_PATTERNS],
  pinnedAppHint: null,
  idlePauseSeconds: DEFAULT_IDLE_PAUSE_SECONDS,
  dwellThresholdMs: DEFAULT_DWELL_THRESHOLD_MS
}

type PersistedScreenObservationSettings = {
  mode: ScreenObservationCaptureMode
  foregroundScope: ScreenObservationForegroundScope
  allowlistRules: ScreenObservationCaptureRule[]
  denylistPatterns: string[]
  pinnedAppHint: ScreenObservationCaptureRule | null
  idlePauseSeconds: number
  dwellThresholdMs: number
}

export type ScreenObservationSettingsContext = {
  settings: MainScreenObservationCaptureSettings
  observationSessionId: string
}

export type ScreenObservationSettingsRepositoryOptions = {
  userDataRoot: string
  fileSystem?: SyncFileSystem
  warn?: PersistenceWarningLogger
  createObservationSessionId?: () => string
}

export class ScreenObservationSettingsRepository {
  readonly filePath: string

  private readonly repository: JsonFileRepository<PersistedScreenObservationSettings>
  private readonly warn: PersistenceWarningLogger
  private readonly createObservationSessionId: () => string
  private sessionAllowlist: string[] = []
  private sessionPinnedSourceId: string | null = null
  private observationSessionId: string
  private cachedPersisted: PersistedScreenObservationSettings | null = null

  constructor(options: ScreenObservationSettingsRepositoryOptions) {
    this.repository = new JsonFileRepository({
      userDataRoot: options.userDataRoot,
      fileName: SCREEN_OBSERVATION_SETTINGS_FILE_NAME,
      parse: (json) => decodePersistedSettings(JSON.parse(json) as unknown),
      serialize: (settings) =>
        JSON.stringify(
          { version: SCREEN_OBSERVATION_SETTINGS_SCHEMA_VERSION, ...settings },
          null,
          2
        ),
      fileSystem: options.fileSystem
    })
    this.filePath = this.repository.filePath
    this.warn = options.warn ?? ((message, error) => console.warn(message, error))
    this.createObservationSessionId = options.createObservationSessionId ?? randomUUID
    this.observationSessionId = this.createObservationSessionId()
  }

  read(): MainScreenObservationCaptureSettings {
    return this.readContext().settings
  }

  readContext(): ScreenObservationSettingsContext {
    let persisted = this.cachedPersisted
    if (persisted === null) {
      persisted = persistedDefaults()
      try {
        persisted = this.repository.read() ?? persisted
        this.cachedPersisted = {
          ...persisted,
          allowlistRules: persisted.allowlistRules.map(cloneRule),
          denylistPatterns: [...persisted.denylistPatterns],
          pinnedAppHint: persisted.pinnedAppHint ? cloneRule(persisted.pinnedAppHint) : null
        }
      } catch (error) {
        this.warn('[Screen observation settings] failed to read settings, using defaults', error)
      }
    }

    return {
      settings: {
        ...persisted,
        allowlistRules: persisted.allowlistRules.map(cloneRule),
        denylistPatterns: [...persisted.denylistPatterns],
        pinnedAppHint: persisted.pinnedAppHint ? cloneRule(persisted.pinnedAppHint) : null,
        pinnedSourceId: persisted.mode === 'pinned_window' ? this.sessionPinnedSourceId : null,
        allowlist: [...this.sessionAllowlist]
      },
      observationSessionId: this.observationSessionId
    }
  }

  write(settings: MainScreenObservationCaptureSettingsInput): void {
    const previous = this.read()
    const normalized = decodeScreenObservationCaptureSettings(settings, previous)
    const rotated = !settingsAreEquivalent(previous, normalized)
    const nextObservationSessionId = rotated
      ? this.createObservationSessionId()
      : this.observationSessionId

    const persistedToWrite: PersistedScreenObservationSettings = {
      mode: normalized.mode,
      foregroundScope: normalized.foregroundScope,
      allowlistRules: normalized.allowlistRules.map(cloneRule),
      denylistPatterns: [...normalized.denylistPatterns],
      pinnedAppHint: normalized.pinnedAppHint ? cloneRule(normalized.pinnedAppHint) : null,
      idlePauseSeconds: normalized.idlePauseSeconds,
      dwellThresholdMs: normalized.dwellThresholdMs
    }
    this.repository.write(persistedToWrite)
    this.cachedPersisted = persistedToWrite
    this.sessionAllowlist = [...normalized.allowlist]
    this.sessionPinnedSourceId =
      normalized.mode === 'pinned_window' ? normalized.pinnedSourceId : null
    this.observationSessionId = nextObservationSessionId
  }

  clearSessionGrants(): void {
    this.sessionAllowlist = []
    this.sessionPinnedSourceId = null
    this.observationSessionId = this.createObservationSessionId()
  }
}

export function decodeScreenObservationCaptureSettings(
  value: unknown,
  fallback?: MainScreenObservationCaptureSettings
): MainScreenObservationCaptureSettings {
  const base = fallback ? cloneSettings(fallback) : cloneDefaults()
  if (!isRecord(value)) {
    return base
  }

  const allowlist = readAllowlist(value.allowlist)
  const allowlistRules =
    value.allowlistRules === undefined
      ? base.allowlistRules
      : readAllowlistRules(value.allowlistRules)
  const denylistPatterns =
    value.denylistPatterns === undefined
      ? base.denylistPatterns
      : readDenylistPatterns(value.denylistPatterns)
  const pinnedAppHint =
    value.pinnedAppHint === undefined ? base.pinnedAppHint : readOptionalRule(value.pinnedAppHint)
  const idlePauseSeconds =
    value.idlePauseSeconds === undefined
      ? base.idlePauseSeconds
      : readPositiveInteger(value.idlePauseSeconds, base.idlePauseSeconds, 15, 3600)
  const dwellThresholdMs =
    value.dwellThresholdMs === undefined
      ? base.dwellThresholdMs
      : readPositiveInteger(value.dwellThresholdMs, base.dwellThresholdMs, 0, 120_000)

  if (value.mode === 'pinned_window') {
    return {
      mode: 'pinned_window',
      foregroundScope: readForegroundScope(value.foregroundScope),
      pinnedSourceId: readOptionalSourceId(value.pinnedSourceId),
      allowlist,
      allowlistRules,
      denylistPatterns,
      pinnedAppHint,
      idlePauseSeconds,
      dwellThresholdMs
    }
  }
  if (value.mode === 'follow_foreground') {
    return {
      mode: 'follow_foreground',
      foregroundScope: readForegroundScope(value.foregroundScope),
      pinnedSourceId: null,
      allowlist,
      allowlistRules,
      denylistPatterns,
      pinnedAppHint,
      idlePauseSeconds,
      dwellThresholdMs
    }
  }
  if (value.mode === 'allowed_windows') {
    return {
      mode: 'follow_foreground',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist,
      allowlistRules,
      denylistPatterns,
      pinnedAppHint,
      idlePauseSeconds,
      dwellThresholdMs
    }
  }
  if (value.mode === 'active_window') {
    return {
      mode: 'follow_foreground',
      foregroundScope: 'all',
      pinnedSourceId: null,
      allowlist,
      allowlistRules,
      denylistPatterns,
      pinnedAppHint,
      idlePauseSeconds,
      dwellThresholdMs
    }
  }

  return {
    ...base,
    allowlist,
    allowlistRules,
    denylistPatterns,
    pinnedAppHint,
    idlePauseSeconds,
    dwellThresholdMs
  }
}

function decodePersistedSettings(value: unknown): PersistedScreenObservationSettings {
  const decoded = decodeScreenObservationCaptureSettings(value)
  return {
    mode: decoded.mode,
    foregroundScope: decoded.foregroundScope,
    allowlistRules: decoded.allowlistRules,
    denylistPatterns: decoded.denylistPatterns,
    pinnedAppHint: decoded.pinnedAppHint,
    idlePauseSeconds: decoded.idlePauseSeconds,
    dwellThresholdMs: decoded.dwellThresholdMs
  }
}

function persistedDefaults(): PersistedScreenObservationSettings {
  return {
    mode: DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS.mode,
    foregroundScope: DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS.foregroundScope,
    allowlistRules: [],
    denylistPatterns: [...DEFAULT_PRIVACY_DENYLIST_PATTERNS],
    pinnedAppHint: null,
    idlePauseSeconds: DEFAULT_IDLE_PAUSE_SECONDS,
    dwellThresholdMs: DEFAULT_DWELL_THRESHOLD_MS
  }
}

function cloneDefaults(): MainScreenObservationCaptureSettings {
  return cloneSettings(DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS)
}

function cloneSettings(
  settings: MainScreenObservationCaptureSettings
): MainScreenObservationCaptureSettings {
  return {
    mode: settings.mode,
    foregroundScope: settings.foregroundScope,
    pinnedSourceId: settings.pinnedSourceId,
    allowlist: [...settings.allowlist],
    allowlistRules: settings.allowlistRules.map(cloneRule),
    denylistPatterns: [...settings.denylistPatterns],
    pinnedAppHint: settings.pinnedAppHint ? cloneRule(settings.pinnedAppHint) : null,
    idlePauseSeconds: settings.idlePauseSeconds,
    dwellThresholdMs: settings.dwellThresholdMs
  }
}

function cloneRule(rule: ScreenObservationCaptureRule): ScreenObservationCaptureRule {
  return {
    id: rule.id,
    appKey: rule.appKey,
    titlePattern: rule.titlePattern ?? null,
    displayLabel: rule.displayLabel
  }
}

function readForegroundScope(value: unknown): ScreenObservationForegroundScope {
  return value === 'allowlist' ? 'allowlist' : 'all'
}

function readOptionalSourceId(value: unknown): string | null {
  return isNonEmptyString(value) ? value : null
}

function readAllowlist(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter(isNonEmptyString))].sort()
}

function readDenylistPatterns(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_PRIVACY_DENYLIST_PATTERNS]
  return normalizeDenylistPatterns(value.filter((item): item is string => typeof item === 'string'))
}

function readAllowlistRules(value: unknown): ScreenObservationCaptureRule[] {
  if (!Array.isArray(value)) return []
  const seenIds = new Set<string>()
  const rules: ScreenObservationCaptureRule[] = []
  for (const item of value) {
    const rule = readOptionalRule(item)
    if (!rule || seenIds.has(rule.id)) continue
    seenIds.add(rule.id)
    rules.push(rule)
  }
  return rules.sort((left, right) => left.id.localeCompare(right.id))
}

function readOptionalRule(value: unknown): ScreenObservationCaptureRule | null {
  if (!isRecord(value)) return null
  const appKey = typeof value.appKey === 'string' ? normalizeAppKey(value.appKey) : ''
  if (!appKey) return null
  const id = isNonEmptyString(value.id) ? value.id.trim() : appKey
  const displayLabel = isNonEmptyString(value.displayLabel) ? value.displayLabel.trim() : appKey
  const titlePattern = isNonEmptyString(value.titlePattern) ? value.titlePattern.trim() : null
  return {
    id,
    appKey,
    titlePattern,
    displayLabel
  }
}

function readPositiveInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const rounded = Math.round(value)
  if (rounded < min || rounded > max) return fallback
  return rounded
}

function settingsAreEquivalent(
  left: MainScreenObservationCaptureSettings,
  right: MainScreenObservationCaptureSettings
): boolean {
  return (
    left.mode === right.mode &&
    left.foregroundScope === right.foregroundScope &&
    left.pinnedSourceId === right.pinnedSourceId &&
    left.idlePauseSeconds === right.idlePauseSeconds &&
    left.dwellThresholdMs === right.dwellThresholdMs &&
    left.allowlist.length === right.allowlist.length &&
    left.allowlist.every((sourceId, index) => sourceId === right.allowlist[index]) &&
    left.denylistPatterns.length === right.denylistPatterns.length &&
    left.denylistPatterns.every((pattern, index) => pattern === right.denylistPatterns[index]) &&
    rulesEqual(left.allowlistRules, right.allowlistRules) &&
    ruleEqual(left.pinnedAppHint, right.pinnedAppHint)
  )
}

function rulesEqual(
  left: readonly ScreenObservationCaptureRule[],
  right: readonly ScreenObservationCaptureRule[]
): boolean {
  if (left.length !== right.length) return false
  return left.every((rule, index) => ruleEqual(rule, right[index]))
}

function ruleEqual(
  left: ScreenObservationCaptureRule | null | undefined,
  right: ScreenObservationCaptureRule | null | undefined
): boolean {
  if (!left && !right) return true
  if (!left || !right) return false
  return (
    left.id === right.id &&
    left.appKey === right.appKey &&
    (left.titlePattern ?? null) === (right.titlePattern ?? null) &&
    left.displayLabel === right.displayLabel
  )
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}
