import { describe, expect, it } from 'vitest'

import type { SyncFileSystem } from './jsonFileRepository'
import {
  SCREEN_OBSERVATION_SETTINGS_SCHEMA_VERSION,
  ScreenObservationSettingsRepository
} from './screenObservationSettingsRepository'

function createMemoryFs(initial: Record<string, string> = {}): {
  fs: SyncFileSystem
  files: Map<string, string>
} {
  const files = new Map<string, string>(Object.entries(initial))
  const fs: SyncFileSystem = {
    exists: (path) => files.has(path),
    ensureDirectory: () => undefined,
    readText: (path) => {
      const value = files.get(path)
      if (value === undefined) throw new Error(`ENOENT:${path}`)
      return value
    },
    writeText: (path, data) => {
      files.set(path, data)
    }
  }
  return { fs, files }
}

describe('ScreenObservationSettingsRepository (defaults, persistence & session isolation)', () => {
  it('loads persisted mode and foregroundScope with empty in-memory session grants', () => {
    const { fs, files } = createMemoryFs()
    const repo = new ScreenObservationSettingsRepository({
      userDataRoot: '/userData',
      fileSystem: fs
    })
    files.set(
      repo.filePath,
      JSON.stringify({
        version: SCREEN_OBSERVATION_SETTINGS_SCHEMA_VERSION,
        mode: 'follow_foreground',
        foregroundScope: 'allowlist'
      })
    )

    const loaded = repo.read()
    expect(loaded).toEqual({
      mode: 'follow_foreground',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist: []
    })
  })

  it('persists only mode and foregroundScope while keeping pinnedSourceId and allowlist strictly in memory', () => {
    const { fs, files } = createMemoryFs()
    let sessionCounter = 0
    const repo = new ScreenObservationSettingsRepository({
      userDataRoot: '/userData',
      fileSystem: fs,
      createObservationSessionId: () => `session-${++sessionCounter}`
    })

    repo.write({
      mode: 'pinned_window',
      foregroundScope: 'allowlist',
      pinnedSourceId: 'window:555:0',
      allowlist: ['window:111:0']
    })

    const rawPersisted = JSON.parse(files.get(repo.filePath) ?? '{}') as Record<string, unknown>
    expect(rawPersisted).toEqual({
      version: SCREEN_OBSERVATION_SETTINGS_SCHEMA_VERSION,
      mode: 'pinned_window',
      foregroundScope: 'allowlist'
    })

    // In-memory read returns sessionPinnedSourceId and sessionAllowlist
    expect(repo.read().pinnedSourceId).toBe('window:555:0')
    expect(repo.read().allowlist).toEqual(['window:111:0'])
    expect(repo.readContext().observationSessionId).toBe('session-2')

    // Simulated restart: new repository instance reads persisted settings but starts with empty session grants
    const restarted = new ScreenObservationSettingsRepository({
      userDataRoot: '/userData',
      fileSystem: fs
    })
    expect(restarted.read()).toEqual({
      mode: 'pinned_window',
      foregroundScope: 'allowlist',
      pinnedSourceId: null,
      allowlist: []
    })
  })

  it('clears memory grants and rotates observationSessionId on clearSessionGrants()', () => {
    const { fs } = createMemoryFs()
    let sessionCounter = 0
    const repo = new ScreenObservationSettingsRepository({
      userDataRoot: '/userData',
      fileSystem: fs,
      createObservationSessionId: () => `session-${++sessionCounter}`
    })

    repo.write({
      mode: 'pinned_window',
      foregroundScope: 'all',
      pinnedSourceId: 'window:777:0',
      allowlist: ['window:888:0']
    })
    const beforeClear = repo.readContext()
    expect(beforeClear.settings.pinnedSourceId).toBe('window:777:0')

    repo.clearSessionGrants()
    const afterClear = repo.readContext()
    expect(afterClear.settings.pinnedSourceId).toBeNull()
    expect(afterClear.settings.allowlist).toEqual([])
    expect(afterClear.observationSessionId).not.toBe(beforeClear.observationSessionId)
  })
})
