<template>
  <AuthLayout
    labelled-by="register-title"
    title="创建你的桌面伙伴"
    preview-title="新伙伴"
    preview-time="Ready"
    :preview-primary="stepCopy.previewPrimary"
    :preview-secondary="stepCopy.previewSecondary"
    card-label="创建账号"
    eyebrow="创建账号"
    :heading="stepCopy.heading"
    :mode="stepCopy.mode"
  >
    <form class="auth-form" :data-step="step" @submit.prevent="handleFormSubmit">
      <template v-if="step === 'account'">
        <label class="field">
          <span>账号</span>
          <div class="input-shell">
            <User class="field-icon" />
            <input
              v-model="form.account"
              type="text"
              placeholder="4-32 位，字母/数字/_/-"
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
              v-model="form.password"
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
          <span>确认密码</span>
          <div class="input-shell">
            <Lock class="field-icon" />
            <input
              v-model="form.confirmPassword"
              :type="showPassword ? 'text' : 'password'"
              placeholder="请再次输入密码"
              autocomplete="new-password"
              :disabled="loading"
            />
          </div>
        </label>
      </template>

      <template v-else-if="step === 'recovery'">
        <label class="field">
          <span>密保问题</span>
          <div class="input-shell">
            <UserFilled class="field-icon" />
            <input
              v-model="form.passwordResetQuestion"
              type="text"
              placeholder="例如：你的第一只桌宠叫什么？"
              autocomplete="off"
              :disabled="loading"
            />
          </div>
        </label>

        <label class="field">
          <span>密保答案</span>
          <div class="input-shell">
            <Lock class="field-icon" />
            <input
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
        </label>
      </template>

      <template v-else>
        <label class="field">
          <span>昵称（可选）</span>
          <div class="input-shell">
            <UserFilled class="field-icon" />
            <input
              v-model="form.nickname"
              type="text"
              placeholder="不填默认使用账号"
              autocomplete="nickname"
              :disabled="loading"
            />
          </div>
        </label>

        <div class="field">
          <span>性别</span>
          <GenderChoice v-model="form.gender" :disabled="loading" />
        </div>

        <div class="field">
          <span>生日</span>
          <BirthdayFields v-model="form.birthday" :disabled="loading" />
        </div>
      </template>

      <p v-if="errorMessage" class="error">{{ errorMessage }}</p>

      <button class="submit-btn" type="submit" :disabled="loading">
        {{ submitLabel }}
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
        <span v-if="previousStep">|</span>
        <span>已有账号？</span>
        <button type="button" class="link-btn" :disabled="loading" @click="goToLogin">
          去登录
        </button>
      </div>
    </form>
  </AuthLayout>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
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
import { resolvePostAuthRedirect } from '@renderer/utils/authRedirect'

import {
  nextRegisterStep,
  prevRegisterStep,
  REGISTER_STEP_COPY,
  registerStepError,
  toRegisterPayload,
  type RegisterStep
} from './registerWizard'

const router = useRouter()
const route = useRoute()

const step = ref<RegisterStep>('account')
const form = reactive({
  account: '',
  nickname: '',
  gender: '' as UserGender | '',
  birthday: '',
  passwordResetQuestion: '',
  passwordResetAnswer: '',
  password: '',
  confirmPassword: ''
})

const loading = ref(false)
const showPassword = ref(false)
const showRecoveryAnswer = ref(false)
const errorMessage = ref('')

const stepCopy = computed(() => REGISTER_STEP_COPY[step.value])
const previousStep = computed(() => prevRegisterStep(step.value))
const submitLabel = computed(() => {
  if (loading.value && !nextRegisterStep(step.value)) return '注册中...'
  return stepCopy.value.submitLabel
})

async function handleFormSubmit(): Promise<void> {
  if (loading.value) return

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
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : undefined
  void router.push({ name: 'login', query: redirect ? { redirect } : undefined })
}
</script>
