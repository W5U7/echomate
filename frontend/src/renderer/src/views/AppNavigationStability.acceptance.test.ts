// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CharacterResponse } from '@renderer/types/characterServiceType'
import type { LlmSettingsOverview, UsageAnalyticsResponse } from '@renderer/types/llmSettingsType'

const mockUser = {
  id: 1,
  account: 'echomate_tester',
  nickname: 'EchoMate',
  gender: null,
  birthday: '2000-02-17',
  astro: {
    system: 'tropical_western' as const,
    sun_sign: 'aquarius' as const,
    sun_sign_label: '水瓶座',
    element: 'air' as const,
    element_label: '风象',
    source: 'computed_from_birthday' as const
  },
  avatar_url: null,
  created_at: '2026-12-16T15:33:35Z',
  updated_at: '2026-12-18T14:21:31Z',
  last_login_at: '2026-12-18T14:21:31Z'
}

const mockCharacter: CharacterResponse = {
  id: 101,
  user_id: 1,
  name: '小忆',
  short_description: '桌面陪伴测试伙伴',
  avatar_url: null,
  created_at: '2026-12-16T00:00:00Z',
  updated_at: '2026-12-18T00:00:00Z',
  profile: {
    id: 1,
    character_id: 101,
    system_prompt: '温柔体贴的桌面伙伴',
    speaking_style: '轻快自然',
    personality_traits: '细心, 温暖',
    reply_strategy: {
      merge: { window_seconds: 2 },
      chunk_timing: {
        seconds_per_char: 0.05,
        min_delay_seconds: 0.2,
        max_delay_seconds: 1.5
      },
      live2d: {
        model_id: 'default',
        proactive_frequency: {
          mode: 'medium',
          interval_minutes: 15,
          probability: 0.5
        },
        proactive_screen_observation: { enabled: false },
        quiet_hours: {
          enabled: false,
          start_hour: 23,
          end_hour: 8,
          timezone_offset_minutes: 480
        }
      }
    },
    created_at: '2026-12-16T00:00:00Z',
    updated_at: '2026-12-18T00:00:00Z'
  }
}

const mockOverview: LlmSettingsOverview = {
  fallback_to_platform_enabled: true,
  platform_default_available: true,
  allow_private_endpoints: true,
  platform_monthly_token_limit: 500_000,
  slots: [
    {
      slot: 'text_primary',
      enabled: false,
      active_source: 'platform_default',
      has_custom_key: false,
      provider_preset: null,
      base_url: null,
      model: null,
      masked_key: null,
      key_fingerprint: null,
      compat_send_thinking: true,
      compat_json_object: true,
      verification_status: 'unverified',
      last_verified_at: null,
      last_latency_ms: null,
      last_error_code: null,
      last_error_message: null,
      updated_at: null,
      platform_default_model: 'deepseek-v4-flash',
      platform_default_base_url: 'https://api.deepseek.com/v1',
      platform_default_available: true
    },
    {
      slot: 'vision_observation',
      enabled: false,
      active_source: 'platform_default',
      has_custom_key: false,
      provider_preset: null,
      base_url: null,
      model: null,
      masked_key: null,
      key_fingerprint: null,
      compat_send_thinking: false,
      compat_json_object: true,
      verification_status: 'unverified',
      last_verified_at: null,
      last_latency_ms: null,
      last_error_code: null,
      last_error_message: null,
      updated_at: null,
      platform_default_model: 'qwen3-vl-flash',
      platform_default_base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      platform_default_available: true
    }
  ]
}

const mockUsage: UsageAnalyticsResponse = {
  timezone: 'Asia/Shanghai',
  granularity: '1d',
  range_start: '2026-12-12',
  range_end: '2026-12-18',
  kpis: {
    total_tokens: 1200,
    input_tokens: 800,
    output_tokens: 400,
    reasoning_tokens: 0,
    cache_hit_tokens: 100,
    total_requests: 6,
    estimated_cost_usd: 0.01,
    byok_token_ratio: 0,
    cache_hit_ratio: 0.08,
    unreported_usage_requests: 0,
    has_any_history: true
  },
  quota: {
    has_platform_quota: true,
    period_label: '本月',
    used_tokens: 1200,
    limit_tokens: 500_000,
    usage_ratio: 0.0024
  },
  series: [],
  breakdown_by_purpose: [],
  breakdown_by_source: [],
  available_models: []
}

vi.mock('@renderer/services/startupService', () => ({
  ensureBackendReady: vi.fn(async () => ({
    status: 'ready',
    service: 'backend_cloud',
    debug_enabled: false
  }))
}))

vi.mock('@renderer/services/authSessionState', () => ({
  resolveSessionState: vi.fn(async () => 'active'),
  ensureCurrentUser: vi.fn(async () => mockUser)
}))

vi.mock('@renderer/services/authSessionStateStore', () => ({
  getCachedCurrentUser: vi.fn(() => mockUser),
  cacheCurrentUser: vi.fn(),
  getCachedSessionState: vi.fn(() => 'active'),
  cacheSessionState: vi.fn()
}))

vi.mock('@renderer/services/authService', () => ({
  getCurrentUserMe: vi.fn(async () => mockUser),
  logout: vi.fn(async () => undefined),
  updateCurrentUserProfile: vi.fn(async () => mockUser),
  uploadCurrentUserAvatar: vi.fn(async () => mockUser),
  deleteCurrentUserAvatar: vi.fn(async () => mockUser),
  changePassword: vi.fn(async () => undefined),
  updatePasswordResetSecurity: vi.fn(async () => undefined),
  login: vi.fn(async () => undefined),
  register: vi.fn(async () => undefined),
  getPasswordResetQuestion: vi.fn(async () => ({ question: '你的城市？' })),
  confirmPasswordReset: vi.fn(async () => undefined)
}))

vi.mock('@renderer/services/characterService', () => ({
  resolveCharacterLive2DModelId: vi.fn(() => 'default'),
  getCharacterList: vi.fn(async () => [mockCharacter]),
  getCharacterChatList: vi.fn(async () => [
    {
      ...mockCharacter,
      conversation_id: 1,
      last_message_content: '你好呀',
      last_message_at: '2026-12-18T14:00:00Z'
    }
  ]),
  getCharacterDetail: vi.fn(async () => structuredClone(mockCharacter)),
  createCharacter: vi.fn(async () => structuredClone(mockCharacter)),
  updateCharacter: vi.fn(async () => structuredClone(mockCharacter)),
  uploadCharacterAvatar: vi.fn(async () => structuredClone(mockCharacter)),
  deleteCharacterAvatar: vi.fn(async () => structuredClone(mockCharacter)),
  deleteCharacter: vi.fn(async () => ({ deleted: true }))
}))

vi.mock('@renderer/services/conversationService', () => ({
  getConversationMessagesByCharacter: vi.fn(async () => ({
    conversation: {
      id: 1,
      user_id: 1,
      character_id: mockCharacter.id,
      channel: 'chat' as const,
      last_message_content: null,
      last_message_at: null
    },
    messages: [],
    has_more: false,
    next_before_id: null
  })),
  sendConversationMessageByCharacter: vi.fn(async () => ({ queued: true })),
  clearConversationMessagesByCharacter: vi.fn(async () => ({ cleared: true }))
}))

vi.mock('@renderer/services/llmSettingsService', () => ({
  getLlmSettingsOverview: vi.fn(async () => structuredClone(mockOverview)),
  updateLlmRouting: vi.fn(async () => structuredClone(mockOverview)),
  upsertLlmSlot: vi.fn(),
  testLlmSlot: vi.fn(),
  deleteLlmSlot: vi.fn(),
  getUsageAnalytics: vi.fn(async () => structuredClone(mockUsage)),
  exportUsageCsv: vi.fn()
}))

vi.mock('@renderer/services/memoryService', () => ({
  getMemorySnapshot: vi.fn(async () => ({
    relationship_events: [],
    user_profile_facts: [],
    explicit_notes: []
  })),
  updateMemoryStatus: vi.fn(),
  updateRelationshipEvent: vi.fn(),
  deleteRelationshipEvent: vi.fn(),
  updateUserProfileFact: vi.fn(),
  deleteUserProfileFact: vi.fn(),
  updateExplicitNote: vi.fn(),
  deleteExplicitNote: vi.fn()
}))

vi.mock('@renderer/services/lorebookService', () => ({
  getLorebookEntries: vi.fn(async () => []),
  createLorebookEntry: vi.fn(),
  updateLorebookEntry: vi.fn(),
  deleteLorebookEntry: vi.fn()
}))

vi.mock('@renderer/services/debugService', () => ({
  getCharacterPromptReports: vi.fn(async () => []),
  getPromptReport: vi.fn(),
  getLLMRawOutput: vi.fn(),
  getCharacterScreenObservationDebugReports: vi.fn(async () => []),
  getCharacterLive2DProactiveTasks: vi.fn(async () => []),
  getCharacterLive2DProactiveTask: vi.fn()
}))

vi.mock('@renderer/services/chatStreamManager', () => ({
  chatStreamManager: {
    setAuthRecoveryHandler: vi.fn(),
    onStateChange: vi.fn(() => () => undefined),
    subscribe: vi.fn(() => () => undefined),
    getState: vi.fn(() => 'closed'),
    disconnect: vi.fn(),
    connect: vi.fn()
  },
  parseChatStreamEvent: vi.fn(() => null)
}))

import App from '@renderer/App.vue'
import MainLayout from '@renderer/layouts/index.vue'
import { chatWorkspaceStore } from '@renderer/stores/chatWorkspaceStore'
import { resetConfirmDialogs } from '@renderer/utils/uiFeedback'
import ForgotPassword from '@renderer/views/Auth/ForgotPassword.vue'
import Login from '@renderer/views/Auth/Login.vue'
import Register from '@renderer/views/Auth/Register.vue'
import ContactsView from '@renderer/views/Contacts/index.vue'
import DebugWorkspace from '@renderer/views/Contacts/components/DebugWorkspace.vue'
import ProfileCreateView from '@renderer/views/Contacts/ProfileCreate.vue'
import DashboardView from '@renderer/views/Dashboard/index.vue'
import Live2DPreview from '@renderer/views/Live2DPreview/index.vue'
import ProfileSettings from '@renderer/views/Profile/Settings.vue'

function installWindowApiStub(): {
  setPaused: ReturnType<typeof vi.fn>
} {
  let screenObservationPaused = false
  const setPaused = vi.fn(async (paused: boolean) => {
    screenObservationPaused = paused
    return screenObservationPaused
  })

  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      platform: 'win32',
      auth: {
        onSessionEnded: vi.fn(() => () => undefined)
      },
      mainWindow: {
        getState: vi.fn(async () => ({ maximized: false })),
        onStateChanged: vi.fn(() => () => undefined),
        onCloseRequested: vi.fn(() => () => undefined),
        ackCloseRequest: vi.fn(async () => undefined),
        resolveCloseRequest: vi.fn(async () => ({ accepted: true })),
        onNavigate: vi.fn(() => () => undefined),
        minimize: vi.fn(),
        toggleMaximize: vi.fn(),
        close: vi.fn(),
        completeStartup: vi.fn(async () => undefined),
        getCloseBehavior: vi.fn(async () => 'ask'),
        setCloseBehavior: vi.fn(async (behavior: string) => behavior)
      },
      chatStream: {
        reportStatus: vi.fn(),
        forward: vi.fn(),
        getStatus: vi.fn(async () => 'closed'),
        onEvent: vi.fn(() => () => undefined)
      },
      live2dPet: {
        getSyncSnapshot: vi.fn(async () => ({
          visible: false,
          alwaysOnTop: true,
          gravityEnabled: false,
          scaleMultiplier: 1,
          context: { characterId: null, modelId: 'default', emotion: 'calm' },
          rendererPreferences: {
            rendererMode: 'auto',
            defaultPixelStyle: 'cat',
            pixelStyleOverride: null
          },
          screenObservationPaused: false
        })),
        onStateSync: vi.fn(() => () => undefined),
        onCommand: vi.fn(() => () => undefined),
        onOpenMainChat: vi.fn(() => () => undefined),
        sendCommand: vi.fn(),
        setRendererPreferences: vi.fn(async () => ({
          rendererMode: 'auto',
          defaultPixelStyle: 'cat',
          pixelStyleOverride: null
        })),
        setAlwaysOnTop: vi.fn(async () => ({
          visible: false,
          alwaysOnTop: true,
          gravityEnabled: false,
          scaleMultiplier: 1
        })),
        setGravityEnabled: vi.fn(async () => ({
          visible: false,
          alwaysOnTop: true,
          gravityEnabled: false,
          scaleMultiplier: 1
        })),
        setScale: vi.fn(async () => ({
          visible: false,
          alwaysOnTop: true,
          gravityEnabled: false,
          scaleMultiplier: 1
        })),
        resetPosition: vi.fn(async () => undefined),
        toggle: vi.fn(async () => ({
          visible: true,
          alwaysOnTop: true,
          gravityEnabled: false,
          scaleMultiplier: 1
        })),
        open: vi.fn(async () => undefined)
      },
      screenObservation: {
        setPaused,
        getSettings: vi.fn(async () => ({
          enabled: false,
          targetMode: 'active_window',
          selectedWindowSourceId: null,
          selectedWindowTitle: null,
          selectedWindowAppName: null,
          intervalSeconds: 10
        })),
        updateSettings: vi.fn(async (patch: Record<string, unknown>) => patch),
        listWindows: vi.fn(async () => []),
        clearSessionGrants: vi.fn(async () => undefined)
      }
    }
  })

  return { setPaused }
}

function createAcceptanceRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/',
        component: MainLayout,
        redirect: '/dashboard',
        children: [
          { path: 'dashboard', name: 'dashboard', component: DashboardView },
          { path: 'contacts', name: 'contacts', component: ContactsView },
          {
            path: 'contacts/:characterId/profile/create',
            name: 'character-profile-create',
            component: ProfileCreateView
          },
          { path: 'live2d', name: 'live2d-preview', component: Live2DPreview },
          {
            path: 'profile',
            name: 'profile-home',
            redirect: { name: 'profile-settings', query: { tab: 'profile' } }
          },
          { path: 'profile/settings', name: 'profile-settings', component: ProfileSettings }
        ]
      },
      { path: '/login', name: 'login', component: Login, meta: { guestOnly: true } },
      { path: '/register', name: 'register', component: Register, meta: { guestOnly: true } },
      {
        path: '/forgot-password',
        name: 'forgot-password',
        component: ForgotPassword,
        meta: { guestOnly: true }
      }
    ]
  })
}

const commonGlobalStubs = {
  PixelPetStage: true,
  PixelPetThumbnail: true,
  AvatarCropDialog: true,
  UsageLineChart: true
}

describe('Black-box acceptance: Transition stability, KeepAlive & R4 layout invariants', () => {
  beforeEach(() => {
    resetConfirmDialogs()
    installWindowApiStub()
    chatWorkspaceStore.reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps shell and sidebar stationary across primary route switches, disables full-screen out-in transitions, and preserves DashboardView via KeepAlive', async () => {
    const router = createAcceptanceRouter()
    await router.push('/dashboard')
    await router.isReady()

    const wrapper = mount(App, {
      global: {
        plugins: [router],
        stubs: commonGlobalStubs
      }
    })
    await flushPromises()

    const shellEl = wrapper.find('.main-window-shell').element
    const sidebarEl = wrapper.find('aside.sidebar-rail').element
    const dashboardEl = wrapper.find('.dashboard-shell').element

    // Mutate observable state inside DashboardView (friend search query input) to verify KeepAlive preservation
    const friendSearchInput = wrapper.find(
      '.dashboard-shell input[type="search"], .dashboard-shell input'
    )
    expect(friendSearchInput.exists()).toBe(true)
    await friendSearchInput.setValue('KeepAliveProbe')

    // Primary route transitions swap immediately without full-screen out-in leave phases
    const primaryRoutes = ['/contacts', '/live2d', '/profile', '/profile/settings'] as const
    const expectedMarkers: Record<(typeof primaryRoutes)[number], string> = {
      '/contacts': '.contacts-page',
      '/live2d': '.workbench-shell',
      '/profile': '.profile-page',
      '/profile/settings': '.profile-page'
    }

    for (const target of primaryRoutes) {
      await router.push(target)
      await flushPromises()

      expect(wrapper.find(expectedMarkers[target]).exists()).toBe(true)
      if (target === '/profile') {
        expect(router.currentRoute.value.name).toBe('profile-settings')
        expect(router.currentRoute.value.query.tab).toBe('profile')
      }
      expect(wrapper.find('.route-page-leave-active').exists()).toBe(false)
      expect(wrapper.find('.content-page-leave-active').exists()).toBe(false)
      expect(wrapper.find('.main-window-shell').element).toBe(shellEl)
      expect(wrapper.find('aside.sidebar-rail').element).toBe(sidebarEl)
    }

    // Returning to /dashboard restores the exact cached DashboardView DOM & input state
    await router.push('/dashboard')
    await flushPromises()
    expect(wrapper.find('.dashboard-shell').element).toBe(dashboardEl)
    const restoredInput = wrapper.find(
      '.dashboard-shell input[type="search"], .dashboard-shell input'
    ).element as HTMLInputElement
    expect(restoredInput.value).toBe('KeepAliveProbe')

    wrapper.unmount()
  })

  it('preserves Settings top identity card, floating card layout, and SettingsSidebar instance across all 5 ?tab= switches (R4 + R2)', async () => {
    const router = createAcceptanceRouter()
    await router.push('/profile/settings?tab=profile')
    await router.isReady()

    const wrapper = mount(App, {
      global: {
        plugins: [router],
        stubs: commonGlobalStubs
      }
    })
    await flushPromises()

    const profilePageEl = wrapper.find('.profile-page').element
    const profileShellEl = wrapper.find('.profile-shell').element
    const profileHeaderEl = wrapper.find('.profile-header').element
    const settingsLayoutEl = wrapper.find('.settings-layout').element
    const settingsSidebarEl = wrapper.find('.settings-side').element

    // Unified Settings header with zero back-to-home ping-pong + read-only account metadata
    expect(profileHeaderEl.textContent?.trim()).toBe('设置')
    expect(wrapper.find('.profile-header button').exists()).toBe(false)
    expect(wrapper.find('.account-meta').text()).toContain('echomate_tester')
    expect(wrapper.find('.zodiac-pill').text()).toContain('水瓶座')

    const tabs: Array<{ tab: string; markerText: string }> = [
      { tab: 'security', markerText: '修改密码' },
      { tab: 'desktop', markerText: '外观主题' },
      { tab: 'ai-config', markerText: '自定义密钥路由策略' },
      { tab: 'usage', markerText: '用量统计' },
      { tab: 'profile', markerText: '修改昵称' }
    ]

    for (const { tab, markerText } of tabs) {
      await router.replace({ name: 'profile-settings', query: { tab } })
      await flushPromises()

      // Outer Settings page, top card, and sidebar NEVER remount on query change
      expect(wrapper.find('.profile-page').element).toBe(profilePageEl)
      expect(wrapper.find('.profile-shell').element).toBe(profileShellEl)
      expect(wrapper.find('.profile-header').element).toBe(profileHeaderEl)
      expect(wrapper.find('.settings-layout').element).toBe(settingsLayoutEl)
      expect(wrapper.find('.settings-side').element).toBe(settingsSidebarEl)

      // Only inner panel swaps cleanly
      expect(wrapper.find('.settings-panel').text()).toContain(markerText)
    }

    wrapper.unmount()
  })

  it('provides 1-click Settings navigation and bottom-left Account Popover on the sidebar rail', async () => {
    const { setPaused } = installWindowApiStub()
    const router = createAcceptanceRouter()
    await router.push('/dashboard')
    await router.isReady()

    const wrapper = mount(App, {
      global: {
        plugins: [router],
        stubs: commonGlobalStubs
      }
    })
    await flushPromises()

    // Top navigation links
    expect(wrapper.find('.sidebar-rail a[aria-label="对话"]').exists()).toBe(true)
    expect(wrapper.find('.sidebar-rail a[aria-label="伙伴管理"]').exists()).toBe(true)
    expect(wrapper.find('.sidebar-rail a[aria-label="桌宠工作台"]').exists()).toBe(true)

    // Privacy toggle & status dot
    const privacyBtn = wrapper.find('.sidebar-rail button.privacy-btn')
    expect(privacyBtn.exists()).toBe(true)
    expect(privacyBtn.find('.privacy-dot').exists()).toBe(true)
    await privacyBtn.trigger('click')
    await flushPromises()
    expect(setPaused).toHaveBeenCalledWith(true)
    expect(privacyBtn.find('.privacy-dot').classes()).toContain('paused')

    // 1-click direct Settings button
    const settingsBtn = wrapper.find('.sidebar-rail button[aria-label="设置"]')
    expect(settingsBtn.exists()).toBe(true)
    await settingsBtn.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('profile-settings')
    expect(router.currentRoute.value.query.tab).toBe('desktop')
    expect(settingsBtn.classes()).toContain('active')

    // Bottom-left Account Popover
    const accountBtn = wrapper.find('.sidebar-rail button[aria-label="账号菜单"]')
    expect(accountBtn.exists()).toBe(true)
    await accountBtn.trigger('click')
    const popover = wrapper.find('.account-popover')
    expect(popover.classes()).toContain('visible')
    expect(popover.find('.account-header').text()).toContain('EchoMate')
    expect(popover.find('.account-header').text()).toContain('@echomate_tester')
    expect(popover.find('.account-header').text()).toContain('水瓶座')

    const menuItems = popover.findAll('.dropdown-item').map((n) => n.text())
    expect(menuItems).toEqual(['个人资料', '用量统计', '退出登录'])

    await popover.findAll('.dropdown-item')[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('profile-settings')
    expect(router.currentRoute.value.query.tab).toBe('profile')
    expect(popover.classes()).not.toContain('visible')

    wrapper.unmount()
  })

  it('keeps headers/stages stationary during scoped tab switches in Live2DPreview and Contacts ProfileCreate, and swaps Auth routes cleanly', async () => {
    const router = createAcceptanceRouter()
    await router.push('/live2d')
    await router.isReady()

    const wrapper = mount(App, {
      global: {
        plugins: [router],
        stubs: commonGlobalStubs
      }
    })
    await flushPromises()

    // 1. Live2DPreview scoped inspector tab switch
    const topbarEl = wrapper.find('.workbench-topbar').element
    const stageEl = wrapper.find('.stage-column').element
    const tabsBarEl = wrapper.find('.inspector-tabs-bar').element
    expect(wrapper.find('.inspector-tip-box').exists()).toBe(true)

    const inspectorTabs = wrapper.findAll('.recessed-tabs button[role="tab"]')
    expect(inspectorTabs.length).toBe(2)
    await inspectorTabs[1].trigger('click')
    await flushPromises()

    expect(wrapper.find('.workbench-topbar').element).toBe(topbarEl)
    expect(wrapper.find('.stage-column').element).toBe(stageEl)
    expect(wrapper.find('.inspector-tabs-bar').element).toBe(tabsBarEl)
    expect(wrapper.find('.inspector-body').text()).toContain('桌面缩放比例')

    await inspectorTabs[0].trigger('click')
    await flushPromises()
    expect(wrapper.find('.inspector-tip-box').exists()).toBe(true)

    // 2. Contacts/ProfileCreate scoped tab switch + query stability
    await router.push('/contacts/101/profile/create')
    await flushPromises()

    const configHeaderEl = wrapper.find('.config-header').element
    const configTabsEl = wrapper.find('.config-side .tabs').element
    const configActionsEl = wrapper.find('.config-side footer.actions').element

    const basicTabBtn = wrapper
      .findAll('.config-side .tabs button.tab')
      .find((b) => b.text().includes('基础配置'))
    expect(basicTabBtn).toBeDefined()
    await basicTabBtn!.trigger('click')
    await vi.dynamicImportSettled()
    await flushPromises()

    expect(wrapper.find('.config-header').element).toBe(configHeaderEl)
    expect(wrapper.find('.config-side .tabs').element).toBe(configTabsEl)
    expect(wrapper.find('.config-side footer.actions').element).toBe(configActionsEl)
    expect(wrapper.find('.config-tab-body').text()).toContain('助理名称')

    // Query param update on ProfileCreate does not remount ProfileCreate
    await router.replace({
      name: 'character-profile-create',
      params: { characterId: '101' },
      query: { from: 'dashboard' }
    })
    await flushPromises()
    expect(wrapper.find('.config-header').element).toBe(configHeaderEl)

    wrapper.unmount()
  })

  it('switches Auth routes (/login <-> /register <-> /forgot-password) without blocking full-screen route transitions', async () => {
    const authModule = await import('@renderer/services/authSessionState')
    vi.mocked(authModule.resolveSessionState).mockResolvedValue('expired')

    const router = createAcceptanceRouter()
    await router.push('/login')
    await router.isReady()

    const wrapper = mount(App, {
      global: {
        plugins: [router],
        stubs: commonGlobalStubs
      }
    })
    await flushPromises()

    expect(wrapper.find('.auth-card').attributes('aria-label')).toBe('登录')
    expect(wrapper.find('.auth-card h2').text()).toBe('账号登录')
    expect(wrapper.find('.route-page-leave-active').exists()).toBe(false)

    await router.push('/register')
    await flushPromises()
    expect(wrapper.find('.auth-card').attributes('aria-label')).toBe('创建账号')
    expect(wrapper.find('.auth-card h2').text()).toBe('先设一个账号')
    expect(wrapper.find('.route-page-leave-active').exists()).toBe(false)

    await router.push('/forgot-password')
    await flushPromises()
    expect(wrapper.find('.auth-card').attributes('aria-label')).toBe('找回密码')
    expect(wrapper.find('.route-page-leave-active').exists()).toBe(false)

    wrapper.unmount()
  })

  it('keeps DebugWorkspace KeepAlive state intact across tab switches without dual-DOM stacking in .workspace-content', async () => {
    const wrapper = mount(DebugWorkspace, {
      props: { characterId: 101 },
      global: {
        stubs: {
          transition: false
        }
      }
    })
    await flushPromises()

    const contentEl = wrapper.find('.workspace-content').element
    expect(wrapper.findAll('.workspace-content > section').length).toBe(1)
    const promptSectionEl = contentEl.querySelector(':scope > section')
    expect(promptSectionEl).not.toBeNull()

    const promptInput = wrapper.find('.workspace-content input[type="text"]')
    expect(promptInput.exists()).toBe(true)
    await promptInput.setValue('trace-keepalive-123')

    // Switch to 主动任务 (async component) -> mode="out-in" never stacks 2 sibling <section> nodes
    const navButtons = wrapper.findAll('.workspace-nav-item')
    expect(navButtons.length).toBe(3)
    await navButtons[1].trigger('click')
    expect(wrapper.findAll('.workspace-content > section').length).toBeLessThanOrEqual(1)
    await vi.dynamicImportSettled()
    await vi.waitFor(
      () => {
        expect(wrapper.findAll('.workspace-content > section').length).toBe(1)
        expect(contentEl.querySelector(':scope > section')?.className).toContain(
          'live2d-event-debug'
        )
      },
      { timeout: 1000 }
    )
    await flushPromises()
    expect(contentEl.querySelector(':scope > section')).not.toBe(promptSectionEl)

    // Switch to 屏幕观察 (async component)
    await navButtons[2].trigger('click')
    expect(wrapper.findAll('.workspace-content > section').length).toBeLessThanOrEqual(1)
    await vi.dynamicImportSettled()
    await vi.waitFor(
      () => {
        expect(wrapper.findAll('.workspace-content > section').length).toBe(1)
        expect(contentEl.querySelector(':scope > section')?.className).toContain('screen-debug')
      },
      { timeout: 1000 }
    )
    await flushPromises()

    // Return to Prompt 与模型 -> KeepAlive restores exact cached section node & input state
    await navButtons[0].trigger('click')
    await vi.waitFor(
      () => {
        expect(wrapper.findAll('.workspace-content > section').length).toBe(1)
        expect(contentEl.querySelector(':scope > section')).toBe(promptSectionEl)
      },
      { timeout: 1000 }
    )
    await flushPromises()
    expect(
      (wrapper.find('.workspace-content input[type="text"]').element as HTMLInputElement).value
    ).toBe('trace-keepalive-123')

    wrapper.unmount()
  })
})
