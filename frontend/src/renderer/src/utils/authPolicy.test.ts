import { describe, expect, it } from 'vitest'

import { birthdayFieldError } from './authPolicy'

describe('birthdayFieldError', () => {
  const fixedToday = new Date(2026, 5, 15)

  it('rejects calendar rollover dates like Feb 31 and non-leap Feb 29', () => {
    expect(birthdayFieldError('2024-02-31', { today: fixedToday })).toBe('请填写有效生日')
    expect(birthdayFieldError('2023-02-29', { today: fixedToday })).toBe('请填写有效生日')
    expect(birthdayFieldError('2024-04-31', { today: fixedToday })).toBe('请填写有效生日')
  })

  it('accepts valid leap day and normal past dates', () => {
    expect(birthdayFieldError('2024-02-29', { today: fixedToday })).toBe('')
    expect(birthdayFieldError('2000-01-01', { today: fixedToday })).toBe('')
    expect(birthdayFieldError('', { today: fixedToday })).toBe('')
  })

  it('rejects future dates and empty required values', () => {
    expect(birthdayFieldError('2026-06-16', { today: fixedToday })).toBe('生日不能是未来日期')
    expect(birthdayFieldError('', { required: true, today: fixedToday })).toBe('请选择生日')
  })
})
