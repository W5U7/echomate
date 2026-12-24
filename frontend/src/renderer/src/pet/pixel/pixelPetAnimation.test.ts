import { describe, expect, it } from 'vitest'

import { LIVE2D_ACTIVITIES, LIVE2D_EMOTIONS } from '@shared/live2dModelContract'
import { PIXEL_PET_STYLES } from '@shared/petRendererContract'

import {
  PIXEL_PET_BLINK_CYCLE_MS,
  PIXEL_PET_LIP_SYNC_WINDOW_MS,
  advanceLipSyncWindow,
  computeVisualSignature,
  resolvePixelPetFramePlan
} from './pixelPetAnimation'
import { SpeciesStateMachine } from './speciesStateMachine'
import { applyIdleOverlayToPlan } from './PixelPetRendererAdapter'

describe('pixelPetAnimation', () => {
  it('covers all 60 (style x emotion x activity) states with valid distinct plans', () => {
    const signaturesByStyle = new Map<string, Set<string>>()
    let totalStates = 0

    for (const style of PIXEL_PET_STYLES) {
      const styleSignatures = new Set<string>()
      signaturesByStyle.set(style, styleSignatures)

      for (const emotion of LIVE2D_EMOTIONS) {
        for (const activity of LIVE2D_ACTIVITIES) {
          totalStates += 1
          const plan = resolvePixelPetFramePlan({
            style,
            emotion,
            activity,
            elapsedMs: 220,
            lipSyncRemainingMs: activity === 'talking' ? 240 : 0
          })

          expect(plan.style).toBe(style)
          expect(plan.emotion).toBe(emotion)
          expect(plan.activity).toBe(activity)
          expect(plan.bodyFrame.length).toBeGreaterThan(0)
          expect(plan.visualSignature.length).toBeGreaterThan(0)

          if (activity === 'error') {
            expect(plan.primaryVfx).toBe('error_bang')
          } else if (activity === 'thinking') {
            expect(plan.primaryVfx).toMatch(/^thought_[123]$/)
          }

          styleSignatures.add(`${emotion}:${activity}:${plan.visualSignature}`)
        }
      }
      expect(styleSignatures.size).toBe(20)
    }

    expect(totalStates).toBe(60)
  })

  it('enforces error > talking > thinking > idle precedence and preserves emotion cues', () => {
    const angryError = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'angry',
      activity: 'error',
      elapsedMs: 0,
      lipSyncRemainingMs: 300
    })
    const sadError = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'sad',
      activity: 'error',
      elapsedMs: 0,
      lipSyncRemainingMs: 300
    })

    expect(angryError.primaryVfx).toBe('error_bang')
    expect(angryError.secondaryVfx).toBe('angry_vein')
    expect(angryError.dangerTint).toBe(true)
    expect(sadError.primaryVfx).toBe('error_bang')
    expect(sadError.secondaryVfx).toBe('sad_tear')
    expect(angryError.visualSignature).not.toBe(sadError.visualSignature)
  })

  it('cycles talking mouth frames during active talkingSignal lip-sync window', () => {
    const start = advanceLipSyncWindow(0, 1, 0, 16, 'talking')
    expect(start.sequence).toBe(1)
    expect(start.remainingMs).toBe(PIXEL_PET_LIP_SYNC_WINDOW_MS)

    const mouths = new Set<string>()
    for (const t of [0, 110, 220, 330]) {
      const plan = resolvePixelPetFramePlan({
        style: 'dog',
        emotion: 'happy',
        activity: 'talking',
        elapsedMs: t,
        lipSyncRemainingMs: start.remainingMs - t
      })
      mouths.add(plan.mouthStyle)
    }
    expect(mouths.has('talk-closed')).toBe(true)
    expect(mouths.has('talk-half')).toBe(true)
    expect(mouths.has('talk-open')).toBe(true)

    const expired = advanceLipSyncWindow(1, 1, 100, 150, 'talking')
    expect(expired.remainingMs).toBe(0)

    const resetOnIdle = advanceLipSyncWindow(1, 2, 300, 16, 'idle')
    expect(resetOnIdle.remainingMs).toBe(0)
  })

  it('triggers natural blink frame during calm idle and animates slime wobble', () => {
    const blinkPlan = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: PIXEL_PET_BLINK_CYCLE_MS - 40,
      lipSyncRemainingMs: 0
    })
    expect(blinkPlan.eyeStyle).toBe('blink')

    const slime0 = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const slime1 = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 360,
      lipSyncRemainingMs: 0
    })
    expect(slime0.bodyFrame).toBe('normal_0')
    expect(slime1.bodyFrame).toBe('normal_1')
  })

  it('renders lightweight pet_reaction micro-actions during idle', () => {
    const cheerPlan = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0,
      microAction: 'cheer'
    })
    expect(cheerPlan.primaryVfx).toBe('happy_sparkle')
    expect(cheerPlan.bodyOffsetY).toBe(-3)

    const peekPlan = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0,
      microAction: 'peek'
    })
    expect(peekPlan.bodyOffsetX).toBe(1)
    expect(peekPlan.eyeStyle).toBe('glance-up')

    const nodPlan = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0,
      microAction: 'nod'
    })
    expect(nodPlan.bodyOffsetY).toBe(1)
    expect(nodPlan.primaryVfx).toBe('happy_sparkle')

    const sighPlan = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0,
      microAction: 'sigh'
    })
    expect(sighPlan.bodyOffsetY).toBe(1)
    expect(sighPlan.primaryVfx).toBe('disappointed_sweat')
  })

  it('recomputes visualSignature after applyIdleOverlayToPlan instead of freezing basePlan getter', () => {
    const dogMachine = new SpeciesStateMachine('dog', { rng: () => 0.5 })
    const basePlan = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })

    // Headpat suppresses ambient VFX and overrides bodyFrame/eye/mouth
    dogMachine.handleInteraction({ type: 'headpat' })
    const headpatOverlay = dogMachine.tick({
      dtMs: 60,
      emotion: 'happy',
      activity: 'idle'
    })
    const overlaidHeadpat = applyIdleOverlayToPlan(basePlan, headpatOverlay)
    expect(overlaidHeadpat.primaryVfx).toBeNull()
    expect(overlaidHeadpat.bodyFrame).toBe('happy_0')
    expect(overlaidHeadpat.mouthStyle).toBe('dog-pant')
    expect(overlaidHeadpat.visualSignature).toBe(computeVisualSignature(overlaidHeadpat))
    expect(overlaidHeadpat.visualSignature).not.toBe(basePlan.visualSignature)

    // Poke angry on cat changes bodyFrame, eyes, brows, mouth -> signature must reflect new values
    const catBase = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const catMachine = new SpeciesStateMachine('cat', { rng: () => 0.5 })
    catMachine.handleInteraction({ type: 'poke', comboCount: 2 })
    const angryOverlay = catMachine.tick({
      dtMs: 60,
      emotion: 'calm',
      activity: 'idle'
    })
    const overlaidAngry = applyIdleOverlayToPlan(catBase, angryOverlay)
    expect(overlaidAngry.bodyFrame).toBe('angry')
    expect(overlaidAngry.mouthStyle).toBe('fang')
    expect(overlaidAngry.visualSignature).toBe(computeVisualSignature(overlaidAngry))
    expect(overlaidAngry.visualSignature).not.toBe(catBase.visualSignature)

    // Physical drag overrides talking activity and updates visualSignature
    const talkingBase = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'happy',
      activity: 'talking',
      elapsedMs: 0,
      lipSyncRemainingMs: 300
    })
    const slimeMachine = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    slimeMachine.handleInteraction({ type: 'drag-start' })
    const dragOverlay = slimeMachine.tick({
      dtMs: 40,
      emotion: 'happy',
      activity: 'talking'
    })
    const overlaidDrag = applyIdleOverlayToPlan(talkingBase, dragOverlay)
    expect(overlaidDrag.eyeStyle).toBe('error-wide')
    expect(overlaidDrag.mouthStyle).toBe('slime-o-jelly')
    expect(overlaidDrag.primaryVfx).toBeNull()
    expect(overlaidDrag.visualSignature).toBe(computeVisualSignature(overlaidDrag))
  })

  it('supports continuousLipSync with >=50% active mouth ratio and emotion-differentiated cadences', () => {
    const sampleMouths = (
      emotion: (typeof LIVE2D_EMOTIONS)[number],
      continuousLipSync: boolean
    ): string[] => {
      const results: string[] = []
      for (let t = 0; t < 2000; t += 20) {
        const plan = resolvePixelPetFramePlan({
          style: 'cat',
          emotion,
          activity: 'talking',
          elapsedMs: t,
          lipSyncRemainingMs: 0,
          continuousLipSync
        })
        results.push(plan.mouthStyle)
      }
      return results
    }

    for (const emotion of LIVE2D_EMOTIONS) {
      const continuousSamples = sampleMouths(emotion, true)
      const activeRatio =
        continuousSamples.filter((mouth) => mouth !== 'talk-closed').length /
        continuousSamples.length
      expect(activeRatio, `continuousLipSync active ratio for ${emotion}`).toBeGreaterThanOrEqual(
        0.5
      )
    }

    // Emotion differentiation: sad/disappointed use subdued half-open cadence, angry uses angry-open, happy is wider than calm
    const sadSamples = sampleMouths('sad', true)
    const disappointedSamples = sampleMouths('disappointed', true)
    const angrySamples = sampleMouths('angry', true)
    const happySamples = sampleMouths('happy', true)
    const calmSamples = sampleMouths('calm', true)

    expect(sadSamples.includes('talk-open')).toBe(false)
    expect(sadSamples.includes('talk-angry-open')).toBe(false)
    expect(disappointedSamples.includes('talk-open')).toBe(false)
    expect(angrySamples.includes('talk-angry-open')).toBe(true)
    const happyOpenCount = happySamples.filter((m) => m === 'talk-open').length
    const calmOpenCount = calmSamples.filter((m) => m === 'talk-open').length
    expect(happyOpenCount).toBeGreaterThan(calmOpenCount)

    // Non-continuous desktop pause after lipSyncRemainingMs expires stays gently mostly closed
    const pausedSamples = sampleMouths('calm', false)
    const pausedActiveRatio =
      pausedSamples.filter((m) => m !== 'talk-closed').length / pausedSamples.length
    expect(pausedActiveRatio).toBeLessThan(0.3)
  })

  it('OPT-DOG-P1: uses native dog thinking bodyFrame instead of bypassing to special_0', () => {
    const dogThinking = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'calm',
      activity: 'thinking',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(dogThinking.bodyFrame).toBe('thinking')
    expect(dogThinking.primaryVfx).toBe('thought_1')
  })
})
