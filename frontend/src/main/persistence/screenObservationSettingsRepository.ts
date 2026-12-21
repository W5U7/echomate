import { randomUUID } from 'node:crypto'

import type {
  ScreenObservationCaptureMode,
  ScreenObservationCaptureSettings,
  ScreenObservationCaptureSettingsInput,
  ScreenObservationForegroundScope
} from '../../shared/electronIpcContract'
import { isRecord } from '../../shared/guards'
import { JsonFileRepository, type SyncFileSystem } from './jsonFileRepository'
import type { PersistenceWarningLogger } from './mainWindowSettingsRepository'

export const SCREEN_OBSERVATION_SETTINGS_FILE_NAME = 'screen-observation-settings.json'
export const SCREEN_OBSERVATION_SETTINGS_SCHEMA_VERSION = 3

export const DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS: ScreenObservationCaptureSettings = {
  mode: 'follow_foreground',
  foregroundScope: 'all',
  pinnedSourceId: null,
  allowlist: []
}

type PersistedScreenObservationSettings = {
  mode: ScreenObservationCaptureMode
  foregroundScope: ScreenObservationForegroundScope
}

export type ScreenObservationSettingsContext = {
  settings: ScreenObservationCaptureSettings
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

  read(): ScreenObservationCaptureSettings {
    return this.readContext().settings
  }

  readContext(): ScreenObservationSettingsContext {
    let persisted = this.cachedPersisted
    if (persisted === null) {
      persisted = persistedDefaults()
      try {
        persisted = this.repository.read() ?? persisted
        this.cachedPersisted = { ...persisted }
      } catch (error) {
        this.warn('[Screen observation settings] failed to read settings, using defaults', error)
      }
    }

    return {
      settings: {
        ...persisted,
        pinnedSourceId: persisted.mode === 'pinned_window' ? this.sessionPinnedSourceId : null,
        allowlist: [...this.sessionAllowlist]
      },
      observationSessionId: this.observationSessionId
    }
  }

  write(settings: ScreenObservationCaptureSettingsInput): void {
    const previous = this.read()
    const normalized = decodeScreenObservationCaptureSettings(settings, previous)
    const rotated = !settingsAreEquivalent(previous, normalized)
    const nextObservationSessionId = rotated
      ? this.createObservationSessionId()
      : this.observationSessionId

    const persistedToWrite: PersistedScreenObservationSettings = {
      mode: normalized.mode,
      foregroundScope: normalized.foregroundScope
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
  fallback?: ScreenObservationCaptureSettings
): ScreenObservationCaptureSettings {
  const base = fallback ? cloneSettings(fallback) : cloneDefaults()
  if (!isRecord(value)) {
    return base
  }

  const allowlist = readAllowlist(value.allowlist)
  if (value.mode === 'pinned_window') {
    return {
      mode: 'pinned_window',
      foregroundScope: readForegroundScope(value.foregroundScope),
      pinnedSourceId: readOptionalSourceId(value.pinnedSourceId),
      allowlist
    }
  }
  if (value.mode === 'follow_foreground') {
    return {
      mode: 'follow_foreground',
      foregroundScope: readForegroundScope(value.foregroundScope),
      pinnedSourceId: null,
      allowlist
    }
  }

  return {
    ...base,
    allowlist
  }
}

function decodePersistedSettings(value: unknown): PersistedScreenObservationSettings {
  const decoded = decodeScreenObservationCaptureSettings(value)
  return {
    mode: decoded.mode,
    foregroundScope: decoded.foregroundScope
  }
}

function persistedDefaults(): PersistedScreenObservationSettings {
  return {
    mode: DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS.mode,
    foregroundScope: DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS.foregroundScope
  }
}

function cloneDefaults(): ScreenObservationCaptureSettings {
  return cloneSettings(DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS)
}

function cloneSettings(
  settings: ScreenObservationCaptureSettings
): ScreenObservationCaptureSettings {
  return {
    mode: settings.mode,
    foregroundScope: settings.foregroundScope,
    pinnedSourceId: settings.pinnedSourceId,
    allowlist: [...settings.allowlist]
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

function settingsAreEquivalent(
  left: ScreenObservationCaptureSettings,
  right: ScreenObservationCaptureSettings
): boolean {
  return (
    left.mode === right.mode &&
    left.foregroundScope === right.foregroundScope &&
    left.pinnedSourceId === right.pinnedSourceId &&
    left.allowlist.length === right.allowlist.length &&
    left.allowlist.every((sourceId, index) => sourceId === right.allowlist[index])
  )
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}
