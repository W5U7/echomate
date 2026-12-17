<template>
  <AuthLayout
    labelled-by="forgot-title"
    title="重新打开你的会话"
    preview-title="密码找回"
    preview-time="Secure"
    preview-primary="先确认是你本人。"
    preview-secondary="答对密保后就能重设密码。"
    card-label="找回密码"
    eyebrow="找回密码"
    :heading="cardTitle"
    :mode="modeText"
  >
    <form v-if="step === 'account'" class="auth-form" @submit.prevent="handleQuestionSubmit">
      <label class="field">
        <span>账号</span>
        <div class="input-shell">
          <User class="field-icon" />
          <input
            v-model="form.account"
            type="text"
            placeholder="请输入注册账号"
            autocomplete="username"
            :disabled="loading"
          />
        </div>
      </label>

      <p v-if="errorMessage" class="error">{{ errorMessage }}</p>

      <button class="submit-btn" type="submit" :disabled="loading">
        {{ loading ? '查询中...' : '查看密保问题' }}
      </button>

      <div class="links">
        <span>想起来了？</span>
        <button type="button" class="link-btn" :disabled="loading" @click="goToLogin">
          返回登录
        </button>
      </div>
    </form>

    <form v-else-if="step === 'reset'" class="auth-form" @submit.prevent="handleResetSubmit">
      <div class="question-box">
        <span>密保问题</span>
        <strong>{{ passwordResetQuestion }}</strong>
      </div>

      <label class="field">
        <span>密保答案</span>
        <div class="input-shell">
          <Lock class="field-icon" />
          <input
            v-model="form.passwordResetAnswer"
            :type="showRecoveryAnswer ? 'text' : 'password'"
            placeholder="请输入密保答案"
            autocomplete="off"
            :disabled="loading"
          />
          <button
            type="button"
            class="toggle-btn"
            :aria-label="showRecoveryAnswer ? '隐藏密保答案' : '显示密保答案'"
            :disabled="loading"
            @click="showRecoveryAnswer = !showRecoveryAnswer"
          >
            <component :is="showRecoveryAnswer ? Hide : View" class="toggle-icon" />
          </button>
        </div>
      </label>

      <label class="field">
        <span>新密码</span>
        <div class="input-shell">
          <Lock class="field-icon" />
          <input
            v-model="form.newPassword"
            :type="showPassword ? 'text' : 'password'"
            placeholder="至少 8 位，且不能为纯数字"
            autocomplete="new-password"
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

      <label class="field">
        <span>确认新密码</span>
        <div class="input-shell">
          <Lock class="field-icon" />
          <input
            v-model="form.confirmPassword"
            :type="showPassword ? 'text' : 'password'"
            placeholder="请再次输入新密码"
            autocomplete="new-password"
            :disabled="loading"
          />
        </div>
      </label>

      <p v-if="errorMessage" class="error">{{ errorMessage }}</p>

      <button class="submit-btn" type="submit" :disabled="loading">
        {{ loading ? '重置中...' : '重置密码' }}
      </button>

      <div class="links">
        <button type="button" class="link-btn" :disabled="loading" @click="backToAccountStep">
          换一个账号
        </button>
        <span>|</span>
        <button type="button" class="link-btn" :disabled="loading" @click="goToLogin">
          返回登录
        </button>
      </div>
    </form>

    <div v-else class="done-panel">
      <div class="done-mark">
        <Lock class="done-icon" />
      </div>
      <strong>密码已重置</strong>
      <p>请使用新密码重新登录 EchoMate。</p>
      <button class="submit-btn" type="button" @click="goToLogin">返回登录</button>
    </div>
  </AuthLayout>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Hide, Lock, User, View } from '@element-plus/icons-vue'

import AuthLayout from '@renderer/views/Auth/components/AuthLayout.vue'
import { confirmPasswordReset, getPasswordResetQuestion } from '@renderer/services/authService'
import { getErrorMessage } from '@renderer/utils'
import {
  ACCOUNT_PATTERN,
  passwordPolicyMessage,
  violatesPasswordPolicy
} from '@renderer/utils/authPolicy'

type ResetStep = 'account' | 'reset' | 'done'

const router = useRouter()
const route = useRoute()

const step = ref<ResetStep>('account')
const loading = ref(false)
const showPassword = ref(false)
const showRecoveryAnswer = ref(false)
const errorMessage = ref('')
const passwordResetQuestion = ref('')

const form = reactive({
  account: '',
  passwordResetAnswer: '',
  newPassword: '',
  confirmPassword: ''
})

const cardTitle = computed(() => {
  if (step.value === 'account') return '确认账号'
  if (step.value === 'reset') return '设置新密码'
  return '完成'
})

const modeText = computed(() => {
  if (step.value === 'account') return '1 / 2'
  if (step.value === 'reset') return '2 / 2'
  return '完成'
})

async function handleQuestionSubmit(): Promise<void> {
  if (loading.value) return

  const account = form.account.trim()
  if (!ACCOUNT_PATTERN.test(account)) {
    errorMessage.value = '账号长度需为 4-32 位，且只能包含字母、数字、下划线或连字符'
    return
  }

  loading.value = true
  errorMessage.value = ''
  try {
    const data = await getPasswordResetQuestion({ account })
    form.account = data.account
    passwordResetQuestion.value = data.password_reset_question
    step.value = 'reset'
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '查询密保问题失败')
  } finally {
    loading.value = false
  }
}

async function handleResetSubmit(): Promise<void> {
  if (loading.value) return

  const answer = form.passwordResetAnswer.trim()
  if (!answer) {
    errorMessage.value = '请输入密保答案'
    return
  }
  if (violatesPasswordPolicy(form.newPassword)) {
    errorMessage.value = passwordPolicyMessage('新密码')
    return
  }
  if (form.newPassword !== form.confirmPassword) {
    errorMessage.value = '两次输入的新密码不一致'
    return
  }

  loading.value = true
  errorMessage.value = ''
  try {
    await confirmPasswordReset({
      account: form.account,
      password_reset_answer: answer,
      new_password: form.newPassword,
      confirm_password: form.confirmPassword
    })
    step.value = 'done'
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '重置密码失败')
  } finally {
    loading.value = false
  }
}

function backToAccountStep(): void {
  if (loading.value) return
  step.value = 'account'
  passwordResetQuestion.value = ''
  form.passwordResetAnswer = ''
  form.newPassword = ''
  form.confirmPassword = ''
  errorMessage.value = ''
}

function goToLogin(): void {
  if (loading.value) return
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : undefined
  void router.push({ name: 'login', query: redirect ? { redirect } : undefined })
}
</script>
