import type {
  CaptureAndDiffOptions,
  CaptureAndDiffResult,
  CapturedRawFrame,
  ScreenCaptureSkipReason
} from '../../shared/electronIpcContract'
import type { MainScreenObservationCaptureSettings } from '../persistence/screenObservationSettingsRepository'
import type { CaptureAvailabilityMonitor } from './captureAvailability'
import {
  desktopCaptureSourceMatchesWindowHandle,
  type DisplayScaleLookup,
  type ForegroundWindowMetadata
} from './foregroundWindow'
import {
  evaluateFrameAgainstAnchor,
  extractLocalDiffFeaturesFromBgra,
  MemoryAnchorRingCache,
  WindowDwellTracker,
  type LocalDiffFeatures
} from './localScreenDiff'
import { evaluateTier1CaptureGate, resolveCaptureDecision } from './resolveCaptureDecision'
import {
  resolveCaptureThumbnailSizeFromBounds,
  resolveDiffThumbnailSize
} from './resolveThumbnailSize'
import type {
  ScreenCaptureDesktopCapturerPort,
  ScreenCaptureSource,
  ScreenCaptureThumbnail
} from './screenCapturePorts'

export type CaptureAndDiffSettingsContext = {
  settings: MainScreenObservationCaptureSettings
  observationSessionId: string
}

export type CaptureAndDiffDependencies = {
  desktopCapturer: ScreenCaptureDesktopCapturerPort
  getCaptureContext: () => CaptureAndDiffSettingsContext
  getSelfSourceIds: () => readonly string[]
  getForegroundWindowMetadata: (options?: {
    allowScreenRecordingMetadata?: boolean
  }) => Promise<ForegroundWindowMetadata | null>
  availabilityMonitor: CaptureAvailabilityMonitor
  displayLookup?: DisplayScaleLookup | null
  dwellTracker?: WindowDwellTracker
  anchorCache?: MemoryAnchorRingCache
  platform?: NodeJS.Platform
  now?: () => number
}

export async function captureAndDiff(
  dependencies: CaptureAndDiffDependencies,
  options: CaptureAndDiffOptions = {}
): Promise<CaptureAndDiffResult> {
  const now = dependencies.now ?? (() => Date.now())
  const nowMs = now()
  const platform = dependencies.platform ?? process.platform
  const dwellTracker = dependencies.dwellTracker ?? new WindowDwellTracker()
  const anchorCache = dependencies.anchorCache ?? new MemoryAnchorRingCache()

  const context = dependencies.getCaptureContext()
  const { settings } = context
  const selfSourceIds = dependencies.getSelfSourceIds()

  // Tier-1 Step 1: OS permission, powerMonitor lock/suspend/idle, and 180s chat active suppression
  // Must short-circuit with ZERO desktopCapturer calls.
  const availability = dependencies.availabilityMonitor.checkAvailability({
    nowMs,
    lastChatActivityAtMs: options.lastChatActivityAtMs,
    idlePauseSeconds: settings.idlePauseSeconds
  })
  if (!availability.available) {
    return {
      kind: 'skipped',
      reason: availability.reason,
      fallbackToTextNudge: false
    }
  }

  // Tier-1 Step 2: Resolve foreground window metadata via get-windows (no pixels captured)
  let foreground: ForegroundWindowMetadata | null = null
  let dwellMs = settings.dwellThresholdMs
  let contextSwitched = false

  if (settings.mode === 'follow_foreground') {
    const permission = dependencies.availabilityMonitor.getPermissionStatus()
    try {
      foreground = await dependencies.getForegroundWindowMetadata({
        allowScreenRecordingMetadata: platform === 'darwin' && permission.granted
      })
    } catch {
      foreground = null
    }

    if (foreground) {
      const dwell = dwellTracker.observe(foreground.handle, nowMs)
      dwellMs = dwell.dwellMs
      contextSwitched = dwell.contextSwitched
    } else {
      dwellTracker.reset()
      dwellMs = 0
    }
  }

  const tier1 = evaluateTier1CaptureGate({
    mode: settings.mode,
    foregroundScope: settings.foregroundScope,
    pinnedSourceId: settings.pinnedSourceId,
    pinnedAppHint: settings.pinnedAppHint,
    allowlist: settings.allowlist,
    allowlistRules: settings.allowlistRules,
    denylistPatterns: settings.denylistPatterns,
    selfSourceIds,
    foregroundWindow: foreground,
    dwellMs,
    dwellThresholdMs: settings.dwellThresholdMs,
    platform
  })
  if (tier1.kind === 'skip') {
    return {
      kind: 'skipped',
      reason: tier1.reason,
      fallbackToTextNudge: tier1.fallbackToTextNudge
    }
  }

  if (captureContextChanged(context, dependencies.getCaptureContext())) {
    anchorCache.clear()
    return {
      kind: 'skipped',
      reason: 'capture_settings_changed',
      fallbackToTextNudge: false
    }
  }

  // Tier-2: Single desktopCapturer.getSources() call sized to <= 1280x720 preserving window aspect ratio
  const thumbnailSize = resolveCaptureThumbnailSizeFromBounds(
    foreground?.bounds,
    dependencies.displayLookup
  )
  const sources = await dependencies.desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize,
    fetchWindowIcons: false
  })

  if (captureContextChanged(context, dependencies.getCaptureContext())) {
    anchorCache.clear()
    return {
      kind: 'skipped',
      reason: 'capture_settings_changed',
      fallbackToTextNudge: false
    }
  }

  const windows = sources.map((source) => {
    const isActive =
      foreground !== null &&
      desktopCaptureSourceMatchesWindowHandle(source.id, foreground.handle, platform)
    return {
      id: source.id,
      hasUsableThumbnail: !source.thumbnail.isEmpty(),
      isActive,
      title: isActive && foreground?.title ? foreground.title : source.name,
      appName: isActive ? foreground?.appName : undefined,
      processPath: isActive ? foreground?.processPath : undefined
    }
  })

  const decision = resolveCaptureDecision({
    mode: settings.mode,
    foregroundScope: settings.foregroundScope,
    pinnedSourceId: settings.pinnedSourceId,
    allowlist: settings.allowlist,
    allowlistRules: settings.allowlistRules,
    denylistPatterns: settings.denylistPatterns,
    windows,
    selfSourceIds
  })
  if (decision.kind === 'skip') {
    return {
      kind: 'skipped',
      reason: decision.reason,
      fallbackToTextNudge: shouldFallbackToTextNudge(decision.reason)
    }
  }

  const source = sources.find((candidate) => candidate.id === decision.sourceId)
  if (!source || source.thumbnail.isEmpty()) {
    return {
      kind: 'skipped',
      reason: 'target_window_unavailable',
      fallbackToTextNudge: false
    }
  }

  const features = extractDiffFeaturesFromThumbnail(source.thumbnail)
  const existingAnchor = anchorCache.get(context.observationSessionId)
  const effectiveContextSwitched =
    contextSwitched || (existingAnchor !== null && existingAnchor.sourceKey !== decision.sourceId)
  const diffEvaluation = evaluateFrameAgainstAnchor({
    current: features,
    anchor: existingAnchor,
    nowMs,
    dwellMs,
    contextSwitched: effectiveContextSwitched
  })

  if (!diffEvaluation.shouldPass) {
    anchorCache.incrementSuppressed(context.observationSessionId)
    return {
      kind: 'skipped',
      reason: 'unchanged_frame',
      fallbackToTextNudge: false
    }
  }

  const capturedAt = new Date(nowMs).toISOString()
  const currentFrame = buildCapturedFrame(source.thumbnail, capturedAt, CURRENT_JPEG_BUDGET_BYTES)
  const previousAnchorFrame = existingAnchor?.frame ?? null

  // Stage anchor in RAM; promote to committed anchor only after backend accepts upload
  anchorCache.stagePending(context.observationSessionId, {
    sourceKey: decision.sourceId,
    foregroundHandle: foreground?.handle ?? null,
    features,
    frame: buildAnchorCapturedFrame(source, currentFrame, capturedAt),
    createdAtMs: nowMs,
    suppressedCount: 0
  })

  return {
    kind: 'ready',
    captureSessionId: context.observationSessionId,
    sourceName: foreground?.title || source.name,
    appName: foreground?.appName || source.name,
    currentFrame,
    anchorFrame: previousAnchorFrame,
    diffMetrics: diffEvaluation.metrics
  }
}

function extractDiffFeaturesFromThumbnail(thumbnail: ScreenCaptureThumbnail): LocalDiffFeatures {
  const originalSize = thumbnail.getSize()
  const diffSize = resolveDiffThumbnailSize(originalSize.width, originalSize.height)
  const resized = thumbnail.resize
    ? thumbnail.resize({ width: diffSize.width, height: diffSize.height, quality: 'good' })
    : thumbnail
  const actualSize = resized.getSize()
  if (!resized.toBitmap) {
    throw new Error('THUMBNAIL_BITMAP_UNAVAILABLE')
  }
  const bgra = toUint8Array(resized.toBitmap())
  return extractLocalDiffFeaturesFromBgra(bgra, actualSize.width, actualSize.height)
}

const CURRENT_JPEG_BUDGET_BYTES = 350 * 1024
const ANCHOR_JPEG_BUDGET_BYTES = 150 * 1024
const MAIN_JPEG_QUALITY_LADDER = [85, 72, 60] as const

function buildCapturedFrame(
  thumbnail: ScreenCaptureThumbnail,
  capturedAt: string,
  budgetBytes: number
): CapturedRawFrame {
  const size = thumbnail.getSize()
  if (thumbnail.toJPEG) {
    let smallest: Uint8Array | null = null
    for (const quality of MAIN_JPEG_QUALITY_LADDER) {
      const encoded = toUint8Array(thumbnail.toJPEG(quality))
      if (encoded.byteLength === 0) continue
      if (!smallest || encoded.byteLength < smallest.byteLength) {
        smallest = encoded
      }
      if (encoded.byteLength <= budgetBytes) {
        return {
          pixelFormat: 'jpeg',
          bytes: encoded,
          width: size.width,
          height: size.height,
          capturedAt
        }
      }
    }
    if (smallest) {
      return {
        pixelFormat: 'jpeg',
        bytes: smallest,
        width: size.width,
        height: size.height,
        capturedAt
      }
    }
  }
  if (!thumbnail.toPNG) {
    throw new Error('THUMBNAIL_PNG_UNAVAILABLE')
  }
  const bytes = toUint8Array(thumbnail.toPNG())
  return {
    pixelFormat: 'png',
    bytes,
    width: size.width,
    height: size.height,
    capturedAt
  }
}

function buildAnchorCapturedFrame(
  source: ScreenCaptureSource,
  currentFrame: CapturedRawFrame,
  capturedAt: string
): CapturedRawFrame {
  // Downscale memory anchor frame to <= 640x360 to keep anchor RAM & upload payload <= 150 KB
  if (!source.thumbnail.resize || (!source.thumbnail.toJPEG && !source.thumbnail.toPNG)) {
    return currentFrame
  }
  const size = source.thumbnail.getSize()
  const scale = Math.min(1, 640 / Math.max(1, size.width), 360 / Math.max(1, size.height))
  if (scale >= 1) {
    return currentFrame
  }
  const anchorThumb = source.thumbnail.resize({
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
    quality: 'good'
  })
  if (!anchorThumb.toJPEG && !anchorThumb.toPNG) {
    return currentFrame
  }
  return buildCapturedFrame(anchorThumb, capturedAt, ANCHOR_JPEG_BUDGET_BYTES)
}

function toUint8Array(value: Uint8Array): Uint8Array {
  return value instanceof Uint8Array && value.constructor === Uint8Array
    ? value
    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
}

function shouldFallbackToTextNudge(reason: ScreenCaptureSkipReason): boolean {
  return (
    reason === 'no_active_window' ||
    reason === 'active_window_not_allowed' ||
    reason === 'pinned_window_not_selected'
  )
}

function captureContextChanged(
  before: CaptureAndDiffSettingsContext,
  after: CaptureAndDiffSettingsContext
): boolean {
  return before.observationSessionId !== after.observationSessionId
}
