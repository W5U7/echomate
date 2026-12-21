import { describe, expect, it } from 'vitest'

import { formatCompanionDisplayName, resolveCompanionDaypart } from './companionFeedbackCopy'

describe('companionFeedback', () => {
  it('resolves all five dayparts accurately across hour boundaries', () => {
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 5, 0))).toBe('morning')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 10, 59))).toBe('morning')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 11, 0))).toBe('noon')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 13, 59))).toBe('noon')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 14, 0))).toBe('afternoon')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 17, 59))).toBe('afternoon')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 18, 0))).toBe('evening')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 22, 59))).toBe('evening')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 23, 0))).toBe('late-night')
    expect(resolveCompanionDaypart(new Date(2026, 5, 15, 2, 30))).toBe('late-night')
  })

  it('prefers nickname over account and truncates overly long unicode names safely', () => {
    expect(formatCompanionDisplayName({ nickname: ' 小星 ', account: 'star_01' })).toBe('小星')
    expect(formatCompanionDisplayName({ nickname: '   ', account: 'star_01' })).toBe('star_01')
    expect(formatCompanionDisplayName(null)).toBe('')
    expect(formatCompanionDisplayName({ nickname: '🌟一二三四五六七八九十一二三四五六' }, 10)).toBe(
      '🌟一二三四五六七八…'
    )
  })
})
