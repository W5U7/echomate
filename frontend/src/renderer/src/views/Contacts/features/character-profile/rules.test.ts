import { describe, expect, it } from 'vitest'

import type { Live2DModelId } from '@shared/live2dModelContract'
import type { CharacterResponse } from '@renderer/types/characterServiceType'

import {
  buildCharacterUpdatePayload,
  characterEditorFormsFromDetail,
  createCharacterProfileEditorForm
} from './rules'

function createCharacterDetail(modelId: Live2DModelId): CharacterResponse {
  return {
    id: 1,
    user_id: 1,
    name: 'Mochi',
    avatar_url: null,
    short_description: '测试伙伴',
    created_at: '2026-12-16T00:00:00Z',
    updated_at: '2026-12-16T00:00:00Z',
    profile: {
      id: 10,
      character_id: 1,
      personality_traits: '温柔',
      speaking_style: '自然',
      system_prompt: '你是桌面伙伴',
      created_at: '2026-12-16T00:00:00Z',
      updated_at: '2026-12-16T00:00:00Z',
      reply_strategy: {
        merge: { window_seconds: 10 },
        chunk_timing: {
          seconds_per_char: 0.3,
          min_delay_seconds: 0.2,
          max_delay_seconds: 4
        },
        live2d: {
          model_id: modelId,
          proactive_frequency: {
            mode: 'medium',
            interval_minutes: 30,
            probability: 80
          },
          proactive_screen_observation: {
            enabled: false
          }
        }
      }
    }
  }
}

describe('character-profile rules', () => {
  it('defaults new profile forms to default sentinel for pixel pet fallback', () => {
    const form = createCharacterProfileEditorForm()
    expect(form.live2d_model_id).toBe('default')
  })

  it('preserves default and pixel-* model_id values across round-trips', () => {
    for (const modelId of ['default', 'pixel-cat', 'pixel-dog', 'pixel-slime'] as const) {
      const { character, profile } = characterEditorFormsFromDetail(createCharacterDetail(modelId))
      expect(profile.live2d_model_id).toBe(modelId)

      const payload = buildCharacterUpdatePayload(character, profile)
      expect(payload.profile?.reply_strategy?.live2d.model_id).toBe(modelId)
    }
  })

  it('round-trips quiet_hours settings without wiping enabled schedule', () => {
    const detail = createCharacterDetail('pixel-cat')
    detail.profile!.reply_strategy.live2d.quiet_hours = {
      enabled: true,
      start_hour: 22,
      end_hour: 7,
      timezone_offset_minutes: 480
    }

    const { character, profile } = characterEditorFormsFromDetail(detail)
    expect(profile.live2d_quiet_hours_enabled).toBe(true)
    expect(profile.live2d_quiet_hours_start_hour).toBe(22)
    expect(profile.live2d_quiet_hours_end_hour).toBe(7)
    expect(profile.live2d_quiet_hours_timezone_offset_minutes).toBe(480)

    const payload = buildCharacterUpdatePayload(character, profile)
    expect(payload.profile?.reply_strategy?.live2d.quiet_hours).toEqual({
      enabled: true,
      start_hour: 22,
      end_hour: 7,
      timezone_offset_minutes: 480
    })

    profile.live2d_quiet_hours_end_hour = 22
    expect(() => buildCharacterUpdatePayload(character, profile)).toThrow(
      /开始时间与结束时间不能相同/
    )
  })
})
