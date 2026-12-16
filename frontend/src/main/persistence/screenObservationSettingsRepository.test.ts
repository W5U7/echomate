import { describe, expect, it, vi } from 'vitest'

import type { SyncFileSystem } from './jsonFileRepository'
import {
  DEFAULT_DWELL_THRESHOLD_MS,
  DEFAULT_IDLE_PAUSE_SECONDS,
  SCREEN_OBSERVATION_SETTINGS_SCHEMA_VERSION,
  ScreenObservationSettingsRepository
} from './screenObservationSettingsRepository'
import { DEFAULT_PRIVACY_DENYLIST_PATTERNS } from '../screen/privacyPolicy'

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

describe('ScreenObservationSettingsRepository (v2 -> v3 migration & session isolation)', () => {
  it('migrates persisted v2 settings cleanly to v3 defaults while keeping privacy denylist', () => {
    const { fs, files } = createMemoryFs()
    const repo = new ScreenObservationSettingsRepository({
      userDataRoot: '/userData',
      fileSystem: fs
    })
    files.set(
      repo.filePath,
      JSON.stringify({ version: 2, mode: 'follow_foreground', foregroundScope: 'allowlist' })
    )

    const loaded = repo.read()
    expect(loaded.mode).toBe('follow_foreground')
    expect(loaded.foregroundScope).toBe('allowlist')
    expect(loaded.allowlistRules).toEqual([])
    expect(loaded.denylistPatterns).toEqual([...DEFAULT_PRIVACY_DENYLIST_PATTERNS])
    expect(loaded.idlePauseSeconds).toBe(DEFAULT_IDLE_PAUSE_SECONDS)
    expect(loaded.dwellThresholdMs).toBe(DEFAULT_DWELL_THRESHOLD_MS)
    expect(loaded.pinnedSourceId).toBeNull()
    expect(loaded.allowlist).toEqual([])
  })

  it('persists v3 allowlistRules/denylistPatterns/pinnedAppHint while keeping pinnedSourceId strictly in memory', () => {
    const { fs, files } = createMemoryFs()
    let sessionCounter = 0
    const onSessionRotated = vi.fn()
    const repo = new ScreenObservationSettingsRepository({
      userDataRoot: '/userData',
      fileSystem: fs,
      createObservationSessionId: () => `session-${++sessionCounter}`,
      onSessionRotated
    })

    repo.write({
      mode: 'pinned_window',
      foregroundScope: 'allowlist',
      pinnedSourceId: 'window:555:0',
      allowlist: ['window:111:0'],
      allowlistRules: [
        { id: 'vscode', appKey: 'Code.exe', titlePattern: '*EchoMeta*', displayLabel: 'VS Code' }
      ],
      denylistPatterns: ['1Password', 'SecretVault'],
      pinnedAppHint: { id: 'vscode', appKey: 'code', displayLabel: 'VS Code' },
      idlePauseSeconds: 240,
      dwellThresholdMs: 9000
    })

    const rawPersisted = JSON.parse(files.get(repo.filePath) ?? '{}') as Record<string, unknown>
    expect(rawPersisted.version).toBe(SCREEN_OBSERVATION_SETTINGS_SCHEMA_VERSION)
    expect(rawPersisted.pinnedSourceId).toBeUndefined()
    expect(rawPersisted.allowlist).toBeUndefined()
    expect(rawPersisted.allowlistRules).toEqual([
      { id: 'vscode', appKey: 'code', titlePattern: '*EchoMeta*', displayLabel: 'VS Code' }
    ])
    expect(rawPersisted.denylistPatterns).toEqual(['1password', 'secretvault'])
    expect(rawPersisted.idlePauseSeconds).toBe(240)
    expect(rawPersisted.dwellThresholdMs).toBe(9000)

    // In-memory read returns sessionPinnedSourceId and sessionAllowlist
    expect(repo.read().pinnedSourceId).toBe('window:555:0')
    expect(repo.read().allowlist).toEqual(['window:111:0'])
    expect(onSessionRotated).toHaveBeenCalledWith('session-2')

    // Simulated restart: new repository instance reads persisted v3 rules but starts with empty session grants
    const restarted = new ScreenObservationSettingsRepository({
      userDataRoot: '/userData',
      fileSystem: fs
    })
    const afterRestart = restarted.read()
    expect(afterRestart.mode).toBe('pinned_window')
    expect(afterRestart.pinnedSourceId).toBeNull()
    expect(afterRestart.allowlist).toEqual([])
    expect(afterRestart.allowlistRules).toHaveLength(1)
    expect(afterRestart.denylistPatterns).toEqual(['1password', 'secretvault'])
    expect(afterRestart.pinnedAppHint).toEqual({
      id: 'vscode',
      appKey: 'code',
      titlePattern: null,
      displayLabel: 'VS Code'
    })
  })

  it('clears memory grants and rotates observationSessionId on clearSessionGrants()', () => {
    const { fs } = createMemoryFs()
    let sessionCounter = 0
    const onSessionRotated = vi.fn()
    const repo = new ScreenObservationSettingsRepository({
      userDataRoot: '/userData',
      fileSystem: fs,
      createObservationSessionId: () => `session-${++sessionCounter}`,
      onSessionRotated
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
    expect(onSessionRotated).toHaveBeenLastCalledWith(afterClear.observationSessionId)
  })
})
