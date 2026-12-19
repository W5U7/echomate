<template>
  <AuthLayout
    labelled-by="forgot-title"
    title="重新打开你的会话"
    preview-title="密码找回"
    preview-time="Secure"
    preview-primary="先确认是你本人。"
    preview-secondary="答对密保后就能重设密码。"
    preview-foot="账号安全验证"
    card-label="找回密码"
    eyebrow="找回密码"
    :heading="cardTitle"
    :step-current="stepNumber"
    :step-total="step === 'done' ? undefined : 2"
    :mode="step === 'done' ? '完成' : ''"
    @step-click="handleStepDotClick"
  >
    <form
      v-if="step === 'account'"
      key="account"
      class="auth-form em-panel-enter"
      @submit.prevent="handleQuestionSubmit"
    >
      <div class="field">
        <div class="field-head">
          <label for="forgot-account">账号</label>
        </div>
        <div class="input-shell">
          <User class="field-icon" />
          <input
            id="forgot-account"
            ref="accountInputRef"
            v-model="form.account"
            type="text"
            placeholder="请输入注册账号"
            autocomplete="username"
            :disabled="loading"
          />
        </div>
      </div>

      <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>

      <button class="submit-btn" type="submit" :disabled="loading">
        <span v-if="loading" class="btn-spinner" aria-hidden="true"></span>
        <span>{{ loading ? '查询中...' : '查看密保问题' }}</span>
      </button>

      <div class="links">
        <span>想起来了？</span>
        <button type="button" class="link-btn" :disabled="loading" @click="goToLogin">
          返回登录
        </button>
      </div>
    </form>

    <form
      v-else-if="step === 'reset'"
      key="reset"
      class="auth-form em-panel-enter"
      @submit.prevent="handleResetSubmit"
    >
      <div class="question-box">
        <span>密保问题</span>
        <strong>{{ passwordResetQuestion }}</strong>
      </div>

      <div class="field">
        <div class="field-head">
          <label for="forgot-answer">密保答案</label>
        </div>
        <div class="input-shell">
          <Lock class="field-icon" />
          <input
            id="forgot-answer"
            ref="answerInputRef"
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
      </div>

      <div class="field">
        <div class="field-head">
          <label for="forgot-new-password">新密码</label>
        </div>
        <div class="input-shell" :class="{ 'has-caps': capsLockOn }">
          <Lock class="field-icon" />
          <input
            id="forgot-new-password"
            v-model="form.newPassword"
            :type="showPassword ? 'text' : 'password'"
            placeholder="至少 8 位，且不能为纯数字"
            autocomplete="new-password"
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

      <div class="field">
        <div class="field-head">
          <label for="forgot-confirm-password">确认新密码</label>
        </div>
        <div class="input-shell">
          <Lock class="field-icon" />
          <input
            id="forgot-confirm-password"
            v-model="form.confirmPassword"
            :type="showPassword ? 'text' : 'password'"
            placeholder="请再次输入新密码"
            autocomplete="new-password"
            :disabled="loading"
          />
        </div>
      </div>

      <div v-if="showPasswordHints" class="pw-hints" aria-live="polite">
        <span class="pw-hint-item" :class="{ ok: passwordHasMinLength }">
          {{ passwordHasMinLength ? '✓' : '·' }} 至少 8 位
        </span>
        <span class="pw-hint-item" :class="{ ok: passwordNotNumericOnly }">
          {{ passwordNotNumericOnly ? '✓' : '·' }} 非纯数字
        </span>
        <span
          class="pw-hint-item"
          :class="{ ok: passwordsMatch, warn: Boolean(form.confirmPassword) && !passwordsMatch }"
        >
          {{ passwordsMatch ? '✓' : '·' }} 两次一致
        </span>
      </div>

      <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>

      <button class="submit-btn" type="submit" :disabled="loading">
        <span v-if="loading" class="btn-spinner" aria-hidden="true"></span>
        <span>{{ loading ? '重置中...' : '重置密码' }}</span>
      </button>

      <div class="links">
        <button type="button" class="link-btn" :disabled="loading" @click="backToAccountStep">
          换一个账号
        </button>
        <span>·</span>
        <button type="button" class="link-btn" :disabled="loading" @click="goToLogin">
          返回登录
        </button>
      </div>
    </form>

    <div v-else key="done" class="done-panel em-panel-enter">
      <div class="done-mark">
        <Check class="done-icon" />
      </div>
      <strong>密码已重置</strong>
      <p>请使用新密码重新登录 EchoMate。</p>
      <button class="submit-btn" type="button" @click="goToLogin">返回登录</button>
    </div>
  </AuthLayout>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Check, Hide, Lock, User, View } from '@element-plus/icons-vue'

import AuthLayout from '@renderer/views/Auth/components/AuthLayout.vue'
import { confirmPasswordReset, getPasswordResetQuestion } from '@renderer/services/authService'
import { getErrorMessage } from '@renderer/utils'
import { notifyPasswordResetDone } from '@renderer/utils/companionFeedback'
import {
  ACCOUNT_PATTERN,
  MIN_PASSWORD_LENGTH,
  passwordPolicyMessage,
  violatesPasswordPolicy
} from '@renderer/utils/authPolicy'

type ResetStep = 'account' | 'reset' | 'done'

const router = useRouter()
const route = useRoute()

const initialAccount = typeof route.query.account === 'string' ? route.query.account.trim() : ''

const step = ref<ResetStep>('account')
const loading = ref(false)
const showPassword = ref(false)
const showRecoveryAnswer = ref(false)
const capsLockOn = ref(false)
const errorMessage = ref('')
const passwordResetQuestion = ref('')

const accountInputRef = ref<HTMLInputElement | null>(null)
const answerInputRef = ref<HTMLInputElement | null>(null)

const form = reactive({
  account: initialAccount,
  passwordResetAnswer: '',
  newPassword: '',
  confirmPassword: ''
})

const cardTitle = computed(() => {
  if (step.value === 'account') return '确认账号'
  if (step.value === 'reset') return '设置新密码'
  return '完成'
})

const stepNumber = computed(() => {
  if (step.value === 'account') return 1
  if (step.value === 'reset') return 2
  return undefined
})

const showPasswordHints = computed(
  () => form.newPassword.length > 0 || form.confirmPassword.length > 0
)
const passwordHasMinLength = computed(() => form.newPassword.length >= MIN_PASSWORD_LENGTH)
const passwordNotNumericOnly = computed(
  () => form.newPassword.length > 0 && !/^\d+$/.test(form.newPassword)
)
const passwordsMatch = computed(
  () => form.newPassword.length > 0 && form.newPassword === form.confirmPassword
)

watch(
  () => [form.account, form.passwordResetAnswer, form.newPassword, form.confirmPassword],
  () => {
    if (errorMessage.value) errorMessage.value = ''
  }
)

watch(step, () => {
  void focusStepInput()
})

onMounted(() => {
  void focusStepInput()
})

async function focusStepInput(): Promise<void> {
  await nextTick()
  if (step.value === 'account') {
    accountInputRef.value?.focus()
  } else if (step.value === 'reset') {
    answerInputRef.value?.focus()
  }
}

function handlePasswordKeyEvent(event: KeyboardEvent): void {
  capsLockOn.value = event.getModifierState?.('CapsLock') ?? false
}

function handleStepDotClick(target: number): void {
  if (target === 1 && step.value === 'reset') {
    backToAccountStep()
  }
}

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
    notifyPasswordResetDone()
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
  const query: Record<string, string> = {}
  if (typeof route.query.redirect === 'string' && route.query.redirect) {
    query.redirect = route.query.redirect
  }
  const account = form.account.trim()
  if (account) {
    query.account = account
  }
  void router.push({ name: 'login', query: Object.keys(query).length ? query : undefined })
}
</script>
