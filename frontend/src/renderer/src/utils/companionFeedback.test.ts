import { describe, expect, it } from 'vitest'

import {
  buildCharacterCreatedMessage,
  buildFarewellMessage,
  buildWelcomeBackMessage,
  buildWelcomeNewUserMessage,
  formatCompanionDisplayName,
  resolveCompanionDaypart
} from './companionFeedbackCopy'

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

  it('builds time- and name-aware welcome-back greetings', () => {
    expect(buildWelcomeBackMessage({ nickname: '林浅' }, new Date(2026, 5, 15, 8, 30))).toBe(
      '早上好，林浅，欢迎回来～'
    )
    expect(buildWelcomeBackMessage({ account: 'echouser' }, new Date(2026, 5, 15, 23, 40))).toBe(
      '夜深了，echouser，欢迎回来～'
    )
    expect(buildWelcomeBackMessage(undefined, new Date(2026, 5, 15, 15, 0))).toBe(
      '下午好，欢迎回来～'
    )
  })

  it('builds warm registration and character-creation greetings', () => {
    expect(buildWelcomeNewUserMessage({ nickname: '阿橙' })).toBe(
      '很高兴认识你，阿橙！欢迎来到 EchoMate～'
    )
    expect(buildWelcomeNewUserMessage(null)).toBe('很高兴认识你！欢迎来到 EchoMate～')
    expect(buildCharacterCreatedMessage('米娅')).toBe('新伙伴「米娅」已就位，来完善 TA 的设定吧～')
    expect(buildCharacterCreatedMessage('')).toBe('新伙伴已就位，来完善 TA 的设定吧～')
  })

  it('builds gentle daytime and nighttime farewell messages', () => {
    expect(buildFarewellMessage({ nickname: '小舟' }, new Date(2026, 5, 15, 16, 20))).toBe(
      '已安全退出，小舟，下次再见～'
    )
    expect(buildFarewellMessage({ nickname: '小舟' }, new Date(2026, 5, 15, 22, 15))).toBe(
      '晚安，小舟，早点休息，下次再见～'
    )
    expect(buildFarewellMessage(null, new Date(2026, 5, 15, 1, 10))).toBe(
      '晚安，早点休息，下次再见～'
    )
  })
})
