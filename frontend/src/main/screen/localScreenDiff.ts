import type { CapturedRawFrame, LocalDiffMetrics } from '../../shared/electronIpcContract'

export const DIFF_GRID_COLS = 8
export const DIFF_GRID_ROWS = 6
export const DHASH_SIZE = 16
export const DHASH_BITS = DHASH_SIZE * DHASH_SIZE
export const LUMA_DELTA_THRESHOLD = 18
export const LOCAL_MAJOR_BLOCK_CHANGED_RATIO = 0.3
export const JITTER_MAX_BLOCKS = 1
export const JITTER_MAX_GLOBAL_RATIO = 0.015
export const UNCHANGED_HASH_SIMILARITY = 0.97
export const UNCHANGED_CHANGED_PIXEL_RATIO = 0.01
export const MINOR_HASH_SIMILARITY = 0.9
export const MINOR_CHANGED_PIXEL_RATIO = 0.08
export const MAX_LOCAL_SUPPRESS_BEFORE_REFRESH = 5
export const ANCHOR_MAX_AGE_MS = 30 * 60 * 1000

const DHASH_PREFIX = 'dhash256-v1:'
const DHASH_HEX_LENGTH = DHASH_BITS / 4

export type LocalDiffClassification = 'unchanged' | 'minor' | 'candidate_major'

export type GridBlockDiffResult = {
  changedPixelRatio: number
  maxBlockChangedRatio: number
  activeBlockCount: number
  blockRatios: number[]
}

export type LocalDiffFeatures = {
  width: number
  height: number
  luma: Uint8Array
  dhashFingerprint: string
}

export type ScreenAnchorEntry = {
  sourceKey: string
  foregroundHandle?: string | null
  features: LocalDiffFeatures
  frame: CapturedRawFrame
  createdAtMs: number
  suppressedCount: number
}

export type DwellObservation = {
  dwellMs: number
  contextSwitched: boolean
}

export function bgraToLuma(bgra: Uint8Array, width: number, height: number): Uint8Array {
  const pixelCount = width * height
  if (width <= 0 || height <= 0 || bgra.length < pixelCount * 4) {
    throw new Error('INVALID_BGRA_BUFFER')
  }
  const luma = new Uint8Array(pixelCount)
  for (let i = 0; i < pixelCount; i += 1) {
    const offset = i * 4
    const b = bgra[offset]
    const g = bgra[offset + 1]
    const r = bgra[offset + 2]
    luma[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
  }
  return luma
}

export function resampleLuma(
  luma: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number
): Uint8Array {
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    return luma
  }
  const output = new Uint8Array(dstWidth * dstHeight)
  const scaleX = srcWidth / dstWidth
  const scaleY = srcHeight / dstHeight

  for (let y = 0; y < dstHeight; y += 1) {
    const y0 = Math.floor(y * scaleY)
    const y1 = Math.max(y0 + 1, Math.min(srcHeight, Math.ceil((y + 1) * scaleY)))
    for (let x = 0; x < dstWidth; x += 1) {
      const x0 = Math.floor(x * scaleX)
      const x1 = Math.max(x0 + 1, Math.min(srcWidth, Math.ceil((x + 1) * scaleX)))
      let sum = 0
      let count = 0
      for (let sy = y0; sy < y1; sy += 1) {
        const rowOffset = sy * srcWidth
        for (let sx = x0; sx < x1; sx += 1) {
          sum += luma[rowOffset + sx]
          count += 1
        }
      }
      output[y * dstWidth + x] = count > 0 ? Math.round(sum / count) : 0
    }
  }
  return output
}

export function computeDhash256FromLuma(luma: Uint8Array, width: number, height: number): string {
  const rowWidth = DHASH_SIZE + 1
  const grid = resampleLuma(luma, width, height, rowWidth, DHASH_SIZE)
  const hexDigits: string[] = []
  let nibble = 0
  let bitCount = 0

  for (let row = 0; row < DHASH_SIZE; row += 1) {
    const rowOffset = row * rowWidth
    for (let col = 0; col < DHASH_SIZE; col += 1) {
      nibble = (nibble << 1) | (grid[rowOffset + col] > grid[rowOffset + col + 1] ? 1 : 0)
      bitCount += 1
      if (bitCount === 4) {
        hexDigits.push(nibble.toString(16))
        nibble = 0
        bitCount = 0
      }
    }
  }

  return `${DHASH_PREFIX}${hexDigits.join('')}`
}

export function dhashSimilarity(left: string, right: string): number {
  if (!left.startsWith(DHASH_PREFIX) || !right.startsWith(DHASH_PREFIX)) {
    throw new Error('INCOMPATIBLE_DHASH_FINGERPRINT')
  }
  const leftHex = left.slice(DHASH_PREFIX.length)
  const rightHex = right.slice(DHASH_PREFIX.length)
  if (leftHex.length !== DHASH_HEX_LENGTH || rightHex.length !== DHASH_HEX_LENGTH) {
    throw new Error('INVALID_DHASH_FINGERPRINT_LENGTH')
  }

  let diffBits = 0
  for (let i = 0; i < DHASH_HEX_LENGTH; i += 1) {
    const xor = Number.parseInt(leftHex[i], 16) ^ Number.parseInt(rightHex[i], 16)
    diffBits += popcount4(xor)
  }
  return 1 - diffBits / DHASH_BITS
}

export function extractLocalDiffFeaturesFromBgra(
  bgra: Uint8Array,
  width: number,
  height: number
): LocalDiffFeatures {
  const luma = bgraToLuma(bgra, width, height)
  return {
    width,
    height,
    luma,
    dhashFingerprint: computeDhash256FromLuma(luma, width, height)
  }
}

export function computeGridBlockDiff(
  previousLuma: Uint8Array,
  currentLuma: Uint8Array,
  width: number,
  height: number,
  options: {
    gridCols?: number
    gridRows?: number
    lumaDeltaThreshold?: number
  } = {}
): GridBlockDiffResult {
  const pixelCount = width * height
  if (
    width <= 0 ||
    height <= 0 ||
    previousLuma.length !== pixelCount ||
    currentLuma.length !== pixelCount
  ) {
    throw new Error('INVALID_LUMA_DIFF_INPUT')
  }

  const cols = Math.max(1, Math.min(options.gridCols ?? DIFF_GRID_COLS, width))
  const rows = Math.max(1, Math.min(options.gridRows ?? DIFF_GRID_ROWS, height))
  const deltaThreshold = options.lumaDeltaThreshold ?? LUMA_DELTA_THRESHOLD

  const blockTotals = new Int32Array(cols * rows)
  const blockChanged = new Int32Array(cols * rows)
  let totalChanged = 0

  for (let y = 0; y < height; y += 1) {
    const gridRow = Math.min(rows - 1, Math.floor((y * rows) / height))
    const rowOffset = y * width
    const blockRowOffset = gridRow * cols
    for (let x = 0; x < width; x += 1) {
      const gridCol = Math.min(cols - 1, Math.floor((x * cols) / width))
      const blockIndex = blockRowOffset + gridCol
      blockTotals[blockIndex] += 1
      const pixelIndex = rowOffset + x
      if (Math.abs(previousLuma[pixelIndex] - currentLuma[pixelIndex]) >= deltaThreshold) {
        blockChanged[blockIndex] += 1
        totalChanged += 1
      }
    }
  }

  const blockRatios: number[] = []
  let maxBlockChangedRatio = 0
  let activeBlockCount = 0

  for (let i = 0; i < blockTotals.length; i += 1) {
    const ratio = blockTotals[i] > 0 ? blockChanged[i] / blockTotals[i] : 0
    blockRatios.push(ratio)
    if (ratio > maxBlockChangedRatio) {
      maxBlockChangedRatio = ratio
    }
    if (blockChanged[i] > 0) {
      activeBlockCount += 1
    }
  }

  return {
    changedPixelRatio: totalChanged / pixelCount,
    maxBlockChangedRatio,
    activeBlockCount,
    blockRatios
  }
}

export function classifyLocalDiff(input: {
  exactEqual: boolean
  hashSimilarity: number
  changedPixelRatio: number
  maxBlockChangedRatio: number
  activeBlockCount: number
}): LocalDiffClassification {
  if (input.exactEqual) {
    return 'unchanged'
  }
  if (input.maxBlockChangedRatio >= LOCAL_MAJOR_BLOCK_CHANGED_RATIO) {
    return 'candidate_major'
  }
  if (
    input.activeBlockCount <= JITTER_MAX_BLOCKS &&
    input.changedPixelRatio < JITTER_MAX_GLOBAL_RATIO
  ) {
    return 'unchanged'
  }
  if (
    input.hashSimilarity >= UNCHANGED_HASH_SIMILARITY &&
    input.changedPixelRatio <= UNCHANGED_CHANGED_PIXEL_RATIO
  ) {
    return 'unchanged'
  }
  if (
    input.hashSimilarity >= MINOR_HASH_SIMILARITY &&
    input.changedPixelRatio <= MINOR_CHANGED_PIXEL_RATIO
  ) {
    return 'minor'
  }
  return 'candidate_major'
}

export function evaluateFrameAgainstAnchor(options: {
  current: LocalDiffFeatures
  anchor: ScreenAnchorEntry | null
  nowMs: number
  dwellMs: number
  contextSwitched: boolean
  maxSuppressedBeforeRefresh?: number
  anchorMaxAgeMs?: number
}): {
  shouldPass: boolean
  classification: LocalDiffClassification | 'initial'
  metrics: LocalDiffMetrics
} {
  const { current, anchor, nowMs, dwellMs, contextSwitched } = options
  if (!anchor) {
    return {
      shouldPass: true,
      classification: 'initial',
      metrics: {
        dhashFingerprint: current.dhashFingerprint,
        hashSimilarity: null,
        changedPixelRatio: null,
        maxBlockChangedRatio: null,
        localChangeLevel: 'initial',
        localSuppressedCount: 0,
        contextSwitched,
        dwellMs
      }
    }
  }

  const prevLuma = resampleLuma(
    anchor.features.luma,
    anchor.features.width,
    anchor.features.height,
    current.width,
    current.height
  )
  const exactEqual =
    anchor.features.width === current.width &&
    anchor.features.height === current.height &&
    buffersEqual(prevLuma, current.luma)

  let similarity: number
  let changedPixelRatio: number
  let maxBlockChangedRatio: number
  let classification: LocalDiffClassification

  if (exactEqual) {
    similarity = 1
    changedPixelRatio = 0
    maxBlockChangedRatio = 0
    classification = 'unchanged'
  } else {
    similarity = dhashSimilarity(anchor.features.dhashFingerprint, current.dhashFingerprint)
    const grid = computeGridBlockDiff(prevLuma, current.luma, current.width, current.height)
    changedPixelRatio = grid.changedPixelRatio
    maxBlockChangedRatio = grid.maxBlockChangedRatio
    classification = classifyLocalDiff({
      exactEqual: false,
      hashSimilarity: similarity,
      changedPixelRatio,
      maxBlockChangedRatio,
      activeBlockCount: grid.activeBlockCount
    })
  }

  if (contextSwitched || classification === 'candidate_major') {
    return {
      shouldPass: true,
      classification: contextSwitched ? 'candidate_major' : classification,
      metrics: {
        dhashFingerprint: current.dhashFingerprint,
        hashSimilarity: similarity,
        changedPixelRatio,
        maxBlockChangedRatio,
        localChangeLevel: 'candidate_major',
        localSuppressedCount: anchor.suppressedCount,
        contextSwitched,
        dwellMs
      }
    }
  }

  const maxSuppressed = options.maxSuppressedBeforeRefresh ?? MAX_LOCAL_SUPPRESS_BEFORE_REFRESH
  const maxAgeMs = options.anchorMaxAgeMs ?? ANCHOR_MAX_AGE_MS
  const nextSuppressedCount = anchor.suppressedCount + 1
  const anchorExpired = nowMs - anchor.createdAtMs >= maxAgeMs
  const shouldRefresh =
    classification === 'minor' && (nextSuppressedCount >= maxSuppressed || anchorExpired)

  if (shouldRefresh) {
    return {
      shouldPass: true,
      classification,
      metrics: {
        dhashFingerprint: current.dhashFingerprint,
        hashSimilarity: similarity,
        changedPixelRatio,
        maxBlockChangedRatio,
        localChangeLevel: 'anchor_refresh',
        localSuppressedCount: anchor.suppressedCount,
        contextSwitched,
        dwellMs
      }
    }
  }

  return {
    shouldPass: false,
    classification,
    metrics: {
      dhashFingerprint: current.dhashFingerprint,
      hashSimilarity: similarity,
      changedPixelRatio,
      maxBlockChangedRatio,
      localChangeLevel: 'candidate_major',
      localSuppressedCount: nextSuppressedCount,
      contextSwitched,
      dwellMs
    }
  }
}

export class WindowDwellTracker {
  private currentKey: string | null = null
  private enteredAtMs = 0
  private lastCapturedKey: string | null = null

  observe(windowKey: string, nowMs: number): DwellObservation {
    if (this.currentKey !== windowKey) {
      this.currentKey = windowKey
      this.enteredAtMs = nowMs
      return {
        dwellMs: 0,
        contextSwitched: this.lastCapturedKey !== null && this.lastCapturedKey !== windowKey
      }
    }

    const dwellMs = Math.max(0, nowMs - this.enteredAtMs)
    return {
      dwellMs,
      contextSwitched: this.lastCapturedKey !== null && this.lastCapturedKey !== windowKey
    }
  }

  markCaptured(windowKey: string): void {
    this.lastCapturedKey = windowKey
  }

  reset(): void {
    this.currentKey = null
    this.enteredAtMs = 0
    this.lastCapturedKey = null
  }
}

export class MemoryAnchorRingCache {
  private sessionId: string | null = null
  private entry: ScreenAnchorEntry | null = null
  private pendingSessionId: string | null = null
  private pendingEntry: ScreenAnchorEntry | null = null

  get(captureSessionId: string): ScreenAnchorEntry | null {
    if (this.sessionId !== captureSessionId) {
      return null
    }
    return this.entry
  }

  set(captureSessionId: string, entry: ScreenAnchorEntry): void {
    this.sessionId = captureSessionId
    this.entry = entry
    this.pendingSessionId = null
    this.pendingEntry = null
  }

  stagePending(captureSessionId: string, entry: ScreenAnchorEntry): void {
    this.pendingSessionId = captureSessionId
    this.pendingEntry = entry
  }

  commitPending(captureSessionId: string): ScreenAnchorEntry | null {
    if (this.pendingSessionId !== captureSessionId || !this.pendingEntry) {
      return null
    }
    const committed = this.pendingEntry
    this.sessionId = captureSessionId
    this.entry = committed
    this.pendingSessionId = null
    this.pendingEntry = null
    return committed
  }

  incrementSuppressed(captureSessionId: string): number {
    if (this.sessionId !== captureSessionId || !this.entry) {
      return 0
    }
    this.entry = {
      ...this.entry,
      suppressedCount: this.entry.suppressedCount + 1
    }
    return this.entry.suppressedCount
  }

  clear(): void {
    this.sessionId = null
    this.entry = null
    this.pendingSessionId = null
    this.pendingEntry = null
  }
}

function buffersEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false
  }
  return true
}

function popcount4(value: number): number {
  let count = 0
  let v = value & 0xf
  while (v > 0) {
    count += v & 1
    v >>= 1
  }
  return count
}
