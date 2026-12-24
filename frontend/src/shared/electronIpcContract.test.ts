import { describe, expect, it } from 'vitest'

import {
  isLive2DPetCommand,
  isLive2DPetSyncSnapshot,
  isProactiveContextAnchor
} from './electronIpcContract'

describe('isProactiveContextAnchor', () => {
  it('accepts valid anchors with optional nullable topicTag and appCategory', () => {
    expect(
      isProactiveContextAnchor({
        characterId: 1,
        proactiveMessageId: 10,
        observationId: 'obs-1',
        interactionId: 'int-1',
        bubbleText: '休息一下吧',
        topicTag: 'coding',
        appCategory: 'ide'
      })
    ).toBe(true)

    expect(
      isProactiveContextAnchor({
        characterId: 1,
        proactiveMessageId: null,
        observationId: null,
        interactionId: null,
        bubbleText: '嗨',
        topicTag: null,
        appCategory: undefined
      })
    ).toBe(true)
  })

  it('rejects non-string topicTag or appCategory values', () => {
    expect(
      isProactiveContextAnchor({
        characterId: 1,
        proactiveMessageId: null,
        observationId: null,
        interactionId: null,
        bubbleText: '嗨',
        topicTag: 123
      })
    ).toBe(false)

    expect(
      isProactiveContextAnchor({
        characterId: 1,
        proactiveMessageId: null,
        observationId: null,
        interactionId: null,
        bubbleText: '嗨',
        appCategory: { bad: true }
      })
    ).toBe(false)
  })
})

describe('Phase 3 IPC contract guards', () => {
  it('validates Live2DPetSyncSnapshot windowPerchEnabled and workRhythmEnabled flags', () => {
    const valid = {
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 1, modelId: 'pixel-cat', emotion: 'calm' },
      rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null },
      screenObservationPaused: false
    }
    expect(isLive2DPetSyncSnapshot(valid)).toBe(true)
    expect(isLive2DPetSyncSnapshot({ ...valid, windowPerchEnabled: 'yes' })).toBe(false)
    expect(isLive2DPetSyncSnapshot({ ...valid, workRhythmEnabled: undefined })).toBe(false)
  })

  it('validates desktop-rhythm-update and desktop-perch-state main commands', () => {
    expect(
      isLive2DPetCommand({
        type: 'desktop-rhythm-update',
        enabled: true,
        state: 'focused',
        idleSeconds: 5,
        continuousActiveMinutes: 30,
        windowSwitchesPerMin: 0.5,
        sedentaryReminderDue: false
      })
    ).toBe(true)

    expect(
      isLive2DPetCommand({
        type: 'desktop-rhythm-update',
        enabled: true,
        state: 'typing-secret',
        idleSeconds: 0,
        continuousActiveMinutes: 1,
        windowSwitchesPerMin: 0,
        sedentaryReminderDue: false
      })
    ).toBe(false)

    expect(
      isLive2DPetCommand({
        type: 'desktop-perch-state',
        perched: true,
        surface: 'window-side-left'
      })
    ).toBe(true)

    expect(
      isLive2DPetCommand({
        type: 'desktop-perch-state',
        perched: true,
        surface: 'invalid-edge'
      })
    ).toBe(false)

    expect(
      isLive2DPetCommand({
        type: 'viewport-insets-update',
        insets: { left: 108, right: 0, top: 280, bottom: 24 }
      })
    ).toBe(true)

    expect(
      isLive2DPetCommand({
        type: 'viewport-insets-update',
        insets: { left: -10, right: 0, top: 0, bottom: 0 }
      })
    ).toBe(false)

    expect(
      isLive2DPetCommand({
        type: 'viewport-insets-update',
        insets: { left: Number.NaN, right: 0, top: 0, bottom: 0 }
      })
    ).toBe(false)
  })

  it('validates optional viewportInsets on Live2DPetSyncSnapshot', () => {
    const base = {
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: true,
      scaleMultiplier: 1,
      context: { characterId: 1, modelId: 'pixel-cat', emotion: 'calm' },
      rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null },
      screenObservationPaused: false
    }
    expect(
      isLive2DPetSyncSnapshot({
        ...base,
        viewportInsets: { left: 108, right: 0, top: 0, bottom: 24 }
      })
    ).toBe(true)
    expect(
      isLive2DPetSyncSnapshot({
        ...base,
        viewportInsets: { left: -1, right: 0, top: 0, bottom: 0 }
      })
    ).toBe(false)
    expect(
      isLive2DPetSyncSnapshot({
        ...base,
        viewportInsets: { left: 0, right: '80', top: 0, bottom: 0 }
      })
    ).toBe(false)
  })
})
