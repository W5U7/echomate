import { describe, expect, it } from 'vitest'

import {
  buildLorebookPayload,
  createLorebookForm,
  estimateLorebookTokens,
  isLorebookFormDirty,
  normalizeLorebookKeys,
  validateLorebookRegex
} from './rules'

describe('lorebook rules validation and token estimation', () => {
  it('validates regex syntax and rejects nested quantifiers', () => {
    expect(validateLorebookRegex('hello|world')).toBe('')
    expect(validateLorebookRegex('[unclosed')).toContain('语法无效')
    expect(validateLorebookRegex('(a+)+$')).toContain('嵌套量词')
    expect(validateLorebookRegex('.*.*foo')).toContain('重复通配符')
  })

  it('rejects invalid regex inside buildLorebookPayload', () => {
    const form = createLorebookForm()
    form.title = '测试条目'
    form.content = '设定正文'
    form.trigger_type = 'regex'
    form.regex_pattern = '(foo+)+'

    expect(() => buildLorebookPayload(form, '')).toThrow(/嵌套量词/)
  })

  it('estimates tokens for CJK, English, and empty strings', () => {
    expect(estimateLorebookTokens('')).toBe(0)
    expect(estimateLorebookTokens('   ')).toBe(0)
    expect(estimateLorebookTokens('你好世界')).toBeGreaterThan(0)
    expect(estimateLorebookTokens('Hello EchoMate companion world')).toBeGreaterThan(4)
  })

  it('deduplicates keywords case-insensitively and detects dirty state', () => {
    expect(normalizeLorebookKeys('Coffee, coffee，猫猫\nCAT')).toEqual(['Coffee', '猫猫', 'CAT'])

    const form = createLorebookForm()
    expect(isLorebookFormDirty(form, '', null)).toBe(false)
    form.title = '新世界观'
    expect(isLorebookFormDirty(form, '', null)).toBe(true)
  })
})
