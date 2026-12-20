import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { isRecord } from '../../shared/guards'

export const AUTH_TOKEN_VAULT_FILE_NAME = 'auth-session.enc'

export type DesktopAuthTokenPair = {
  accessToken: string
  refreshToken: string
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

export interface TokenVaultFileSystem {
  exists(path: string): boolean
  readText(path: string): string
  writeText(path: string, content: string): void
  remove(path: string): void
}

const defaultTokenVaultFs: TokenVaultFileSystem = {
  exists: (path) => existsSync(path),
  readText: (path) => readFileSync(path, 'utf8'),
  writeText: (path, content) => {
    mkdirSync(dirname(path), { recursive: true })
    const tempPath = `${path}.${process.pid}.${Date.now()}.tmp`
    try {
      writeFileSync(tempPath, content, { encoding: 'utf8', mode: 0o600 })
      renameSync(tempPath, path)
    } catch (error) {
      try {
        rmSync(tempPath, { force: true })
      } catch {
        // Ignore temp file cleanup errors
      }
      throw error
    }
  },
  remove: (path) => {
    try {
      rmSync(path, { force: true })
    } catch {
      // Ignore file removal errors
    }
  }
}

export type DesktopAuthTokenStoreOptions = {
  userDataRoot: string
  safeStorage: SafeStorageLike
  fileSystem?: TokenVaultFileSystem
  warn?: (message: string, error: unknown) => void
}

export class DesktopAuthTokenStore {
  readonly filePath: string

  private readonly safeStorage: SafeStorageLike
  private readonly fs: TokenVaultFileSystem
  private readonly warn: (message: string, error: unknown) => void
  private readonly tokensByOrigin = new Map<string, DesktopAuthTokenPair>()
  private loaded = false

  constructor(options: DesktopAuthTokenStoreOptions) {
    this.filePath = join(options.userDataRoot, AUTH_TOKEN_VAULT_FILE_NAME)
    this.safeStorage = options.safeStorage
    this.fs = options.fileSystem ?? defaultTokenVaultFs
    this.warn = options.warn ?? ((message, error) => console.warn(message, error))
  }

  getTokens(origin: string): DesktopAuthTokenPair | null {
    this.ensureLoaded()
    const entry = this.tokensByOrigin.get(origin)
    return entry ? { ...entry } : null
  }

  setTokens(origin: string, tokens: DesktopAuthTokenPair): void {
    this.ensureLoaded()
    const accessToken = tokens.accessToken.trim()
    const refreshToken = tokens.refreshToken.trim()
    if (!accessToken || !refreshToken) return
    this.tokensByOrigin.set(origin, { accessToken, refreshToken })
    this.persist()
  }

  clearOrigin(origin: string): void {
    this.ensureLoaded()
    if (!this.tokensByOrigin.delete(origin)) return
    this.persist()
  }

  clearAll(): void {
    this.loaded = true
    this.tokensByOrigin.clear()
    this.fs.remove(this.filePath)
  }

  private ensureLoaded(): void {
    if (this.loaded) return
    this.loaded = true

    if (!this.fs.exists(this.filePath)) return
    if (!this.canEncrypt()) return

    try {
      const encoded = this.fs.readText(this.filePath).trim()
      if (!encoded) return
      const decrypted = this.safeStorage.decryptString(Buffer.from(encoded, 'base64'))
      const parsed = JSON.parse(decrypted) as unknown
      if (!isRecord(parsed)) return

      for (const [origin, value] of Object.entries(parsed)) {
        if (
          isRecord(value) &&
          typeof value.accessToken === 'string' &&
          typeof value.refreshToken === 'string' &&
          value.accessToken.trim() &&
          value.refreshToken.trim()
        ) {
          this.tokensByOrigin.set(origin, {
            accessToken: value.accessToken.trim(),
            refreshToken: value.refreshToken.trim()
          })
        }
      }
    } catch (error) {
      this.warn('[Auth vault] failed to decrypt persisted session vault, resetting', error)
      this.tokensByOrigin.clear()
      this.fs.remove(this.filePath)
    }
  }

  private persist(): void {
    if (this.tokensByOrigin.size === 0) {
      this.fs.remove(this.filePath)
      return
    }
    if (!this.canEncrypt()) {
      // Never write plaintext tokens to disk when OS encryption is unavailable.
      return
    }
    try {
      const serialized = JSON.stringify(Object.fromEntries(this.tokensByOrigin.entries()))
      const encrypted = this.safeStorage.encryptString(serialized)
      this.fs.writeText(this.filePath, encrypted.toString('base64'))
    } catch (error) {
      this.warn('[Auth vault] failed to persist encrypted session vault', error)
    }
  }

  private canEncrypt(): boolean {
    try {
      return this.safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  }
}
