import { describe, expect, it } from 'vitest'

import { isProactiveContextAnchor } from './electronIpcContract'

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
