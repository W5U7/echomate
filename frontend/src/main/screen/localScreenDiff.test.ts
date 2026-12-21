import { describe, expect, it } from 'vitest'

import { DEFAULT_DWELL_THRESHOLD_MS } from './resolveCaptureDecision'
import {
  ANCHOR_MAX_AGE_MS,
  bgraToLuma,
  classifyLocalDiff,
  computeDhash256FromLuma,
  computeGridBlockDiff,
  dhashSimilarity,
  evaluateFrameAgainstAnchor,
  extractLocalDiffFeaturesFromBgra,
  LOCAL_MAJOR_BLOCK_CHANGED_RATIO,
  MAX_LOCAL_SUPPRESS_BEFORE_REFRESH,
  MemoryAnchorRingCache,
  WindowDwellTracker
} from './localScreenDiff'

function makeBgraFrame(
  width: number,
  height: number,
  paint?: (x: number, y: number) => [b: number, g: number, r: number]
): Uint8Array {
  const buf = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [b, g, r] = paint ? paint(x, y) : [40, 44, 52]
      const offset = (y * width + x) * 4
      buf[offset] = b
      buf[offset + 1] = g
      buf[offset + 2] = r
      buf[offset + 3] = 255
    }
  }
  return buf
}

describe('localScreenDiff', () => {
  it('verifies exact 7.9s vs 8.0s dwell boundary and bounce reset with controlled clock', () => {
    const tracker = new WindowDwellTracker()
    let clock = 1_000

    expect(tracker.observe('win-a', clock)).toEqual({ dwellMs: 0, contextSwitched: false })

    clock += 7_900
    const at7900 = tracker.observe('win-a', clock)
    expect(at7900.dwellMs).toBe(7_900)
    expect(at7900.dwellMs < DEFAULT_DWELL_THRESHOLD_MS).toBe(true)

    clock += 100
    const at8000 = tracker.observe('win-a', clock)
    expect(at8000.dwellMs).toBe(8_000)
    expect(at8000.dwellMs >= DEFAULT_DWELL_THRESHOLD_MS).toBe(true)
    tracker.markCaptured('win-a')

    // Rapid Alt-Tab bounce: win-a -> win-b (3s) -> win-a resets dwell
    clock += 5_000
    expect(tracker.observe('win-b', clock)).toEqual({ dwellMs: 0, contextSwitched: true })
    clock += 3_000
    expect(tracker.observe('win-b', clock)).toEqual({ dwellMs: 3_000, contextSwitched: true })
    clock += 100
    expect(tracker.observe('win-a', clock)).toEqual({ dwellMs: 0, contextSwitched: false })
  })

  it('converts BGRA bytes using true [B, G, R, A] channel order into YCbCr luma', () => {
    // Pure red in BGRA is [0, 0, 255, 255] -> Y ≈ 76; pure blue is [255, 0, 0, 255] -> Y ≈ 29
    const bgra = new Uint8Array([0, 0, 255, 255, 255, 0, 0, 255])
    const luma = bgraToLuma(bgra, 2, 1)
    expect(luma[0]).toBe(Math.round(0.299 * 255))
    expect(luma[1]).toBe(Math.round(0.114 * 255))
  })

  it('suppresses tiny single-block jitter (cursor/clock) while catching localized 8x6 error spikes', () => {
    const width = 128
    const height = 72
    const baseBgra = makeBgraFrame(width, height, (x, y) => [
      30 + (x % 20),
      35 + (y % 15),
      40 + ((x + y) % 10)
    ])
    const base = extractLocalDiffFeaturesFromBgra(baseBgra, width, height)

    // Tiny blinking cursor (2x6 pixels squarely inside cell col=1 [16..31], row=1 [12..23]) -> suppressed as unchanged
    const cursorBgra = new Uint8Array(baseBgra)
    for (let y = 14; y < 20; y += 1) {
      for (let x = 20; x < 22; x += 1) {
        const offset = (y * width + x) * 4
        cursorBgra[offset] = 240
        cursorBgra[offset + 1] = 240
        cursorBgra[offset + 2] = 240
      }
    }
    const cursor = extractLocalDiffFeaturesFromBgra(cursorBgra, width, height)
    const cursorGrid = computeGridBlockDiff(base.luma, cursor.luma, width, height)
    expect(cursorGrid.activeBlockCount).toBe(1)
    expect(cursorGrid.changedPixelRatio).toBeLessThan(0.015)
    expect(
      classifyLocalDiff({
        exactEqual: false,
        hashSimilarity: dhashSimilarity(base.dhashFingerprint, cursor.dhashFingerprint),
        ...cursorGrid
      })
    ).toBe('unchanged')

    // Small red traceback error banner inside one 16x12 block (occupying ~65% of that block,
    // yet only ~1.3% of the full 128x72 screen!) -> must pass as candidate_major
    const errorBgra = new Uint8Array(baseBgra)
    for (let y = 60; y < 70; y += 1) {
      for (let x = 112; x < 126; x += 1) {
        const offset = (y * width + x) * 4
        errorBgra[offset] = 40
        errorBgra[offset + 1] = 40
        errorBgra[offset + 2] = 245
      }
    }
    const errorFeatures = extractLocalDiffFeaturesFromBgra(errorBgra, width, height)
    const errorGrid = computeGridBlockDiff(base.luma, errorFeatures.luma, width, height)
    expect(errorGrid.changedPixelRatio).toBeLessThan(0.02)
    expect(errorGrid.maxBlockChangedRatio).toBeGreaterThanOrEqual(LOCAL_MAJOR_BLOCK_CHANGED_RATIO)
    expect(
      classifyLocalDiff({
        exactEqual: false,
        hashSimilarity: dhashSimilarity(base.dhashFingerprint, errorFeatures.dhashFingerprint),
        ...errorGrid
      })
    ).toBe('candidate_major')
  })

  it('tracks memory-only anchor cache and refreshes after repeated minor suppression', () => {
    const width = 128
    const height = 72
    const cache = new MemoryAnchorRingCache()
    const baseBgra = makeBgraFrame(width, height, (x, y) => [20 + x, 20 + y, 60])
    const base = extractLocalDiffFeaturesFromBgra(baseBgra, width, height)

    cache.stagePending('sess-1', {
      sourceKey: 'window:1:0',
      features: base,
      frame: {
        pixelFormat: 'png',
        bytes: new Uint8Array([1, 2, 3, 4]),
        width: 640,
        height: 360,
        capturedAt: new Date(1000).toISOString()
      },
      createdAtMs: 1000,
      suppressedCount: 0
    })
    cache.commitPending('sess-1')

    // Identical frame is suppressed
    const identicalEval = evaluateFrameAgainstAnchor({
      current: base,
      anchor: cache.get('sess-1'),
      nowMs: 10_000,
      dwellMs: 9_000,
      contextSwitched: false
    })
    expect(identicalEval.shouldPass).toBe(false)
    expect(identicalEval.classification).toBe('unchanged')

    // Context switch forces pass even for visually similar dark windows
    const switchedEval = evaluateFrameAgainstAnchor({
      current: base,
      anchor: cache.get('sess-1'),
      nowMs: 10_000,
      dwellMs: 9_000,
      contextSwitched: true
    })
    expect(switchedEval.shouldPass).toBe(true)
    expect(switchedEval.metrics.localChangeLevel).toBe('candidate_major')

    // Construct a minor change: 4x6 pixels changed in 8 separate 16x12 blocks (~12.5% per block < 30%, ~2.1% global <= 8%)
    const minorBgra = new Uint8Array(baseBgra)
    for (let blockCol = 0; blockCol < 8; blockCol += 1) {
      const startX = blockCol * 16 + 2
      for (let y = 14; y < 20; y += 1) {
        for (let x = startX; x < startX + 4; x += 1) {
          const offset = (y * width + x) * 4
          minorBgra[offset] = 220
          minorBgra[offset + 1] = 220
          minorBgra[offset + 2] = 220
        }
      }
    }
    const minor = extractLocalDiffFeaturesFromBgra(minorBgra, width, height)

    // First 4 minor checks are suppressed while suppressedCount increments up to 4
    for (let i = 0; i < MAX_LOCAL_SUPPRESS_BEFORE_REFRESH - 1; i += 1) {
      const evalRes = evaluateFrameAgainstAnchor({
        current: minor,
        anchor: cache.get('sess-1'),
        nowMs: 10_000 + i * 1_000,
        dwellMs: 9_000,
        contextSwitched: false
      })
      expect(evalRes.classification).toBe('minor')
      expect(evalRes.shouldPass).toBe(false)
      cache.incrementSuppressed('sess-1')
    }

    // 5th consecutive minor suppression triggers anchor_refresh
    const refreshEval = evaluateFrameAgainstAnchor({
      current: minor,
      anchor: cache.get('sess-1'),
      nowMs: 20_000,
      dwellMs: 9_000,
      contextSwitched: false
    })
    expect(refreshEval.classification).toBe('minor')
    expect(refreshEval.shouldPass).toBe(true)
    expect(refreshEval.metrics.localChangeLevel).toBe('anchor_refresh')
    expect(refreshEval.metrics.localSuppressedCount).toBe(MAX_LOCAL_SUPPRESS_BEFORE_REFRESH - 1)

    // Pending anchor does not overwrite committed anchor until commitPending is called
    cache.stagePending('sess-1', {
      sourceKey: 'window:2:0',
      features: base,
      frame: {
        pixelFormat: 'png',
        bytes: new Uint8Array([9, 9]),
        width: 640,
        height: 360,
        capturedAt: new Date(2000).toISOString()
      },
      createdAtMs: 2000,
      suppressedCount: 0
    })
    expect(cache.get('sess-1')?.sourceKey).toBe('window:1:0')
    cache.commitPending('sess-1')
    expect(cache.get('sess-1')?.sourceKey).toBe('window:2:0')

    // Expired anchor also triggers anchor_refresh on minor change even with suppressedCount=0
    const expiredEval = evaluateFrameAgainstAnchor({
      current: minor,
      anchor: cache.get('sess-1'),
      nowMs: 2000 + ANCHOR_MAX_AGE_MS,
      dwellMs: 9_000,
      contextSwitched: false
    })
    expect(expiredEval.shouldPass).toBe(true)
    expect(expiredEval.metrics.localChangeLevel).toBe('anchor_refresh')

    // Session switch isolates cache completely
    expect(cache.get('sess-2')).toBeNull()
    cache.clear()
    expect(cache.get('sess-1')).toBeNull()
  })

  it('stays well under P95 <= 45ms latency and <= 30MB RSS delta across 100 local diff iterations', () => {
    const width = 128
    const height = 72
    const prevBgra = makeBgraFrame(width, height, (x, y) => [x, y, (x + y) & 0xff])
    const currBgra = makeBgraFrame(width, height, (x, y) => [x, (y + 3) & 0xff, (x + y) & 0xff])
    const prevLuma = bgraToLuma(prevBgra, width, height)
    const prevHash = computeDhash256FromLuma(prevLuma, width, height)

    const rssBefore = process.memoryUsage().rss
    const durationsMs: number[] = []
    for (let i = 0; i < 100; i += 1) {
      const start = performance.now()
      const currLuma = bgraToLuma(currBgra, width, height)
      const currHash = computeDhash256FromLuma(currLuma, width, height)
      dhashSimilarity(prevHash, currHash)
      computeGridBlockDiff(prevLuma, currLuma, width, height)
      durationsMs.push(performance.now() - start)
    }
    const rssDeltaBytes = process.memoryUsage().rss - rssBefore
    durationsMs.sort((a, b) => a - b)
    const p95 = durationsMs[Math.floor(durationsMs.length * 0.95)]

    expect(p95).toBeLessThanOrEqual(45)
    expect(rssDeltaBytes).toBeLessThanOrEqual(30 * 1024 * 1024)
  })
})
