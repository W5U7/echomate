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

  it('eliminates cat-w mouth leakage on dog and slime across all emotions, activities, and microActions', () => {
    const microActions = [null, 'none', 'nod', 'peek', 'cheer', 'sigh'] as const

    for (const style of ['dog', 'slime'] as const) {
      for (const emotion of LIVE2D_EMOTIONS) {
        for (const activity of LIVE2D_ACTIVITIES) {
          for (const microAction of microActions) {
            for (const elapsedMs of [0, 110, 220, 330, 500]) {
              const plan = resolvePixelPetFramePlan({
                style,
                emotion,
                activity,
                elapsedMs,
                lipSyncRemainingMs: activity === 'talking' ? 240 : 0,
                microAction
              })
              expect(plan.mouthStyle).not.toBe('cat-w')
              expect(plan.visualSignature).toBe(computeVisualSignature(plan))
            }
          }
        }
      }
    }

    // Species-authentic calm & happy idle mouths
    expect(
      resolvePixelPetFramePlan({
        style: 'cat',
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      }).mouthStyle
    ).toBe('cat-w')
    expect(
      resolvePixelPetFramePlan({
        style: 'dog',
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      }).mouthStyle
    ).toBe('dog-smile')
    expect(
      resolvePixelPetFramePlan({
        style: 'dog',
        emotion: 'happy',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      }).mouthStyle
    ).toBe('dog-pant')
    expect(
      resolvePixelPetFramePlan({
        style: 'dog',
        emotion: 'sad',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      }).mouthStyle
    ).toBe('dog-muzzle-o')
    expect(
      resolvePixelPetFramePlan({
        style: 'slime',
        emotion: 'calm',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      }).mouthStyle
    ).toBe('slime-o-jelly')
    expect(
      resolvePixelPetFramePlan({
        style: 'slime',
        emotion: 'happy',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      }).mouthStyle
    ).toBe('slime-grin')
    expect(
      resolvePixelPetFramePlan({
        style: 'slime',
        emotion: 'disappointed',
        activity: 'idle',
        elapsedMs: 0,
        lipSyncRemainingMs: 0
      }).mouthStyle
    ).toBe('slime-wavy')

    // Matrix-aligned error & thinking species expressions
    const slimeCalmError = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'error',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(slimeCalmError.eyeStyle).toBe('error-wave')
    expect(slimeCalmError.mouthStyle).toBe('slime-wavy')

    const catHappyError = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'error',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(catHappyError.eyeStyle).toBe('error-wide')
    expect(catHappyError.mouthStyle).toBe('small-o')

    const catSadThinking = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'sad',
      activity: 'thinking',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(catSadThinking.mouthStyle).toBe('flat')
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
    expect(overlaidAngry.visualSignature).toContain('angry|angry|angry|fang')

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

  it('produces 100% distinct stripped-style visualSignatures across cat/dog/slime for all 20 (emotion x activity) states', () => {
    const stripStyle = (sig: string): string => sig.split('|').slice(1).join('|')

    for (const lipSyncRemainingMs of [0, 240]) {
      for (const emotion of LIVE2D_EMOTIONS) {
        for (const activity of LIVE2D_ACTIVITIES) {
          for (const elapsedMs of [0, 100, 220, 400, PIXEL_PET_BLINK_CYCLE_MS - 40]) {
            const stripped = PIXEL_PET_STYLES.map((style) =>
              stripStyle(
                resolvePixelPetFramePlan({
                  style,
                  emotion,
                  activity,
                  elapsedMs,
                  lipSyncRemainingMs: activity === 'talking' ? lipSyncRemainingMs : 0
                }).visualSignature
              )
            )
            expect(new Set(stripped).size).toBe(3)
          }
        }
      }
    }
  })

  it('applies species-specific talking, thinking, and error motion curves and anatomyState updates', () => {
    // Talking: cat stays composed (<=1px chin nod), dog bounces eagerly (-2px happy), slime squashes/stretches with mouth
    const catTalkOpen = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'happy',
      activity: 'talking',
      elapsedMs: 220,
      lipSyncRemainingMs: 240
    })
    const dogTalkOpen = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'talking',
      elapsedMs: 220,
      lipSyncRemainingMs: 240
    })
    const slimeTalkOpen = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'talking',
      elapsedMs: 220,
      lipSyncRemainingMs: 240
    })
    const slimeTalkClosed = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'talking',
      elapsedMs: 0,
      lipSyncRemainingMs: 240
    })
    expect(catTalkOpen.bodyOffsetY).toBe(-1)
    expect(catTalkOpen.bodyScaleX).toBe(1)
    expect(catTalkOpen.anatomyState).toContain('pupil-dilated')
    expect(dogTalkOpen.bodyOffsetY).toBe(-2)
    expect(dogTalkOpen.anatomyState).toContain('beans-high')
    expect(slimeTalkOpen.mouthStyle).toBe('talk-open')
    expect(slimeTalkOpen.bodyScaleX).toBe(1.04)
    expect(slimeTalkOpen.bodyScaleY).toBe(0.96)
    expect(slimeTalkClosed.mouthStyle).toBe('talk-closed')
    expect(slimeTalkClosed.bodyScaleX).toBe(0.98)
    expect(slimeTalkClosed.bodyScaleY).toBe(1.02)

    // Thinking: dog uses special_0 head tilt + tilted bean brows; slime floats with spark core + tilted crown
    const catThink = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'thinking',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const dogThink = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'calm',
      activity: 'thinking',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const slimeThink = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'thinking',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(catThink.bodyFrame).toBe('thinking')
    expect(catThink.anatomyState).toContain('ears-twitch')
    expect(dogThink.bodyFrame).toBe('special_0')
    expect(dogThink.anatomyState).toContain('shiba-ears-tilt')
    expect(dogThink.anatomyState).toContain('beans-tilt')
    expect(slimeThink.bodyFrame).toBe('thinking')
    expect(slimeThink.bodyOffsetY).toBe(-1)
    expect(slimeThink.anatomyState).toBe('crown-tilt:core-spark')

    // Dog calm normal_1 subtly twitches one ear (never flaps sideways into shiba-ears-tilt);
    // dog happy+thinking lifts joyful high bean brows; sad/disappointed errors preserve drooped ears
    const dogNormal1 = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 500,
      lipSyncRemainingMs: 0
    })
    expect(dogNormal1.bodyFrame).toBe('normal_1')
    expect(dogNormal1.anatomyState).toContain('shiba-ears-twitch')
    expect(dogNormal1.anatomyState).not.toContain('shiba-ears-tilt')

    const dogHappyThink = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'happy',
      activity: 'thinking',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(dogHappyThink.anatomyState).toContain('beans-high')

    const dogDisappointedErr = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'disappointed',
      activity: 'error',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(dogDisappointedErr.anatomyState).toContain('shiba-ears-droop')

    const catDisappointedErr = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'disappointed',
      activity: 'error',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(catDisappointedErr.anatomyState).toContain('ears-droop')

    // Error: cat recoils -2px then holds wary -1px with airplane ears; dog jitters left/right; slime pops crown & wobbles
    const catErrBurst = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'error',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    const catErrHold = resolvePixelPetFramePlan({
      style: 'cat',
      emotion: 'calm',
      activity: 'error',
      elapsedMs: 300,
      lipSyncRemainingMs: 0
    })
    const dogErrRight = resolvePixelPetFramePlan({
      style: 'dog',
      emotion: 'calm',
      activity: 'error',
      elapsedMs: 100,
      lipSyncRemainingMs: 0
    })
    const slimeErr = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'error',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    expect(catErrBurst.bodyOffsetX).toBe(-2)
    expect(catErrHold.bodyOffsetX).toBe(-1)
    expect(catErrBurst.anatomyState).toContain('ears-airplane')
    expect(dogErrRight.bodyOffsetX).toBe(2)
    expect(dogErrRight.anatomyState).toContain('shiba-ears-pin')
    expect(slimeErr.bodyScaleX).toBe(1.07)
    expect(slimeErr.bodyScaleY).toBe(0.94)
    expect(slimeErr.anatomyState).toBe('crown-pop:core-jitter')

    // applyIdleOverlayToPlan refreshes anatomyState on headpat, poke_angry, napping, and crown slip
    const slimeMachine = new SpeciesStateMachine('slime', { rng: () => 0.5 })
    const slimeBase = resolvePixelPetFramePlan({
      style: 'slime',
      emotion: 'calm',
      activity: 'idle',
      elapsedMs: 0,
      lipSyncRemainingMs: 0
    })
    slimeMachine.triggerBehavior('slime_crown_slip_recover')
    const slipOverlay = slimeMachine.tick({
      dtMs: 400,
      emotion: 'calm',
      activity: 'idle'
    })
    const slipped = applyIdleOverlayToPlan(slimeBase, slipOverlay)
    expect(slipped.anatomyState).toContain('crown-slip')
    expect(slipped.visualSignature).toBe(computeVisualSignature(slipped))

    slimeMachine.triggerBehavior('slime_nap_puddle')
    const napOverlay = slimeMachine.tick({
      dtMs: 100,
      emotion: 'calm',
      activity: 'idle'
    })
    const napping = applyIdleOverlayToPlan(slimeBase, napOverlay)
    expect(napping.anatomyState).toBe('crown-low:core-sink')
    expect(napping.visualSignature).toBe(computeVisualSignature(napping))
  })
})
