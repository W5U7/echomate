import { JsonFileRepository, type SyncFileSystem } from './jsonFileRepository'
import {
  MAIN_WINDOW_SETTINGS_FILE_NAME,
  parseMainWindowSettings,
  serializeMainWindowSettings,
  type MainWindowSettings
} from './windowStateContract'

export type PersistenceWarningLogger = (message: string, error: unknown) => void

export type MainWindowSettingsRepositoryOptions = {
  userDataRoot: string
  fileSystem?: SyncFileSystem
  warn?: PersistenceWarningLogger
}

export class MainWindowSettingsRepository {
  readonly filePath: string

  private readonly repository: JsonFileRepository<MainWindowSettings>
  private readonly warn: PersistenceWarningLogger

  constructor(options: MainWindowSettingsRepositoryOptions) {
    this.repository = new JsonFileRepository({
      userDataRoot: options.userDataRoot,
      fileName: MAIN_WINDOW_SETTINGS_FILE_NAME,
      parse: parseMainWindowSettings,
      serialize: serializeMainWindowSettings,
      fileSystem: options.fileSystem
    })
    this.filePath = this.repository.filePath
    this.warn = options.warn ?? ((message, error) => console.warn(message, error))
  }

  read(): MainWindowSettings {
    try {
      return this.repository.read() ?? {}
    } catch (error) {
      this.warn('[Main window settings] failed to read settings, using defaults', error)
      return {}
    }
  }

  write(settings: MainWindowSettings): void {
    try {
      this.repository.write(settings)
    } catch (error) {
      this.warn('[Main window settings] failed to persist settings', error)
      throw error
    }
  }
}
