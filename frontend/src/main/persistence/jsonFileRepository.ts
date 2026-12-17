import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface SyncFileSystem {
  exists(path: string): boolean
  readText(path: string): string
  ensureDirectory(path: string): void
  writeText(path: string, content: string): void
}

let atomicWriteSequence = 0

export const nodeSyncFileSystem: SyncFileSystem = {
  exists: (path) => existsSync(path),
  readText: (path) => readFileSync(path, 'utf8'),
  ensureDirectory: (path) => {
    mkdirSync(path, { recursive: true })
  },
  writeText: (path, content) => {
    atomicWriteSequence += 1
    const tempPath = `${path}.${process.pid}.${Date.now()}.${atomicWriteSequence}.tmp`
    try {
      writeFileSync(tempPath, content, 'utf8')
      renameSync(tempPath, path)
    } catch (error) {
      try {
        rmSync(tempPath, { force: true })
      } catch {
        // Ignore temp file cleanup errors
      }
      throw error
    }
  }
}

export type JsonFileRepositoryOptions<Value> = {
  userDataRoot: string
  fileName: string
  parse: (json: string) => Value
  serialize: (value: Value) => string
  fileSystem?: SyncFileSystem
}

export class JsonFileRepository<Value> {
  readonly filePath: string

  private readonly parse: (json: string) => Value
  private readonly serialize: (value: Value) => string
  private readonly fileSystem: SyncFileSystem

  constructor(options: JsonFileRepositoryOptions<Value>) {
    this.filePath = join(options.userDataRoot, options.fileName)
    this.parse = options.parse
    this.serialize = options.serialize
    this.fileSystem = options.fileSystem ?? nodeSyncFileSystem
  }

  read(): Value | undefined {
    if (!this.fileSystem.exists(this.filePath)) return undefined
    return this.parse(this.fileSystem.readText(this.filePath))
  }

  write(value: Value): void {
    this.fileSystem.ensureDirectory(dirname(this.filePath))
    this.fileSystem.writeText(this.filePath, this.serialize(value))
  }
}
