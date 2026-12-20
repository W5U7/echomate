import { describe, expect, it } from 'vitest'

import {
  DEFAULT_LIVE2D_MODEL_ID,
  LIVE2D_MODEL_IDS,
  assertLive2DModelId,
  isLive2DModelId
} from './live2dModelContract'

describe('live2dModelContract', () => {
  it('accepts only default and active pixel pet model ids', () => {
    for (const modelId of LIVE2D_MODEL_IDS) {
      expect(isLive2DModelId(modelId)).toBe(true)
      expect(assertLive2DModelId(modelId)).toBe(modelId)
    }
  })

  it('rejects legacy arbitrary Live2D folder names and invalid values', () => {
    expect(isLive2DModelId('haru')).toBe(false)
    expect(isLive2DModelId('my-char')).toBe(false)
    expect(isLive2DModelId('my_char_01')).toBe(false)
    expect(isLive2DModelId('Haru')).toBe(false)
    expect(isLive2DModelId('')).toBe(false)
    expect(isLive2DModelId('1abc')).toBe(false)
    expect(isLive2DModelId('my char')).toBe(false)
    expect(() => assertLive2DModelId('haru')).toThrow('INVALID_LIVE2D_MODEL_ID:haru')
  })

  it('keeps default as the sentinel for global pixel style resolution', () => {
    expect(DEFAULT_LIVE2D_MODEL_ID).toBe('default')
    expect(isLive2DModelId(DEFAULT_LIVE2D_MODEL_ID)).toBe(true)
  })
})
