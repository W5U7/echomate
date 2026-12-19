<template>
  <AuthLayout
    labelled-by="login-title"
    title="欢迎回来"
    preview-title="桌面伙伴"
    :preview-time="previewTime"
    :preview-primary="previewHello"
    preview-secondary="我一直在这儿等你。"
    preview-foot="桌面陪伴 · 随时在线"
    card-label="登录"
    eyebrow="EchoMate"
    heading="账号登录"
    subtitle="输入账号，继续与你的伙伴对话"
  >
    <form class="auth-form em-panel-enter" @submit.prevent="handleSubmit">
      <div class="field">
        <div class="field-head">
          <label for="account">账号</label>
        </div>
        <div class="input-shell">
          <User class="field-icon" />
          <input
            id="account"
            ref="accountInputRef"
            v-model="form.account"
            type="text"
            placeholder="请输入账号（4-32 位字母、数字、_ 或 -）"
            autocomplete="username"
            :disabled="loading"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-head">
          <label for="password">密码</label>
          <button type="button" class="link-btn" :disabled="loading" @click="goToForgotPassword">
            忘记密码？
          </button>
        </div>
        <div class="input-shell" :class="{ 'has-caps': capsLockOn }">
          <Lock class="field-icon" />
          <input
            id="password"
            ref="passwordInputRef"
            v-model="form.password"
            :type="showPassword ? 'text' : 'password'"
            placeholder="请输入密码"
            autocomplete="current-password"
            :disabled="loading"
            @keydown="handlePasswordKeyEvent"
            @keyup="handlePasswordKeyEvent"
            @blur="capsLockOn = false"
          />
          <span v-if="capsLockOn" class="caps-pill">Caps</span>
          <button
            type="button"
            class="toggle-btn"
            :aria-label="showPassword ? '隐藏密码' : '显示密码'"
            :disabled="loading"
            @click="showPassword = !showPassword"
          >
            <component :is="showPassword ? Hide : View" class="toggle-icon" />
          </button>
        </div>
      </div>

      <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>

      <button class="submit-btn" type="submit" :disabled="loading">
        <span v-if="loading" class="btn-spinner" aria-hidden="true"></span>
        <span>{{ loading ? '登录中...' : '进入 EchoMate' }}</span>
      </button>

      <div class="links">
        <span>还没有账号？</span>
        <button type="button" class="link-btn" :disabled="loading" @click="goToRegister">
          创建账号
        </button>
      </div>
    </form>

    <div class="server-switch-box">
      <div class="server-switch-summary">
        <span class="server-switch-label" :title="currentApiOrigin">
          服务器：{{ currentApiOrigin }}
        </span>
        <button
          type="button"
          class="link-btn"
          :disabled="loading"
          @click="showServerConfig = !showServerConfig"
        >
          {{ showServerConfig ? '收起' : '切换服务器' }}
        </button>
      </div>
      <ServerConnectionForm
        v-if="showServerConfig"
        compact
        submit-label="应用服务器"
        @saved="handleServerOriginSaved"
      />
    </div>
  </AuthLayout>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Hide, Lock, User, View } from '@element-plus/icons-vue'

import ServerConnectionForm from '@renderer/components/ServerConnectionForm.vue'
import { getApiOrigin } from '@renderer/config/runtime'
import AuthLayout from '@renderer/views/Auth/components/AuthLayout.vue'
import { login } from '@renderer/services/authService'
import { activateSession } from '@renderer/services/sessionCoordinator'
import { getErrorMessage } from '@renderer/utils'
import { resolvePostAuthRedirect } from '@renderer/utils/authRedirect'
import { notifyWelcomeBack } from '@renderer/utils/companionFeedback'
import { notify } from '@renderer/utils/uiFeedback'
import { formatClockTime, resolveLoginHello } from '@renderer/views/Auth/loginGreeting'

const router = useRouter()
const route = useRoute()
const now = new Date()
const previewHello = resolveLoginHello(now)
const previewTime = formatClockTime(now)

const initialAccount = typeof route.query.account === 'string' ? route.query.account.trim() : ''

const form = reactive({
  account: initialAccount,
  password: ''
})

const accountInputRef = ref<HTMLInputElement | null>(null)
const passwordInputRef = ref<HTMLInputElement | null>(null)
const loading = ref(false)
const showPassword = ref(false)
const capsLockOn = ref(false)
const errorMessage = ref('')
const showServerConfig = ref(false)
const currentApiOrigin = computed(() => getApiOrigin())

watch(
  () => [form.account, form.password],
  () => {
    if (errorMessage.value) errorMessage.value = ''
  }
)

onMounted(() => {
  void nextTick(() => {
    if (form.account) {
      passwordInputRef.value?.focus()
    } else {
      accountInputRef.value?.focus()
    }
  })
})

function handlePasswordKeyEvent(event: KeyboardEvent): void {
  capsLockOn.value = event.getModifierState?.('CapsLock') ?? false
}

function buildNavQuery(): Record<string, string> | undefined {
  const query: Record<string, string> = {}
  if (typeof route.query.redirect === 'string' && route.query.redirect) {
    query.redirect = route.query.redirect
  }
  const account = form.account.trim()
  if (account) {
    query.account = account
  }
  return Object.keys(query).length ? query : undefined
}

async function handleSubmit(): Promise<void> {
  if (loading.value) return

  if (!form.account.trim() || !form.password) {
    errorMessage.value = '请填写完整的登录信息'
    return
  }

  loading.value = true
  errorMessage.value = ''
  try {
    const session = await login({
      account: form.account.trim(),
      password: form.password
    })
    activateSession(session.user)
    await router.push(resolvePostAuthRedirect(route.query.redirect))
    notifyWelcomeBack(session.user)
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '登录验证失败，请重试')
  } finally {
    loading.value = false
  }
}

function goToRegister(): void {
  if (loading.value) return
  void router.push({ name: 'register', query: buildNavQuery() })
}

function handleServerOriginSaved(payload: { origin: string; changed: boolean }): void {
  errorMessage.value = ''
  showServerConfig.value = false
  if (payload.changed) {
    notify.success(`已切换后端服务器至 ${payload.origin}`)
  }
}

function goToForgotPassword(): void {
  if (loading.value) return
  void router.push({ name: 'forgot-password', query: buildNavQuery() })
}
</script>

<style scoped>
.server-switch-box {
  margin-top: 20px;
  padding-top: 12px;
  border-top: 1px dashed var(--em-border);
  display: grid;
  gap: 10px;
}

.server-switch-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--em-muted);
}

.server-switch-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
