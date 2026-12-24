// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getPixelPetManifest } from '@renderer/assets/pixel-pets/pixelPetManifest'
import type { PetBubbleAnchor, PetRenderState } from '@renderer/pet/rendererContract'
import { isPointInHeadZone } from '@renderer/views/Live2DPet/composables/petPointerGestures'

import { computePixelPetLayout } from './pixelPetHitMask'
import { renderPixelPetToContext } from './pixelPetDraw'
import { PixelPetRendererAdapter, applyIdleOverlayToPlan } from './PixelPetRendererAdapter'
import { resolvePixelPetFramePlan } from './pixelPetAnimation'

function createBaseState(overrides: Partial<PetRenderState> = {}): PetRenderState {
  return {
    variant: 'pet',
    pixelStyle: 'cat',
    emotion: 'calm',
    activity: 'idle',
    talkingSequence: 0,
    microAction: null,
    reactionSequence: 0,
    characterKey: '1',
    powerPaused: false,
    ...overrides
  }
}

describe('PixelPetRendererAdapter (Phase 3 integration)', () => {
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    Object.defineProperty(host, 'clientWidth', { value: 360, configurable: true })
    Object.defineProperty(host, 'clientHeight', { value: 520, configurable: true })
    document.body.appendChild(host)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      imageSmoothingEnabled: false,
      fillStyle: '#000000',
      globalAlpha: 1,
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn()
    } as unknown as CanvasRenderingContext2D)
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 1)
    )
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })

  afterEach(() => {
    host.remove()
    vi.restoreAllMocks()
  })

  it('prevents pet_reaction companion emotion changes from triggering startled_wake during sleep', () => {
    const adapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const initial = createBaseState({ pixelStyle: 'cat', emotion: 'calm' })
    adapter.mount(host, initial)

    // Put cat into deep loaf nap
    adapter.getStateMachine().triggerBehavior('cat_loaf_nap')
    adapter.stepForTesting(50, 14)
    expect(adapter.getCurrentIdleState()).toBe('cat_loaf_nap')

    // SSE pet_reaction arrives with microAction='peek' AND emotion changing calm -> happy!
    adapter.updateState({
      ...initial,
      emotion: 'happy',
      microAction: 'peek',
      reactionSequence: 1
    })
    const peekPlan = adapter.stepForTesting(100, 14)
    expect(adapter.getCurrentIdleState()).toBe('cat_loaf_nap')
    expect(peekPlan?.bodyFrame).toBe('sleep')
    expect(peekPlan?.eyeStyle).toBe('glance-up')
    expect(peekPlan?.anatomyState).toContain('ears-twitch')

    // Reaction ends -> smoothly stays in low-power cat_loaf_nap without startling
    adapter.updateState({
      ...initial,
      emotion: 'happy',
      microAction: null,
      reactionSequence: 1
    })
    adapter.stepForTesting(100, 14)
    expect(adapter.getCurrentIdleState()).toBe('cat_loaf_nap')

    // Non-reaction manual emotion change or chat activity DOES wake the pet normally
    adapter.updateState({
      ...initial,
      emotion: 'sad',
      microAction: null,
      reactionSequence: 1
    })
    expect(adapter.getCurrentIdleState()).toBe('startled_wake')

    adapter.unmount()
  })

  it('preserves active microAction reaction VFX during headpat/poke while suppressing ambient VFX and suspended offsets', () => {
    // 1. With active microAction='cheer', headpat keeps happy_sparkle reaction badge but suppresses cheer -3px jump
    const cheerBase = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0,
      microAction: 'cheer'
    })
    expect(cheerBase.primaryVfx).toBe('happy_sparkle')
    expect(cheerBase.primaryVfxIsReaction).toBe(true)
    expect(cheerBase.bodyOffsetY).toBe(-3)

    const adapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    adapter.mount(host, createBaseState({ pixelStyle: 'cat', emotion: 'calm' }))
    adapter.handleInteraction({ type: 'headpat' })
    const headpatOverlay = adapter.getStateMachine().tick({
      dtMs: 40,
      emotion: 'calm',
      activity: 'idle'
    })
    const overlaid = applyIdleOverlayToPlan(cheerBase, headpatOverlay)
    expect(overlaid.primaryVfx).toBe('happy_sparkle')
    // Suspended cheer -3px jump must not leak onto headpat's +1px gentle squish
    expect(overlaid.bodyOffsetY).toBe(1)

    // 2. Without microAction, regular ambient happy_sparkle IS still suppressed during headpat
    const ambientHappy = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const overlaidAmbient = applyIdleOverlayToPlan(ambientHappy, headpatOverlay)
    expect(overlaidAmbient.primaryVfx).toBeNull()

    adapter.unmount()
  })

  it('instantiates a fresh FSM on pixelStyle switch and resets session affinity on same-style characterKey change', () => {
    const adapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const catChar1 = createBaseState({ pixelStyle: 'cat', characterKey: 'char-1' })
    adapter.mount(host, catChar1)
    const firstMachine = adapter.getStateMachine()

    // Irritate cat char-1 into cat_ignore_turnaway
    adapter.handleInteraction({ type: 'poke', comboCount: 2 })
    adapter.stepForTesting(1450, 14)
    expect(adapter.getCurrentIdleState()).toBe('cat_ignore_turnaway')
    expect(adapter.getStateMachine().getAffinitySnapshot().annoyance).toBeGreaterThan(0.2)

    // Switch to char-2 with SAME pixelStyle ('cat') -> same FSM instance, session affinity/anger cleared!
    adapter.updateState({ ...catChar1, characterKey: 'char-2' })
    expect(adapter.getStateMachine()).toBe(firstMachine)
    expect(adapter.getCurrentIdleState()).toBe('base_aloof')
    expect(adapter.getStateMachine().getAffinitySnapshot().annoyance).toBe(0)

    // Switch pixelStyle to 'slime' -> brand-new FSM instance for slime!
    adapter.updateState({ ...catChar1, pixelStyle: 'slime', characterKey: 'char-2' })
    expect(adapter.getStateMachine()).not.toBe(firstMachine)
    expect(adapter.getStateMachine().getStyle()).toBe('slime')
    expect(adapter.getCurrentIdleState()).toBe('base_jiggle')

    adapter.unmount()
  })

  it('forwards powerPaused > 5min into species gentle wake and preserves clock across visibilitychange', () => {
    let fakeNow = 50_000
    const adapter = new PixelPetRendererAdapter({
      rng: () => 0.5,
      now: () => fakeNow
    })
    const state = createBaseState({ pixelStyle: 'dog', powerPaused: false })
    adapter.mount(host, state)

    // System enters sleep/lock screen
    adapter.updateState({ ...state, powerPaused: true })
    expect(adapter.getStateMachine().isPowerPaused()).toBe(true)

    // Wake after 6 minutes -> dog gently yawns awake
    fakeNow += 6 * 60_000
    adapter.updateState({ ...state, powerPaused: false })
    expect(adapter.getStateMachine().isPowerPaused()).toBe(false)
    expect(adapter.getCurrentIdleState()).toBe('yawn')

    // Visibility hidden -> visible purges expired particles without resetting state
    adapter.handleInteraction({ type: 'headpat' })
    expect(adapter.getStateMachine().getParticles().length).toBeGreaterThan(0)
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    fakeNow += 20_000
    Object.defineProperty(document, 'hidden', { value: false, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(adapter.getStateMachine().getParticles().length).toBe(0)
    expect(adapter.getCurrentIdleState()).toBe('headpat_lean_in')

    adapter.unmount()
  })

  it('applies inverse transform in hitTest and throttles dynamic getBubbleAnchor updates (>1px top row delta)', () => {
    const adapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const anchorUpdates: PetBubbleAnchor[] = []
    adapter.setBubbleAnchorListener((anchor) => anchorUpdates.push(anchor))

    adapter.mount(host, createBaseState({ pixelStyle: 'slime' }))
    const layout = computePixelPetLayout(360, 520, 'pet')
    const normalAnchor = adapter.getBubbleAnchor()
    expect(normalAnchor.headTopPx).toBeGreaterThanOrEqual(56)
    expect(normalAnchor.maxBubbleBottomPx).toBe(Math.max(48, normalAnchor.headTopPx - 8))
    const initialCount = anchorUpdates.length
    expect(initialCount).toBeGreaterThanOrEqual(1)

    // Trigger slime_nap_puddle (sleep topRow=32, scaleY~0.72 -> transformed top row ~40, much lower than normal_0 row 20!)
    adapter.getStateMachine().triggerBehavior('slime_nap_puddle')
    adapter.stepForTesting(60, 14)
    const puddleAnchor = adapter.getBubbleAnchor()
    expect(puddleAnchor.headTopPx).toBeGreaterThan(normalAnchor.headTopPx + 40)
    expect(puddleAnchor.maxBubbleBottomPx).toBe(Math.max(48, puddleAnchor.headTopPx - 8))
    expect(anchorUpdates.length).toBeGreaterThan(initialCount)

    // Inverse-transform hitTest: row 22 (upper part of normal_0 slime) is now empty air above melted puddle!
    const centerX = layout.spriteLeftCss + 32 * layout.zoom
    const oldUpperY = layout.spriteTopCss + 24 * layout.zoom
    const meltedBodyY = layout.spriteTopCss + 50 * layout.zoom
    expect(adapter.hitTest(centerX, oldUpperY)).toBe(false)
    expect(adapter.hitTest(centerX, meltedBodyY)).toBe(true)

    // Sub-pixel gentle ooze in puddle (topRow delta <= 1) does NOT spam anchor notifications
    const countAfterPuddle = anchorUpdates.length
    adapter.stepForTesting(60, 14)
    expect(anchorUpdates.length).toBe(countAfterPuddle)

    // Sanity check manifest intact
    expect(getPixelPetManifest('slime').faceAnchor.crownY).toBe(20)
    adapter.unmount()
  })

  it('aligns transformed getInteractiveBounds, clears stale microAction after timeout, isolates ambient VFX, and resets same-style sleeping switches cleanly', () => {
    const adapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const initial = createBaseState({ pixelStyle: 'slime', emotion: 'calm', characterKey: 'c1' })
    adapter.mount(host, initial)

    const normalBounds = adapter.getInteractiveBounds()
    adapter.getStateMachine().triggerBehavior('slime_nap_puddle')
    adapter.stepForTesting(60, 14)
    const puddleBounds = adapter.getInteractiveBounds()
    // Melted puddle (scaleY ~ 0.72) must shrink interactive bounds top downward to match rendered pixels!
    expect(puddleBounds.top).toBeGreaterThan(normalBounds.top + 40)
    const centerX = (puddleBounds.left + puddleBounds.right) / 2
    // Point inside squished puddle's head/face zone hits head zone; point in empty air above puddle misses
    expect(
      isPointInHeadZone(
        centerX,
        puddleBounds.top + (puddleBounds.bottom - puddleBounds.top) * 0.5,
        puddleBounds,
        'slime'
      )
    ).toBe(true)
    expect(isPointInHeadZone(centerX, normalBounds.top + 20, puddleBounds, 'slime')).toBe(false)

    // 2. Stale microAction ('cheer') after MAX_MICRO_REACTION_MS timeout must NOT leak -3px jump onto base_*
    adapter.updateState({
      ...initial,
      emotion: 'calm',
      microAction: 'cheer',
      reactionSequence: 1
    })
    expect(adapter.getCurrentIdleState()).toBe('micro_reaction')
    const afterTimeoutPlan = adapter.stepForTesting(4100, 14)
    expect(adapter.getCurrentIdleState()).toBe('base_jiggle')
    expect(afterTimeoutPlan?.bodyOffsetY).toBe(0)
    expect(afterTimeoutPlan?.primaryVfx).toBeNull()

    // 3. Suspended 'cheer' during headpat keeps reaction VFX badge & resumes species micro_reaction once headpat ends
    adapter.handleInteraction({ type: 'headpat' })
    adapter.updateState({
      ...initial,
      emotion: 'calm',
      microAction: 'cheer',
      reactionSequence: 2
    })
    expect(adapter.getCurrentIdleState()).toBe('headpat_ripple')
    const duringPat = adapter.stepForTesting(100, 14)
    expect(duringPat?.primaryVfx).toBe('happy_sparkle')
    expect(duringPat?.bodyOffsetY).toBe(1)
    const afterPat = adapter.stepForTesting(1400, 14)
    expect(adapter.getCurrentIdleState()).toBe('micro_reaction')
    expect(afterPat?.primaryVfx).toBe('happy_sparkle')

    // 4. Ambient emotion VFX ('sad_tear' + nod, 'happy_sparkle' + sigh) must NOT bypass suppressAmbientVfx during headpat
    const sadNodBase = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'sad',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0,
      microAction: 'nod'
    })
    expect(sadNodBase.primaryVfx).toBe('sad_tear')
    expect(sadNodBase.primaryVfxIsReaction).toBeUndefined()

    const happySighBase = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0,
      microAction: 'sigh'
    })
    expect(happySighBase.primaryVfx).toBe('happy_sparkle')
    expect(happySighBase.primaryVfxIsReaction).toBeUndefined()

    // 5. Same-style character switch from sleeping cat (reactionSequence=1 -> 0, emotion calm -> sad) resets cleanly to base without startled_wake!
    const catAdapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const catChar1 = createBaseState({
      pixelStyle: 'cat',
      emotion: 'calm',
      characterKey: '10',
      reactionSequence: 1
    })
    catAdapter.mount(host, catChar1)
    catAdapter.getStateMachine().triggerBehavior('cat_loaf_nap')
    catAdapter.stepForTesting(50, 14)
    expect(catAdapter.getCurrentIdleState()).toBe('cat_loaf_nap')

    catAdapter.updateState({
      ...catChar1,
      characterKey: '11',
      emotion: 'sad',
      microAction: null,
      reactionSequence: 0
    })
    expect(catAdapter.getCurrentIdleState()).toBe('base_aloof')

    // 6. reactionEnded accompanied by non-reaction emotion change wakes sleeping pet cleanly
    catAdapter.getStateMachine().triggerBehavior('cat_loaf_nap')
    catAdapter.updateState({
      ...catChar1,
      characterKey: '11',
      emotion: 'happy',
      microAction: 'peek',
      reactionSequence: 2
    })
    expect(catAdapter.getCurrentIdleState()).toBe('cat_loaf_nap')
    catAdapter.updateState({
      ...catChar1,
      characterKey: '11',
      emotion: 'sad',
      microAction: null,
      reactionSequence: 2
    })
    expect(catAdapter.getCurrentIdleState()).toBe('startled_wake')

    adapter.unmount()
    catAdapter.unmount()
  })

  it('keeps continuous lip-sync active in preview variant, cues happy zoomies/split on emotion sync, and returns structured interaction outcomes', () => {
    // 1. Preview continuous lip-sync stays active well past the 420ms single-chunk window
    const previewAdapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    previewAdapter.mount(
      host,
      createBaseState({
        variant: 'preview',
        pixelStyle: 'dog',
        emotion: 'happy',
        activity: 'talking',
        talkingSequence: 1
      })
    )
    previewAdapter.stepForTesting(600, 14) // past 420ms lip-sync window
    let nonClosed = 0
    for (let i = 0; i < 16; i += 1) {
      const plan = previewAdapter.stepForTesting(55, 14)
      if (plan && plan.mouthStyle !== 'talk-closed') nonClosed += 1
    }
    expect(nonClosed / 16).toBeGreaterThanOrEqual(0.5)
    previewAdapter.unmount()

    // 2. Dog cross-channel happy emotion sync promptly unlocks dog_spin_zoomies & reports poke_play_bow vs poke_flustered outcomes
    const dogAdapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const dogBase = createBaseState({ pixelStyle: 'dog', emotion: 'calm', emotionSyncSequence: 0 })
    dogAdapter.mount(host, dogBase)

    const playBowOutcome = dogAdapter.handleInteraction({ type: 'poke', comboCount: 2 })
    expect(playBowOutcome).toEqual({
      handled: true,
      style: 'dog',
      resultingState: 'poke_play_bow',
      sentiment: 'positive'
    })
    const flusteredOutcome = dogAdapter.handleInteraction({ type: 'poke', comboCount: 4 })
    expect(flusteredOutcome).toEqual({
      handled: true,
      style: 'dog',
      resultingState: 'poke_flustered',
      sentiment: 'negative'
    })
    dogAdapter.stepForTesting(2000, 14)
    expect(dogAdapter.getCurrentIdleState()).toBe('base_eager')

    dogAdapter.updateState({
      ...dogBase,
      emotion: 'happy',
      emotionSyncSequence: 1
    })
    dogAdapter.stepForTesting(350, 14)
    expect(dogAdapter.getCurrentIdleState()).toBe('dog_spin_zoomies')
    dogAdapter.unmount()

    // 3. Slime cross-channel happy emotion sync promptly unlocks slime_bubble_split_preview
    const slimeAdapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const slimeBase = createBaseState({
      pixelStyle: 'slime',
      emotion: 'calm',
      emotionSyncSequence: 0
    })
    slimeAdapter.mount(host, slimeBase)
    slimeAdapter.updateState({
      ...slimeBase,
      emotion: 'happy',
      emotionSyncSequence: 1
    })
    slimeAdapter.stepForTesting(350, 14)
    expect(slimeAdapter.getCurrentIdleState()).toBe('slime_bubble_split_preview')

    // 4. Slime rapid pokes (poke_pancake_burst) are stress-relief neutral, NEVER negative anger
    const slimeBurstOutcome = slimeAdapter.handleInteraction({ type: 'poke', comboCount: 4 })
    expect(slimeBurstOutcome).toEqual({
      handled: true,
      style: 'slime',
      resultingState: 'poke_pancake_burst',
      sentiment: 'neutral'
    })
    slimeAdapter.unmount()

    // 5. Happy proactive reply_done carrying BOTH microAction ('nod') AND emotionSyncSequence still cues split preview right after micro_reaction ends
    const slimeMicroAdapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const slimeMicroBase = createBaseState({
      pixelStyle: 'slime',
      emotion: 'calm',
      emotionSyncSequence: 0,
      microAction: null,
      reactionSequence: 0
    })
    slimeMicroAdapter.mount(host, slimeMicroBase)
    expect(slimeMicroAdapter.getCurrentIdleState()).toBe('base_jiggle')

    slimeMicroAdapter.updateState({
      ...slimeMicroBase,
      emotion: 'happy',
      emotionSyncSequence: 1,
      microAction: 'nod',
      reactionSequence: 1
    })
    expect(slimeMicroAdapter.getCurrentIdleState()).toBe('micro_reaction')

    // Clear micro_action after 1800ms decay -> cues slime_bubble_split_preview promptly (not waiting 10-22s!)
    slimeMicroAdapter.updateState({
      ...slimeMicroBase,
      emotion: 'happy',
      emotionSyncSequence: 1,
      microAction: null,
      reactionSequence: 1
    })
    slimeMicroAdapter.stepForTesting(350, 14)
    expect(slimeMicroAdapter.getCurrentIdleState()).toBe('slime_bubble_split_preview')
    slimeMicroAdapter.unmount()
  })

  it('OPT-SH-P3: resolves inverse-transformed 4-region hit zones accurately on mounted adapter', () => {
    const adapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    adapter.mount(host, createBaseState({ pixelStyle: 'cat' }))
    const layout = computePixelPetLayout(360, 520, 'pet')
    const clientAt = (gx: number, gy: number): [number, number] => [
      layout.spriteLeftCss + (gx + 0.5) * layout.zoom,
      layout.spriteTopCss + (gy + 0.5) * layout.zoom
    ]

    expect(adapter.resolveHitZone(...clientAt(20, 14))).toBe('crown_ear')
    expect(adapter.resolveHitZone(...clientAt(32, 32))).toBe('head_cheek')
    expect(adapter.resolveHitZone(...clientAt(32, 50))).toBe('belly')
    expect(adapter.resolveHitZone(...clientAt(54, 42))).toBe('tail_rear')
    expect(adapter.resolveHitZone(2, 2)).toBeNull()

    // Clicking an ambient VFX badge outside the dilated body mask (x=62, y=10) still hits the pet window,
    // but must return null from resolveHitZone so it never mis-triggers tail-hiss escalation
    adapter.updateState(createBaseState({ pixelStyle: 'cat', emotion: 'happy' }))
    expect(adapter.hitTest(...clientAt(62, 10))).toBe(true)
    expect(adapter.resolveHitZone(...clientAt(62, 10))).toBeNull()

    // Slime crown tap resolution
    adapter.updateState(createBaseState({ pixelStyle: 'slime' }))
    expect(adapter.resolveHitZone(...clientAt(32, 24))).toBe('crown_ear')
    expect(adapter.resolveHitZone(...clientAt(32, 42))).toBe('head_cheek')
    adapter.unmount()
  })

  it('OPT-SH-P1: uses integer-aligned 64x64 offscreen composite blit without fractional ctx.scale at high zoom >= 3', () => {
    const manifest = getPixelPetManifest('slime')
    const plan = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const fakeSheet = {
      complete: true,
      naturalWidth: 832,
      naturalHeight: 64
    } as unknown as HTMLImageElement
    const dangerScratch = document.createElement('canvas')
    dangerScratch.width = 64
    dangerScratch.height = 64

    const mainDrawCalls: unknown[][] = []
    const mainScaleSpy = vi.fn()
    const mainCtx = {
      imageSmoothingEnabled: true,
      fillStyle: '#000000',
      globalAlpha: 1,
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      drawImage: (...args: unknown[]) => {
        mainDrawCalls.push(args)
      },
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: mainScaleSpy
    } as unknown as CanvasRenderingContext2D

    renderPixelPetToContext(mainCtx, {
      manifest,
      plan,
      destX: 16,
      destY: 24,
      scale: 4,
      spriteSheet: fakeSheet,
      vfxSheet: null,
      scaleX: 1.08,
      scaleY: 0.84,
      scratchCanvas: dangerScratch
    })

    // Zero floating-point ctx.scale on main context; single integer-aligned blit from 64x64 composite canvas
    expect(mainScaleSpy).not.toHaveBeenCalled()
    expect(mainCtx.imageSmoothingEnabled).toBe(false)
    expect(mainDrawCalls.length).toBe(1)
    const [srcCanvas, sx, sy, sw, sh, dx, dy, dw, dh] = mainDrawCalls[0]
    expect(srcCanvas).toBeInstanceOf(HTMLCanvasElement)
    expect(srcCanvas).not.toBe(dangerScratch)
    expect([sx, sy, sw, sh]).toEqual([0, 0, 64, 64])
    expect(Number.isInteger(dx)).toBe(true)
    expect(Number.isInteger(dy)).toBe(true)
    expect(Number.isInteger(dw)).toBe(true)
    expect(Number.isInteger(dh)).toBe(true)
    expect(dw as number).toBeGreaterThan(256)
    expect(dh as number).toBeLessThan(256)
  })

  it('preserves OS-level desktopPerchSurface and desktopWorkRhythm across same-style character switches without re-firing stale stretch cues', () => {
    const adapter = new PixelPetRendererAdapter({ rng: () => 0.5 })
    const rhythm = {
      enabled: true,
      state: 'focused' as const,
      idleSeconds: 2,
      continuousActiveMinutes: 60,
      windowSwitchesPerMin: 0.2,
      sedentaryReminderDue: true
    }
    const baseState = createBaseState({
      pixelStyle: 'cat',
      characterKey: 'char-1',
      desktopPerchSurface: 'window-top',
      desktopWorkRhythm: rhythm
    })
    adapter.mount(host, baseState)
    expect(adapter.getStateMachine().getDesktopPerchSurface()).toBe('window-top')
    expect(adapter.getStateMachine().getDesktopWorkRhythm()?.state).toBe('focused')
    // Initial mount suppresses one-shot sedentary cue
    expect(adapter.getCurrentIdleState()).toBe('base_aloof')

    // Switch to another cat character with identical OS perch & work rhythm props
    adapter.updateState({
      ...baseState,
      characterKey: 'char-2'
    })
    expect(adapter.getStateMachine().getDesktopPerchSurface()).toBe('window-top')
    expect(adapter.getStateMachine().getDesktopWorkRhythm()?.state).toBe('focused')
    expect(adapter.getCurrentIdleState()).toBe('base_aloof')

    adapter.unmount()
  })

  it('Phase 3 Bug 4: preserves welcome wake state across synchronous updateState render when idle->active wakes a sleeping happy pet', () => {
    const adapter = new PixelPetRendererAdapter({
      rng: () => 0.5,
      dozeAfterMs: 10_000,
      napAfterMs: 20_000
    })
    const idleRhythm = {
      enabled: true,
      state: 'idle' as const,
      idleSeconds: 180,
      continuousActiveMinutes: 0,
      windowSwitchesPerMin: 0,
      sedentaryReminderDue: false
    }
    const baseState = createBaseState({
      pixelStyle: 'dog',
      emotion: 'calm',
      desktopWorkRhythm: idleRhythm
    })
    adapter.mount(host, baseState)
    adapter.stepForTesting(12_000, 14)
    expect(adapter.getCurrentIdleState()).toBe('dozing')

    // Companion emotion turns happy via background pet_reaction ('none') while sleeping
    const happySleepingState = {
      ...baseState,
      emotion: 'happy' as const,
      microAction: 'none',
      reactionSequence: 1
    }
    adapter.updateState(happySleepingState)
    expect(adapter.getCurrentIdleState()).toBe('dozing')

    // User returns (idle -> active): updateState calls renderCurrentFrame(0) synchronously;
    // dog_happy_panting MUST remain active instead of being aborted on frame 0!
    adapter.updateState({
      ...happySleepingState,
      desktopWorkRhythm: {
        enabled: true,
        state: 'active',
        idleSeconds: 0,
        continuousActiveMinutes: 0,
        windowSwitchesPerMin: 1,
        sedentaryReminderDue: false
      }
    })
    expect(adapter.getCurrentIdleState()).toBe('dog_happy_panting')

    adapter.stepForTesting(400, 14)
    expect(adapter.getCurrentIdleState()).toBe('dog_happy_panting')

    adapter.stepForTesting(3200, 14)
    expect(adapter.getCurrentIdleState()).toBe('base_eager')

    adapter.unmount()
  })
})
