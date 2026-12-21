import { isRecord } from '../../shared/guards'
import {
  DEFAULT_SERVER_API_ORIGIN,
  normalizeServerApiOrigin
} from '../../shared/serverOriginContract'
import { JsonFileRepository, type SyncFileSystem } from './jsonFileRepository'

export const SERVER_CONFIG_FILE_NAME = 'server-config.json'

export type PersistedServerConfig = {
  apiOrigin?: string
}

export type ServerConfigRepositoryOptions = {
  userDataRoot: string
  defaultOrigin?: string
  fileSystem?: SyncFileSystem
  warn?: (message: string, error: unknown) => void
}

function parseServerConfig(json: string): PersistedServerConfig {
  const parsed = JSON.parse(json) as unknown
  if (!isRecord(parsed)) {
    throw new Error('INVALID_SERVER_CONFIG')
  }
  const normalized =
    parsed.apiOrigin === undefined ? undefined : normalizeServerApiOrigin(parsed.apiOrigin)
  if (parsed.apiOrigin !== undefined && normalized === null) {
    throw new Error('INVALID_SERVER_API_ORIGIN')
  }
  return normalized ? { apiOrigin: normalized } : {}
}

function serializeServerConfig(config: PersistedServerConfig): string {
  return JSON.stringify(config.apiOrigin ? { apiOrigin: config.apiOrigin } : {}, null, 2)
}

export class ServerConfigRepository {
  readonly filePath: string
  readonly defaultOrigin: string

  private readonly repository: JsonFileRepository<PersistedServerConfig>
  private readonly warn: (message: string, error: unknown) => void

  constructor(options: ServerConfigRepositoryOptions) {
    this.defaultOrigin =
      normalizeServerApiOrigin(options.defaultOrigin) ?? DEFAULT_SERVER_API_ORIGIN
    this.repository = new JsonFileRepository({
      userDataRoot: options.userDataRoot,
      fileName: SERVER_CONFIG_FILE_NAME,
      parse: parseServerConfig,
      serialize: serializeServerConfig,
      fileSystem: options.fileSystem
    })
    this.filePath = this.repository.filePath
    this.warn = options.warn ?? ((message, error) => console.warn(message, error))
  }

  readOrigin(): string {
    try {
      return this.repository.read()?.apiOrigin ?? this.defaultOrigin
    } catch (error) {
      this.warn('[Server config] failed to read config, falling back to default origin', error)
      return this.defaultOrigin
    }
  }

  writeOrigin(origin: string): string {
    const normalized = normalizeServerApiOrigin(origin)
    if (!normalized) {
      throw new Error('INVALID_SERVER_API_ORIGIN')
    }
    try {
      this.repository.write({ apiOrigin: normalized })
    } catch (error) {
      this.warn('[Server config] failed to persist config', error)
      throw error
    }
    return normalized
  }

  resetOrigin(): string {
    try {
      this.repository.write({})
    } catch (error) {
      this.warn('[Server config] failed to reset config', error)
      throw error
    }
    return this.defaultOrigin
  }
}
