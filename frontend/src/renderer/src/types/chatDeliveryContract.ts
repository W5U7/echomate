export type ChatEventSource = 'user_message' | 'proactive_screen_observation' | 'system_nudge'
export type ChatDisplayTarget = 'chat' | 'live2d'
export type ChatTriggerType = 'manual' | 'screen' | 'schedule'

export interface ChatDeliveryMetadata {
  source?: ChatEventSource
  display_target?: ChatDisplayTarget
  trigger_type?: ChatTriggerType
  observation_id?: string | null
  companion_mode?: boolean
}
