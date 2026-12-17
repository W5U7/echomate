<template>
  <AuthLayout
    labelled-by="login-title"
    title="欢迎回来"
    preview-title="桌面伙伴"
    :preview-time="previewTime"
    :preview-primary="previewHello"
    preview-secondary="我一直在这儿等你。"
    card-label="登录"
    eyebrow="账号登录"
    heading="欢迎回来"
    mode="会话"
  >
    <form class="auth-form" @submit.prevent="handleSubmit">
      <label class="field">
        <span>账号</span>
        <div class="input-shell">
          <User class="field-icon" />
          <input
            id="account"
            v-model="form.account"
            type="text"
            placeholder="请输入账号（4-32 位字母、数字、_ 或 -）"
            autocomplete="username"
            :disabled="loading"
          />
        </div>
      </label>

      <label class="field">
        <span>密码</span>
        <div class="input-shell">
          <Lock class="field-icon" />
          <input
            id="password"
            v-model="form.password"
            :type="showPassword ? 'text' : 'password'"
            placeholder="请输入密码"
            autocomplete="current-password"
            :disabled="loading"
          />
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
      </label>

      <div class="form-tools">
        <button type="button" class="link-btn" :disabled="loading" @click="goToForgotPassword">
          忘记密码？
        </button>
      </div>

      <p v-if="errorMessage" class="error">{{ errorMessage }}</p>

      <button class="submit-btn" type="submit" :disabled="loading">
        {{ loading ? '登录中...' : '进入 EchoMate' }}
      </button>

      <div class="links">
        <span>还没有账号？</span>
        <button type="button" class="link-btn" :disabled="loading" @click="goToRegister">
          创建账号
        </button>
      </div>
    </form>
  </AuthLayout>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Hide, Lock, User, View } from '@element-plus/icons-vue'

import AuthLayout from '@renderer/views/Auth/components/AuthLayout.vue'
import { login } from '@renderer/services/authService'
import { activateSession } from '@renderer/services/sessionCoordinator'
import { getErrorMessage } from '@renderer/utils'
import { resolvePostAuthRedirect } from '@renderer/utils/authRedirect'
import { formatClockTime, resolveLoginHello } from '@renderer/views/Auth/loginGreeting'

const router = useRouter()
const route = useRoute()
const now = new Date()
const previewHello = resolveLoginHello(now)
const previewTime = formatClockTime(now)

const form = reactive({
  account: '',
  password: ''
})

const loading = ref(false)
const showPassword = ref(false)
const errorMessage = ref('')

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
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '登录验证失败，请重试')
  } finally {
    loading.value = false
  }
}

function goToRegister(): void {
  if (loading.value) return
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : undefined
  void router.push({ name: 'register', query: redirect ? { redirect } : undefined })
}

function goToForgotPassword(): void {
  if (loading.value) return
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : undefined
  void router.push({ name: 'forgot-password', query: redirect ? { redirect } : undefined })
}
</script>
