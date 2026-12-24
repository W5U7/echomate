// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const reportFeedbackMock = vi.fn().mockResolvedValue(undefined)
const notifySuccessMock = vi.fn()
const notifyErrorMock = vi.fn()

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

import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import DesktopSettingsPanel from './DesktopSettingsPanel.vue'

describe('DesktopSettingsPanel observation_paused deduplication', () => {
  const setPausedMock = vi.fn()
  const setWindowPerchEnabledMock = vi.fn()
  const setWorkRhythmEnabledMock = vi.fn()

  beforeEach(() => {
    reportFeedbackMock.mockClear()
    notifySuccessMock.mockClear()
    notifyErrorMock.mockClear()
    setPausedMock.mockReset().mockResolvedValue(true)
    setWindowPerchEnabledMock.mockReset().mockResolvedValue({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: false,
      workRhythmEnabled: true,
      scaleMultiplier: 1
    })
    setWorkRhythmEnabledMock.mockReset().mockResolvedValue({
      visible: true,
      alwaysOnTop: true,
      gravityEnabled: false,
      windowPerchEnabled: true,
      workRhythmEnabled: false,
      scaleMultiplier: 1
    })
    chatWorkspaceStore.reset()
  })

  function installMockApi(petVisible: boolean): void {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        mainWindow: {
          getCloseBehavior: vi.fn().mockResolvedValue('ask'),
          setCloseBehavior: vi.fn().mockResolvedValue('ask')
        },
        live2dPet: {
          getSyncSnapshot: vi.fn().mockResolvedValue({
            visible: petVisible,
            alwaysOnTop: true,
            gravityEnabled: false,
            windowPerchEnabled: true,
            workRhythmEnabled: true,
            scaleMultiplier: 1,
            context: { characterId: 15, modelId: 'pixel-cat', emotion: 'calm' },
            rendererPreferences: { defaultPixelStyle: 'cat', pixelStyleOverride: null },
            screenObservationPaused: false
          }),
          setAlwaysOnTop: vi.fn(),
          setGravityEnabled: vi.fn(),
          setWindowPerchEnabled: (...args: unknown[]) => setWindowPerchEnabledMock(...args),
          setWorkRhythmEnabled: (...args: unknown[]) => setWorkRhythmEnabledMock(...args),
          resetPosition: vi.fn()
        },
        screenObservation: {
          setPaused: (...args: unknown[]) => setPausedMock(...args)
        }
      }
    })
  }

  it('reports observation_paused from DesktopSettingsPanel when pet window is hidden (visible=false)', async () => {
    installMockApi(false)
    const wrapper = mount(DesktopSettingsPanel, {
      global: {
        stubs: {
          ScreenObservationWindowPicker: true,
          ServerConnectionForm: true
        }
      }
    })
    await flushPromises()

    const pauseBtn = wrapper
      .findAll('button.grouped-row')
      .find((btn) => btn.text().includes('暂停全部屏幕观察'))
    expect(pauseBtn).toBeDefined()
    await pauseBtn!.trigger('click')
    await flushPromises()

    expect(setPausedMock).toHaveBeenCalledWith(true)
    expect(reportFeedbackMock).toHaveBeenCalledTimes(1)
    expect(reportFeedbackMock).toHaveBeenCalledWith(
      15,
      expect.objectContaining({
        signal_type: 'observation_paused',
        topic_tag: 'screen_observation'
      })
    )
    wrapper.unmount()
  })

  it('defers observation_paused reporting to Live2DPet window when pet is visible (visible=true) to prevent double-counting', async () => {
    installMockApi(true)
    const wrapper = mount(DesktopSettingsPanel, {
      global: {
        stubs: {
          ScreenObservationWindowPicker: true,
          ServerConnectionForm: true
        }
      }
    })
    await flushPromises()

    const pauseBtn = wrapper
      .findAll('button.grouped-row')
      .find((btn) => btn.text().includes('暂停全部屏幕观察'))
    expect(pauseBtn).toBeDefined()
    await pauseBtn!.trigger('click')
    await flushPromises()

    expect(setPausedMock).toHaveBeenCalledWith(true)
    expect(reportFeedbackMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('Phase 3 OPT-SH-E6: exposes user-closable toggles for window perch and zero-keyhook work rhythm', async () => {
    installMockApi(true)
    const wrapper = mount(DesktopSettingsPanel, {
      global: {
        stubs: {
          ScreenObservationWindowPicker: true,
          ServerConnectionForm: true
        }
      }
    })
    await flushPromises()

    const perchBtn = wrapper
      .findAll('button.grouped-row')
      .find((btn) => btn.text().includes('窗口顶栏栖息'))
    const rhythmBtn = wrapper
      .findAll('button.grouped-row')
      .find((btn) => btn.text().includes('系统空闲节拍感知'))

    expect(perchBtn).toBeDefined()
    expect(rhythmBtn).toBeDefined()
    expect(rhythmBtn!.text()).toContain('严禁任何按键钩子')
    expect(perchBtn!.attributes('aria-pressed')).toBe('true')
    expect(rhythmBtn!.attributes('aria-pressed')).toBe('true')

    await perchBtn!.trigger('click')
    await flushPromises()
    expect(setWindowPerchEnabledMock).toHaveBeenCalledWith(false)

    await rhythmBtn!.trigger('click')
    await flushPromises()
    expect(setWorkRhythmEnabledMock).toHaveBeenCalledWith(false)

    wrapper.unmount()
  })
})
