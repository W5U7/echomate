import { describe, expect, it } from 'vitest'

import {
  DEFAULT_LIVE2D_MODEL_ID,
  assertLive2DModelId,
  isLive2DModelId
} from './live2dModelContract'

describe('live2dModelContract', () => {
  it('accepts lowercase user-installed model ids', () => {
    expect(isLive2DModelId('default')).toBe(true)
    expect(isLive2DModelId('my-char')).toBe(true)
    expect(isLive2DModelId('haru')).toBe(true)
    expect(assertLive2DModelId('my_char_01')).toBe('my_char_01')
  })

  it('rejects ids that are not portable folder names', () => {
    expect(isLive2DModelId('Haru')).toBe(false)
    expect(isLive2DModelId('')).toBe(false)
    expect(isLive2DModelId('1abc')).toBe(false)
    expect(isLive2DModelId('my char')).toBe(false)
    expect(() => assertLive2DModelId('Haru')).toThrow('INVALID_LIVE2D_MODEL_ID:Haru')
  })

  it('keeps a format-only default that is not a bundled sample character', () => {
    expect(DEFAULT_LIVE2D_MODEL_ID).toBe('default')
    expect(isLive2DModelId(DEFAULT_LIVE2D_MODEL_ID)).toBe(true)
  })
})
