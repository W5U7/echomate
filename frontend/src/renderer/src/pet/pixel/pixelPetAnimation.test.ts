import { describe, expect, it } from 'vitest'

import { LIVE2D_ACTIVITIES, LIVE2D_EMOTIONS } from '@shared/live2dModelContract'
import { PIXEL_PET_STYLES } from '@shared/petRendererContract'

import {
  PIXEL_PET_BLINK_CYCLE_MS,
  PIXEL_PET_LIP_SYNC_WINDOW_MS,
  advanceLipSyncWindow,
  resolvePixelPetFramePlan
} from './pixelPetAnimation'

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

  it('renders lightweight observing thought_1 VFX and pet_reaction micro-actions during idle', () => {
    const observingPlan = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 120,
      lipSyncRemainingMs: 0,
      observing: true
    })
    expect(observingPlan.primaryVfx).toBe('thought_1')
    expect(observingPlan.eyeStyle).toBe('glance-up')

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
})
