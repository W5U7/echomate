import { randomUUID } from 'node:crypto'

import type {
  ScreenObservationCanonicalCaptureMode,
  ScreenObservationCaptureSettings,
  ScreenObservationCaptureSettingsInput,
  ScreenObservationForegroundScope
} from '../../shared/electronIpcContract'
import { JsonFileRepository, type SyncFileSystem } from './jsonFileRepository'
import type { PersistenceWarningLogger } from './mainWindowSettingsRepository'

export const SCREEN_OBSERVATION_SETTINGS_FILE_NAME = 'screen-observation-settings.json'

export const DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS: ScreenObservationCaptureSettings = {
  mode: 'follow_foreground',
  foregroundScope: 'all',
  pinnedSourceId: null,
  allowlist: []
}

type PersistedScreenObservationSettings = {
  mode: ScreenObservationCanonicalCaptureMode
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

  constructor(options: ScreenObservationSettingsRepositoryOptions) {
    this.repository = new JsonFileRepository({
      userDataRoot: options.userDataRoot,
      fileName: SCREEN_OBSERVATION_SETTINGS_FILE_NAME,
      parse: (json) => decodePersistedSettings(JSON.parse(json) as unknown),
      serialize: (settings) => JSON.stringify({ version: 2, ...settings }, null, 2),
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
    let persisted = persistedDefaults()
    try {
      persisted = this.repository.read() ?? persisted
    } catch (error) {
      this.warn('[Screen observation settings] failed to read settings, using defaults', error)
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
    const normalized = decodeScreenObservationCaptureSettings(settings)
    const nextObservationSessionId = settingsAreEquivalent(previous, normalized)
      ? this.observationSessionId
      : this.createObservationSessionId()

    this.repository.write({
      mode: normalized.mode,
      foregroundScope: normalized.foregroundScope
    })
    this.sessionAllowlist = [...normalized.allowlist]
    this.sessionPinnedSourceId = normalized.pinnedSourceId
    this.observationSessionId = nextObservationSessionId
  }

  clearSessionGrants(): void {
    const nextObservationSessionId = this.createObservationSessionId()
    this.sessionAllowlist = []
    this.sessionPinnedSourceId = null
    this.observationSessionId = nextObservationSessionId
  }
}

export function decodeScreenObservationCaptureSettings(
  value: unknown
): ScreenObservationCaptureSettings {
  if (!isRecord(value)) {
    return cloneDefaults()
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
  if (value.mode === 'allowed_windows') {
    return {
      mode: 'follow_foreground',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist
    }
  }
  if (value.mode === 'active_window') {
    return {
      mode: 'follow_foreground',
      foregroundScope: 'all',
      pinnedSourceId: null,
      allowlist
    }
  }

  return { ...cloneDefaults(), allowlist }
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
  return {
    ...DEFAULT_SCREEN_OBSERVATION_CAPTURE_SETTINGS,
    allowlist: []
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
  return typeof value === 'string' && value.length > 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
