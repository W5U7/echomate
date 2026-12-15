import type {
  CharacterItem,
  Live2DProactiveFrequencyConfig,
  Live2DProactiveFrequencyMode
} from '@renderer/types/characterServiceType'

export const LIVE2D_PROACTIVE_FREQUENCY_OPTIONS: Array<{
  mode: Live2DProactiveFrequencyMode
  label: string
  description: string
}> = [
  { mode: 'low', label: '低频', description: '每 60 分钟检查一次，80% 概率' },
  { mode: 'medium', label: '中频', description: '每 30 分钟检查一次，80% 概率' },
  { mode: 'high', label: '高频', description: '每 10 分钟检查一次，80% 概率' },
  { mode: 'custom', label: '自定义', description: '自定义间隔和概率，最低 1 分钟' },
  { mode: 'silent', label: '静默', description: '不自动主动说话' }
]

export function resolveCharacterLive2DProactiveFrequencyConfig(
  character?: CharacterItem | null
): Live2DProactiveFrequencyConfig {
  if (!character?.profile) {
    throw new Error('CHARACTER_PROFILE_REQUIRED')
  }
  return character.profile.reply_strategy.live2d.proactive_frequency
}
