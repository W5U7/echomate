import type {
  CharacterItem,
  Live2DProactiveScreenObservationConfig
} from '@renderer/types/characterServiceType'

export function resolveCharacterLive2DProactiveScreenObservationConfig(
  character?: CharacterItem | null
): Live2DProactiveScreenObservationConfig {
  if (!character?.profile) {
    throw new Error('CHARACTER_PROFILE_REQUIRED')
  }
  return character.profile.reply_strategy.live2d.proactive_screen_observation
}
