import { DEFAULT_LIVE2D_MODEL_ID, type Live2DModelId } from '@shared/live2dModelContract'
import type {
  CharacterResponse,
  CharacterUpdatePayload,
  Live2DProactiveFrequencyConfig,
  Live2DProactiveFrequencyMode,
  Live2DProactiveQuietHoursConfig,
  ReplyStrategyConfig
} from '@renderer/types/characterServiceType'

export type CharacterConfigTab = 'basic' | 'detail' | 'memory' | 'lorebook'

export interface CharacterEditorForm {
  name: string
  avatar_url: string
  short_description: string
}

export interface CharacterProfileEditorForm {
  personality_traits: string
  speaking_style: string
  system_prompt: string
  merge_window_seconds: number
  chunk_seconds_per_char: number
  chunk_min_delay_seconds: number
  chunk_max_delay_seconds: number
  live2d_model_id: Live2DModelId
  live2d_proactive_frequency_mode: Live2DProactiveFrequencyMode
  live2d_proactive_custom_interval_minutes: number
  live2d_proactive_custom_probability: number
  live2d_proactive_screen_observation_enabled: boolean
  live2d_quiet_hours_enabled: boolean
  live2d_quiet_hours_start_hour: number
  live2d_quiet_hours_end_hour: number
  live2d_quiet_hours_timezone_offset_minutes: number
}

type PresetFrequencyMode = Exclude<Live2DProactiveFrequencyMode, 'custom'>

const LIVE2D_PROACTIVE_FREQUENCY_PRESETS: Record<
  PresetFrequencyMode,
  Live2DProactiveFrequencyConfig
> = {
  silent: { mode: 'silent', interval_minutes: 30, probability: 0 },
  low: { mode: 'low', interval_minutes: 60, probability: 80 },
  medium: { mode: 'medium', interval_minutes: 30, probability: 80 },
  high: { mode: 'high', interval_minutes: 10, probability: 80 }
}

export function parseCharacterIdParam(value: string | string[]): number {
  if (typeof value !== 'string') return Number.NaN
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : Number.NaN
}

export function createCharacterEditorForm(): CharacterEditorForm {
  return {
    name: '',
    avatar_url: '',
    short_description: ''
  }
}

function getLocalTimezoneOffsetMinutes(): number {
  const offset = -new Date().getTimezoneOffset()
  if (!Number.isInteger(offset) || offset < -720 || offset > 840) return 480
  return offset
}

export function createCharacterProfileEditorForm(): CharacterProfileEditorForm {
  return {
    personality_traits: '',
    speaking_style: '',
    system_prompt: '',
    merge_window_seconds: 10,
    chunk_seconds_per_char: 0.3,
    chunk_min_delay_seconds: 0.2,
    chunk_max_delay_seconds: 4,
    live2d_model_id: DEFAULT_LIVE2D_MODEL_ID,
    live2d_proactive_frequency_mode: 'medium',
    live2d_proactive_custom_interval_minutes: 30,
    live2d_proactive_custom_probability: 80,
    live2d_proactive_screen_observation_enabled: false,
    live2d_quiet_hours_enabled: false,
    live2d_quiet_hours_start_hour: 23,
    live2d_quiet_hours_end_hour: 8,
    live2d_quiet_hours_timezone_offset_minutes: getLocalTimezoneOffsetMinutes()
  }
}

export function characterEditorFormsFromDetail(detail: CharacterResponse): {
  character: CharacterEditorForm
  profile: CharacterProfileEditorForm
} {
  const character: CharacterEditorForm = {
    name: detail.name || '',
    avatar_url: detail.avatar_url || '',
    short_description: detail.short_description || ''
  }
  const profile = createCharacterProfileEditorForm()

  if (detail.profile) {
    const source = detail.profile
    const replyStrategy = source.reply_strategy
    const live2DConfig = replyStrategy.live2d
    Object.assign(profile, {
      personality_traits: source.personality_traits || '',
      speaking_style: source.speaking_style || '',
      system_prompt: source.system_prompt || '',
      merge_window_seconds: replyStrategy.merge.window_seconds,
      chunk_seconds_per_char: replyStrategy.chunk_timing.seconds_per_char,
      chunk_min_delay_seconds: replyStrategy.chunk_timing.min_delay_seconds,
      chunk_max_delay_seconds: replyStrategy.chunk_timing.max_delay_seconds,
      live2d_model_id: live2DConfig.model_id,
      live2d_proactive_frequency_mode: live2DConfig.proactive_frequency.mode,
      live2d_proactive_custom_interval_minutes: live2DConfig.proactive_frequency.interval_minutes,
      live2d_proactive_custom_probability: live2DConfig.proactive_frequency.probability,
      live2d_proactive_screen_observation_enabled:
        live2DConfig.proactive_screen_observation.enabled,
      live2d_quiet_hours_enabled: live2DConfig.quiet_hours?.enabled ?? false,
      live2d_quiet_hours_start_hour: live2DConfig.quiet_hours?.start_hour ?? 23,
      live2d_quiet_hours_end_hour: live2DConfig.quiet_hours?.end_hour ?? 8,
      live2d_quiet_hours_timezone_offset_minutes:
        live2DConfig.quiet_hours?.timezone_offset_minutes ?? getLocalTimezoneOffsetMinutes()
    })
  }

  return { character, profile }
}

export function buildCharacterUpdatePayload(
  character: CharacterEditorForm,
  profile: CharacterProfileEditorForm
): CharacterUpdatePayload {
  const name = character.name.trim()
  if (!name) throw new Error('请填写助理名称')

  return {
    name,
    short_description: character.short_description.trim() || null,
    profile: {
      personality_traits: profile.personality_traits.trim() || null,
      speaking_style: profile.speaking_style.trim() || null,
      system_prompt: profile.system_prompt.trim() || null,
      reply_strategy: buildReplyStrategy(profile)
    }
  }
}

export function buildReplyStrategy(profile: CharacterProfileEditorForm): ReplyStrategyConfig {
  const minDelaySeconds = requireNumberAtLeast(profile.chunk_min_delay_seconds, '最小等待', 0)
  const maxDelaySeconds = requireNumberAtLeast(profile.chunk_max_delay_seconds, '最大等待', 0)
  if (maxDelaySeconds < minDelaySeconds) throw new Error('最大等待不能小于最小等待')

  return {
    merge: {
      window_seconds: requireIntegerInRange(profile.merge_window_seconds, '合并窗口', 0, 60)
    },
    chunk_timing: {
      seconds_per_char: requireNumberAtLeast(profile.chunk_seconds_per_char, '每字符等待', 0),
      min_delay_seconds: minDelaySeconds,
      max_delay_seconds: maxDelaySeconds
    },
    live2d: {
      model_id: profile.live2d_model_id,
      proactive_frequency: buildLive2DProactiveFrequencyConfig(profile),
      proactive_screen_observation: {
        enabled: profile.live2d_proactive_screen_observation_enabled
      },
      quiet_hours: buildLive2DQuietHoursConfig(profile)
    }
  }
}

function buildLive2DQuietHoursConfig(
  profile: CharacterProfileEditorForm
): Live2DProactiveQuietHoursConfig {
  const startHour = requireIntegerInRange(
    profile.live2d_quiet_hours_start_hour,
    '安静时段开始小时',
    0,
    23
  )
  const endHour = requireIntegerInRange(
    profile.live2d_quiet_hours_end_hour,
    '安静时段结束小时',
    0,
    23
  )
  const timezoneOffsetMinutes = requireIntegerInRange(
    profile.live2d_quiet_hours_timezone_offset_minutes,
    '安静时段时区偏移',
    -720,
    840
  )
  if (profile.live2d_quiet_hours_enabled && startHour === endHour) {
    throw new Error('开启安静时段时，开始时间与结束时间不能相同')
  }
  return {
    enabled: Boolean(profile.live2d_quiet_hours_enabled),
    start_hour: startHour,
    end_hour: endHour,
    timezone_offset_minutes: timezoneOffsetMinutes
  }
}

function buildLive2DProactiveFrequencyConfig(
  profile: CharacterProfileEditorForm
): Live2DProactiveFrequencyConfig {
  const mode = profile.live2d_proactive_frequency_mode
  if (mode !== 'custom') return { ...LIVE2D_PROACTIVE_FREQUENCY_PRESETS[mode] }

  return {
    mode,
    interval_minutes: requireIntegerInRange(
      profile.live2d_proactive_custom_interval_minutes,
      '主动频率间隔',
      1,
      10080
    ),
    probability: requireIntegerInRange(
      profile.live2d_proactive_custom_probability,
      '主动频率概率',
      0,
      100
    )
  }
}

function requireFiniteNumber(value: number, fieldLabel: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${fieldLabel}必须是数字`)
  }
  return value
}

function requireIntegerInRange(
  value: number,
  fieldLabel: string,
  min: number,
  max: number
): number {
  const checked = requireFiniteNumber(value, fieldLabel)
  if (!Number.isInteger(checked) || checked < min || checked > max) {
    throw new Error(`${fieldLabel}必须是 ${min} 到 ${max} 之间的整数`)
  }
  return checked
}

function requireNumberAtLeast(value: number, fieldLabel: string, min: number): number {
  const checked = requireFiniteNumber(value, fieldLabel)
  if (checked < min) throw new Error(`${fieldLabel}不能小于 ${min}`)
  return checked
}
