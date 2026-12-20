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
  it('validates regex syntax, length limit, and lightweight ReDoS pre-checks', () => {
    expect(validateLorebookRegex('hello|world')).toBe('')
    expect(validateLorebookRegex('a'.repeat(256))).toBe('')
    expect(validateLorebookRegex('a'.repeat(257))).toContain('256')
    expect(validateLorebookRegex('[unclosed')).toContain('语法无效')

    for (const unsafePattern of [
      '(a+)+$',
      '((a+))+',
      '(a?)+',
      '(a{1,5})+',
      '([a-z]+){2,}',
      '(?:a+b)+',
      '((a+)?)+',
      '.*.*foo',
      '.*?.*?x',
      '.+?.+?x',
      '(?:.*).*x',
      '(?<x>.*)(?<y>.*)',
      '[\\s\\S]*[\\s\\S]*x',
      '[^]*[^]*x',
      '(\\w+)\\1+',
      '((\\w+)\\1)+',
      '(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)\\10+',
      '(?<w>\\w+)\\k<w>+'
    ]) {
      expect(validateLorebookRegex(unsafePattern), unsafePattern).toContain('风险')
    }

    for (const safePattern of [
      '中山[區区]',
      '(?:foo|bar)+',
      '(?:foo|far)+',
      '(?:[\u4e00-\u9fff]|[0-9])+',
      '(?:[\\u4e00-\\u9fff]|[0-9])+',
      '(?:[\u4e00-\u9fff]|[\u3040-\u309f])+',
      '(\\+)+',
      '([+])+',
      '(a+)?',
      '(\\d{2}:){2}\\d{2}',
      'foo.*bar',
      '\\.+.*',
      '[.*.*]'
    ]) {
      expect(validateLorebookRegex(safePattern), safePattern).toBe('')
    }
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
