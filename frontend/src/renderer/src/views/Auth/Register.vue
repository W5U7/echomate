<template>
  <AuthLayout
    labelled-by="register-title"
    title="创建你的桌面伙伴"
    preview-title="新伙伴"
    preview-time="Ready"
    :preview-primary="stepCopy.previewPrimary"
    :preview-secondary="stepCopy.previewSecondary"
    preview-foot="只需三步 · 立即开启陪伴"
    card-label="创建账号"
    eyebrow="创建账号"
    :heading="stepCopy.heading"
    :step-current="currentStepNumber"
    :step-total="3"
    @step-click="handleStepDotClick"
  >
    <form class="auth-form" :data-step="step" @submit.prevent="handleFormSubmit">
      <div :key="step" class="auth-step-body em-panel-enter">
        <template v-if="step === 'account'">
          <div class="field">
            <div class="field-head">
              <label for="register-account">账号</label>
            </div>
            <div class="input-shell">
              <User class="field-icon" />
              <input
                id="register-account"
                ref="accountInputRef"
                v-model="form.account"
                type="text"
                placeholder="4-32 位，字母 / 数字 / _ / -"
                autocomplete="username"
                :disabled="loading"
              />
            </div>
          </div>

          <div class="field">
            <div class="field-head">
              <label for="register-password">密码</label>
            </div>
            <div class="input-shell" :class="{ 'has-caps': capsLockOn }">
              <Lock class="field-icon" />
              <input
                id="register-password"
                ref="passwordInputRef"
                v-model="form.password"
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
              <label for="register-confirm-password">确认密码</label>
            </div>
            <div class="input-shell">
              <Lock class="field-icon" />
              <input
                id="register-confirm-password"
                v-model="form.confirmPassword"
                :type="showPassword ? 'text' : 'password'"
                placeholder="请再次输入密码"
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
              :class="{
                ok: passwordsMatch,
                warn: Boolean(form.confirmPassword) && !passwordsMatch
              }"
            >
              {{ passwordsMatch ? '✓' : '·' }} 两次一致
            </span>
          </div>
        </template>

        <template v-else-if="step === 'recovery'">
          <div class="field">
            <div class="field-head">
              <label for="register-question">密保问题</label>
            </div>
            <div class="input-shell">
              <UserFilled class="field-icon" />
              <input
                id="register-question"
                ref="questionInputRef"
                v-model="form.passwordResetQuestion"
                type="text"
                placeholder="例如：你的第一只桌宠叫什么？"
                autocomplete="off"
                :disabled="loading"
              />
            </div>
          </div>

          <div class="field">
            <div class="field-head">
              <label for="register-answer">密保答案</label>
            </div>
            <div class="input-shell">
              <Lock class="field-icon" />
              <input
                id="register-answer"
                v-model="form.passwordResetAnswer"
                :type="showRecoveryAnswer ? 'text' : 'password'"
                placeholder="用于忘记密码时验证身份"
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
        </template>

        <template v-else>
          <div class="field">
            <div class="field-head">
              <label for="register-nickname">昵称（可选）</label>
            </div>
            <div class="input-shell">
              <UserFilled class="field-icon" />
              <input
                id="register-nickname"
                ref="nicknameInputRef"
                v-model="form.nickname"
                type="text"
                placeholder="不填默认使用账号"
                autocomplete="nickname"
                :disabled="loading"
              />
            </div>
          </div>

          <div class="field">
            <span>性别</span>
            <GenderChoice v-model="form.gender" :disabled="loading" />
          </div>

          <div class="field">
            <span>生日</span>
            <BirthdayFields
              v-model="form.birthday"
              :disabled="loading"
              @incomplete-change="birthdayIncomplete = $event"
            />
          </div>
        </template>
      </div>

      <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>

      <button class="submit-btn" type="submit" :disabled="loading">
        <span v-if="loading" class="btn-spinner" aria-hidden="true"></span>
        <span>{{ submitLabel }}</span>
      </button>

      <div class="links">
        <button
          v-if="previousStep"
          type="button"
          class="link-btn"
          :disabled="loading"
          @click="goBack"
        >
          上一步
        </button>
        <span v-if="previousStep">·</span>
        <span>已有账号？</span>
        <button type="button" class="link-btn" :disabled="loading" @click="goToLogin">
          去登录
        </button>
      </div>
    </form>
  </AuthLayout>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Hide, Lock, User, UserFilled, View } from '@element-plus/icons-vue'

import BirthdayFields from '@renderer/components/BirthdayFields.vue'
import GenderChoice from '@renderer/components/GenderChoice.vue'
import AuthLayout from '@renderer/views/Auth/components/AuthLayout.vue'
import { register } from '@renderer/services/authService'
import { activateSession } from '@renderer/services/sessionCoordinator'
import type { UserGender } from '@renderer/types/authServiceType'
import { ApiServerError } from '@renderer/types/common'
import { getErrorMessage } from '@renderer/utils'
import { MIN_PASSWORD_LENGTH } from '@renderer/utils/authPolicy'
import { resolvePostAuthRedirect } from '@renderer/utils/authRedirect'
import { notifyWelcomeNewUser } from '@renderer/utils/companionFeedback'

import {
  nextRegisterStep,
  prevRegisterStep,
  REGISTER_STEPS,
  REGISTER_STEP_COPY,
  registerStepError,
  toRegisterPayload,
  type RegisterStep
} from './registerWizard'

const router = useRouter()
const route = useRoute()

const initialAccount = typeof route.query.account === 'string' ? route.query.account.trim() : ''

const step = ref<RegisterStep>('account')
const form = reactive({
  account: initialAccount,
  nickname: '',
  gender: '' as UserGender | '',
  birthday: '',
  passwordResetQuestion: '',
  passwordResetAnswer: '',
  password: '',
  confirmPassword: ''
})

const accountInputRef = ref<HTMLInputElement | null>(null)
const passwordInputRef = ref<HTMLInputElement | null>(null)
const questionInputRef = ref<HTMLInputElement | null>(null)
const nicknameInputRef = ref<HTMLInputElement | null>(null)

const loading = ref(false)
const showPassword = ref(false)
const showRecoveryAnswer = ref(false)
const capsLockOn = ref(false)
const birthdayIncomplete = ref(false)
const errorMessage = ref('')

const stepCopy = computed(() => REGISTER_STEP_COPY[step.value])
const currentStepNumber = computed(() => REGISTER_STEPS.indexOf(step.value) + 1)
const previousStep = computed(() => prevRegisterStep(step.value))
const submitLabel = computed(() => {
  if (loading.value && !nextRegisterStep(step.value)) return '注册中...'
  return stepCopy.value.submitLabel
})

const showPasswordHints = computed(
  () => form.password.length > 0 || form.confirmPassword.length > 0
)
const passwordHasMinLength = computed(() => form.password.length >= MIN_PASSWORD_LENGTH)
const passwordNotNumericOnly = computed(
  () => form.password.length > 0 && !/^\d+$/.test(form.password)
)
const passwordsMatch = computed(
  () => form.password.length > 0 && form.password === form.confirmPassword
)

watch(
  () => [
    form.account,
    form.password,
    form.confirmPassword,
    form.passwordResetQuestion,
    form.passwordResetAnswer,
    form.nickname,
    form.gender,
    form.birthday
  ],
  () => {
    if (errorMessage.value) errorMessage.value = ''
  }
)

watch(step, () => {
  void focusCurrentStepInput()
})

onMounted(() => {
  void focusCurrentStepInput()
})

async function focusCurrentStepInput(): Promise<void> {
  await nextTick()
  if (step.value === 'account') {
    if (form.account) {
      passwordInputRef.value?.focus()
    } else {
      accountInputRef.value?.focus()
    }
    return
  }
  if (step.value === 'recovery') {
    questionInputRef.value?.focus()
    return
  }
  nicknameInputRef.value?.focus()
}

function handlePasswordKeyEvent(event: KeyboardEvent): void {
  capsLockOn.value = event.getModifierState?.('CapsLock') ?? false
}

function handleStepDotClick(stepNumber: number): void {
  if (loading.value) return
  const target = REGISTER_STEPS[stepNumber - 1]
  if (!target || stepNumber >= currentStepNumber.value) return
  errorMessage.value = ''
  step.value = target
}

async function handleFormSubmit(): Promise<void> {
  if (loading.value) return

  if (step.value === 'profile' && birthdayIncomplete.value) {
    errorMessage.value = '请完整选择生日的年、月、日'
    return
  }

  const validationError = registerStepError(step.value, form)
  if (validationError) {
    errorMessage.value = validationError
    return
  }

  errorMessage.value = ''
  const next = nextRegisterStep(step.value)
  if (next) {
    step.value = next
    return
  }

  const payload = toRegisterPayload(form)
  if (!payload) {
    errorMessage.value = '请选择性别'
    return
  }

  loading.value = true
  try {
    const session = await register(payload)
    activateSession(session.user)
    await router.push(resolvePostAuthRedirect(route.query.redirect))
    notifyWelcomeNewUser(session.user)
  } catch (error) {
    if (error instanceof ApiServerError && error.code === 'ACCOUNT_ALREADY_EXISTS') {
      step.value = 'account'
    }
    errorMessage.value = getErrorMessage(error, '注册失败，请稍后重试')
  } finally {
    loading.value = false
  }
}

function goBack(): void {
  if (loading.value) return
  const previous = prevRegisterStep(step.value)
  if (!previous) return
  errorMessage.value = ''
  step.value = previous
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
