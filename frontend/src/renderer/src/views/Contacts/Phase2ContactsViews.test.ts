// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const pushMock = vi.fn().mockResolvedValue(undefined)
const createCharacterMock = vi.fn()
const uploadCharacterAvatarMock = vi.fn()
const createLorebookEntryMock = vi.fn()
const getLorebookEntriesMock = vi.fn()
const reportFeedbackMock = vi.fn().mockResolvedValue(undefined)
const notifySuccessMock = vi.fn()
const notifyErrorMock = vi.fn()

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: pushMock })
}))

vi.mock('@renderer/services/characterService', () => ({
  createCharacter: (...args: unknown[]) => createCharacterMock(...args),
  uploadCharacterAvatar: (...args: unknown[]) => uploadCharacterAvatarMock(...args)
}))

vi.mock('@renderer/services/lorebookService', () => ({
  getLorebookEntries: (...args: unknown[]) => getLorebookEntriesMock(...args),
  createLorebookEntry: (...args: unknown[]) => createLorebookEntryMock(...args),
  updateLorebookEntry: vi.fn(),
  deleteLorebookEntry: vi.fn(),
  previewLorebookEntries: vi.fn()
}))

vi.mock('@renderer/services/screenObservationService', () => ({
  reportLive2DProactiveFeedbackByCharacter: (...args: unknown[]) => reportFeedbackMock(...args)
}))

vi.mock('@renderer/utils/uiFeedback', () => ({
  confirmDialog: vi.fn().mockResolvedValue(undefined),
  notify: {
    success: (...args: unknown[]) => notifySuccessMock(...args),
    error: (...args: unknown[]) => notifyErrorMock(...args)
  }
}))

vi.mock('@renderer/utils/companionFeedback', () => ({
  notifyCharacterCreated: vi.fn()
}))

import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import CreateCharacter from './CreateCharacter.vue'
import DetailedConfigCard from './components/DetailedConfigCard.vue'
import LorebookCard from './components/LorebookCard.vue'
import ScreenObservationWindowPicker from './components/ScreenObservationWindowPicker.vue'

describe('Phase 2 mounted Contacts views (CreateCharacter, DetailedConfigCard, LorebookCard, ScreenObservationWindowPicker)', () => {
  beforeEach(() => {
    pushMock.mockClear()
    createCharacterMock.mockReset()
    uploadCharacterAvatarMock.mockReset()
    createLorebookEntryMock.mockReset()
    getLorebookEntriesMock.mockReset().mockResolvedValue([])
    reportFeedbackMock.mockClear()
    notifySuccessMock.mockClear()
    notifyErrorMock.mockClear()
    chatWorkspaceStore.reset()
  })

  it('CreateCharacter.vue binds species reply_strategy (model_id + schedule + quiet_hours) and seeds Lorebook presets on creation', async () => {
    createCharacterMock.mockResolvedValue({ id: 77, name: '阿橘' })
    createLorebookEntryMock.mockResolvedValue({ id: 1 })

    const wrapper = mount(CreateCharacter, {
      global: {
        stubs: {
          PixelPetThumbnail: true,
          AvatarImage: true,
          AvatarCropDialog: true
        }
      }
    })

    // Select the first species template ("傲娇伴读猫")
    const catCard = wrapper
      .findAll('.template-card')
      .find((btn) => btn.text().includes('傲娇伴读猫'))
    expect(catCard).toBeDefined()
    await catCard!.trigger('click')

    await wrapper.find('input[required]').setValue('阿橘')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(createCharacterMock).toHaveBeenCalledTimes(1)
    const [createPayload] = createCharacterMock.mock.calls[0] as [Record<string, unknown>]
    expect(createPayload.name).toBe('阿橘')
    expect(createPayload.profile).toMatchObject({
      reply_strategy: {
        live2d: {
          model_id: 'pixel-cat',
          proactive_frequency: { mode: 'low', interval_minutes: 60, probability: 80 },
          quiet_hours: expect.objectContaining({
            enabled: true,
            start_hour: 3,
            end_hour: 8
          })
        }
      }
    })

    // Lorebook presets for pixel-cat are seeded automatically after creation
    expect(createLorebookEntryMock).toHaveBeenCalledWith(
      77,
      expect.objectContaining({
        title: '三花猫的傲娇习惯与偏好',
        keys: expect.arrayContaining(['小鱼干', '纸箱', '铃铛', '熬夜', '红缎带'])
      })
    )
    expect(pushMock).toHaveBeenCalledWith({
      name: 'character-profile-create',
      params: { characterId: 77 }
    })

    wrapper.unmount()
  })

  it('DetailedConfigCard.vue emits species-recommended schedule on clicking 套用推荐作息', async () => {
    const wrapper = mount(DetailedConfigCard, {
      props: {
        characterId: 12,
        personalityTraits: '',
        speakingStyle: '',
        systemPrompt: '',
        chunkSecondsPerChar: 0.3,
        chunkMinDelaySeconds: 0.2,
        chunkMaxDelaySeconds: 4,
        mergeWindowSeconds: 10,
        live2DModelId: 'pixel-slime',
        live2DProactiveFrequencyMode: 'high',
        live2DProactiveCustomIntervalMinutes: 10,
        live2DProactiveCustomProbability: 80,
        live2DProactiveScreenObservationEnabled: false,
        live2DQuietHoursEnabled: true,
        live2DQuietHoursStartHour: 22,
        live2DQuietHoursEndHour: 7
      },
      global: {
        stubs: {
          PixelPetThumbnail: true,
          ScreenObservationWindowPicker: true
        }
      }
    })

    const btn = wrapper.find('.species-schedule-btn')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')

    expect(wrapper.emitted('update:live2DProactiveFrequencyMode')).toEqual([['medium']])
    expect(wrapper.emitted('update:live2DQuietHoursEnabled')).toEqual([[false]])
    expect(wrapper.emitted('update:live2DQuietHoursStartHour')).toEqual([[23]])
    expect(wrapper.emitted('update:live2DQuietHoursEndHour')).toEqual([[8]])

    wrapper.unmount()
  })

  it('LorebookCard.vue imports missing species Lorebook presets once and skips duplicates', async () => {
    const createdEntry = {
      id: 501,
      character_id: 22,
      title: '元气豆柴的守望约定',
      content: '桌面形态是一只系着抹茶方巾的元气豆柴。',
      trigger_type: 'keyword',
      keys: ['抹茶方巾', '骨头', '散步', '早安', '摸头'],
      priority: 75,
      token_budget: 140,
      enabled: true,
      created_at: '2026-12-24T00:00:00Z',
      updated_at: '2026-12-24T00:00:00Z'
    }
    getLorebookEntriesMock.mockResolvedValueOnce([]).mockResolvedValueOnce([createdEntry])
    createLorebookEntryMock.mockResolvedValue(createdEntry)

    const wrapper = mount(LorebookCard, {
      props: {
        characterId: 22,
        modelId: 'pixel-dog'
      }
    })
    await flushPromises()

    const importBtn = wrapper
      .findAll('button')
      .find((btn) => btn.text().includes('一键导入物种词条'))
    expect(importBtn).toBeDefined()
    await importBtn!.trigger('click')
    await flushPromises()

    expect(createLorebookEntryMock).toHaveBeenCalledTimes(1)
    expect(createLorebookEntryMock).toHaveBeenCalledWith(
      22,
      expect.objectContaining({ title: '元气豆柴的守望约定' })
    )

    // Second click detects preset already exists -> zero duplicate POST calls
    await importBtn!.trigger('click')
    await flushPromises()
    expect(createLorebookEntryMock).toHaveBeenCalledTimes(1)
    expect(notifySuccessMock).toHaveBeenCalledWith('该物种预设词条均已存在')

    wrapper.unmount()
  })

  it('ScreenObservationWindowPicker.vue reports app_blocked using characterId fallback when no pet is active', async () => {
    const getCaptureSettingsMock = vi.fn().mockResolvedValue({
      mode: 'follow_foreground',
      foregroundScope: 'all',
      pinnedSourceId: null,
      allowlist: ['win-1']
    })
    const setCaptureSettingsMock = vi.fn().mockResolvedValue(undefined)
    const listCaptureWindowsMock = vi.fn().mockResolvedValue([
      {
        id: 'win-1',
        title: 'VS Code',
        appName: 'Code.exe',
        thumbnailDataUrl: null
      }
    ])

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        screenObservation: {
          getCaptureSettings: getCaptureSettingsMock,
          setCaptureSettings: setCaptureSettingsMock,
          listCaptureWindows: listCaptureWindowsMock
        }
      }
    })

    // Pet is NOT active (petState.context.characterId === null), fallback to characterId=42 prop!
    const wrapper = mount(ScreenObservationWindowPicker, {
      props: {
        enabled: true,
        characterId: 42
      }
    })

    // Expand settings drawer -> loads settings
    await wrapper.find('.window-picker-summary').trigger('click')
    await flushPromises()

    // Switch foreground scope from 'all' to 'allowlist' -> reports app_blocked for character 42
    const allowlistRadio = wrapper.find(
      'input[name="screen-observation-foreground-scope"][value="allowlist"]'
    )
    expect(allowlistRadio.exists()).toBe(true)
    await allowlistRadio.trigger('click')
    await flushPromises()

    expect(reportFeedbackMock).toHaveBeenCalledWith(
      42,
      expect.objectContaining({
        signal_type: 'app_blocked',
        topic_tag: 'allowlist_restricted'
      })
    )

    // Removing a window from allowlist reports app_blocked with removed appName
    reportFeedbackMock.mockClear()
    const windowCheckbox = wrapper.find('.follow-window-list input[type="checkbox"]')
    expect(windowCheckbox.exists()).toBe(true)
    await windowCheckbox.trigger('click')
    await flushPromises()

    expect(reportFeedbackMock).toHaveBeenCalledWith(
      42,
      expect.objectContaining({
        signal_type: 'app_blocked',
        topic_tag: 'Code.exe'
      })
    )

    wrapper.unmount()
  })
})
