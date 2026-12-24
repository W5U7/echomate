// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const expireSessionMock = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined)
const advanceSessionEpochMock = vi.fn(() => 1)
const chatStreamDisconnectMock = vi.fn()
const routerPushMock = vi.fn(async () => undefined)

vi.mock('@renderer/services/sessionCoordinator', () => ({
  activateSession: vi.fn(),
  advanceSessionEpoch: () => advanceSessionEpochMock(),
  expireSession: (...args: unknown[]) => expireSessionMock(...args)
}))

vi.mock('@renderer/services/chatStreamManager', () => ({
  chatStreamManager: {
    disconnect: (...args: unknown[]) => chatStreamDisconnectMock(...args)
  }
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerPushMock }),
  useRoute: () => ({ query: {} })
}))

vi.mock('@renderer/utils/uiFeedback', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn()
  }
}))

import { setRuntimeApiOrigin } from '@renderer/config/runtime'
import Login from '@renderer/views/Auth/Login.vue'
import DesktopSettingsPanel from '@renderer/views/Profile/components/DesktopSettingsPanel.vue'

import ServerConnectionForm from './ServerConnectionForm.vue'

describe('ServerConnectionForm, Login.vue, and DesktopSettingsPanel.vue', () => {
  beforeEach(() => {
    expireSessionMock.mockClear()
    advanceSessionEpochMock.mockClear()
    chatStreamDisconnectMock.mockClear()
    routerPushMock.mockClear()
    setRuntimeApiOrigin('http://localhost:8000')
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        serverConfig: {
          getOrigin: vi.fn(async () => 'http://localhost:8000'),
          setOrigin: vi.fn(async (origin: string) => origin),
          resetOrigin: vi.fn(async () => 'http://localhost:8000'),
          testConnection: vi.fn(async (origin: string) => ({
            ok: true,
            origin,
            status: 200,
            message: '连接成功，后端服务已就绪'
          })),
          onOriginChanged: vi.fn(() => () => undefined)
        },
        mainWindow: {
          getCloseBehavior: vi.fn(async () => 'ask'),
          setCloseBehavior: vi.fn(async (b: string) => b)
        },
        live2dPet: {
          getSyncSnapshot: vi.fn(async () => ({
            visible: false,
            alwaysOnTop: false,
            gravityEnabled: false,
            scaleMultiplier: 1,
            context: { characterId: null, modelId: 'default', emotion: 'calm' },
            rendererPreferences: {
              defaultPixelStyle: 'cat',
              pixelStyleOverride: null
            },
            screenObservationPaused: false
          }))
        },
        screenObservation: {
          listCaptureWindows: vi.fn(async () => []),
          getCaptureSettings: vi.fn(async () => ({
            mode: 'follow_foreground',
            foregroundScope: 'all',
            pinnedSourceId: null,
            allowlist: []
          }))
        }
      }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('adds novalidate to ServerConnectionForm so invalid URLs show the Chinese guidance message on submit', async () => {
    const wrapper = mount(ServerConnectionForm)
    const form = wrapper.find('form.server-form')
    expect(form.attributes('novalidate')).toBeDefined()

    const input = wrapper.find('input[type="url"]')
    await input.setValue('127.0.0.1:8000')
    await form.trigger('submit')
    await flushPromises()

    expect(wrapper.find('.status-note.danger').text()).toContain('地址格式无效')
    expect(window.api.serverConfig.setOrigin).not.toHaveBeenCalled()

    await input.setValue('http://192.168.1.50:8000/')
    await form.trigger('submit')
    await flushPromises()

    expect(advanceSessionEpochMock).toHaveBeenCalledTimes(1)
    expect(chatStreamDisconnectMock).toHaveBeenCalledTimes(1)
    expect(window.api.serverConfig.setOrigin).toHaveBeenCalledWith('http://192.168.1.50:8000')
    expect(wrapper.find('.status-note.success').text()).toContain('服务器地址已保存')
    expect(wrapper.emitted('saved')?.[0]).toEqual([
      { origin: 'http://192.168.1.50:8000', changed: true }
    ])

    // Submitting the same normalized origin does not disconnect the stream or advance epoch again
    advanceSessionEpochMock.mockClear()
    chatStreamDisconnectMock.mockClear()
    await form.trigger('submit')
    await flushPromises()
    expect(advanceSessionEpochMock).not.toHaveBeenCalled()
    expect(chatStreamDisconnectMock).not.toHaveBeenCalled()

    // Resetting to default keeps the confirmation status message visible and disconnects the stream before IPC
    const resetBtn = wrapper.findAll('button').find((btn) => btn.text().includes('恢复默认'))
    expect(resetBtn).toBeDefined()
    await resetBtn!.trigger('click')
    await flushPromises()
    expect(advanceSessionEpochMock).toHaveBeenCalledTimes(1)
    expect(chatStreamDisconnectMock).toHaveBeenCalledTimes(1)
    expect(window.api.serverConfig.resetOrigin).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.status-note.success').text()).toContain('已恢复默认地址')
  })

  it('renders ServerConnectionForm outside form.auth-form in Login.vue (no nested forms)', async () => {
    const wrapper = mount(Login)
    const toggleBtn = wrapper.findAll('button').find((btn) => btn.text().includes('切换服务器'))
    expect(toggleBtn).toBeDefined()

    await toggleBtn!.trigger('click')
    await flushPromises()

    expect(wrapper.find('form.auth-form').exists()).toBe(true)
    expect(wrapper.find('form.server-form').exists()).toBe(true)
    expect(wrapper.find('form form').exists()).toBe(false)
  })

  it('calls expireSession with notifyMain: false in DesktopSettingsPanel after switching origin so new origin tokens are not cleared', async () => {
    const wrapper = mount(DesktopSettingsPanel, {
      global: {
        stubs: {
          ScreenObservationWindowPicker: true
        }
      }
    })
    await flushPromises()

    const input = wrapper.find('form.server-form input[type="url"]')
    await input.setValue('http://192.168.1.88:8000')
    await wrapper.find('form.server-form').trigger('submit')
    await flushPromises()

    expect(window.api.serverConfig.setOrigin).toHaveBeenCalledWith('http://192.168.1.88:8000')
    expect(expireSessionMock).toHaveBeenCalledWith({ reason: 'logout', notifyMain: false })
  })
})
