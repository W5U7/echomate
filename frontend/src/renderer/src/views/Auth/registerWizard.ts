import type { RegisterPayload, UserGender } from '@renderer/types/authServiceType'
import {
  ACCOUNT_PATTERN,
  birthdayFieldError,
  isUserGender,
  passwordPolicyMessage,
  violatesPasswordPolicy
} from '@renderer/utils/authPolicy'

export const REGISTER_STEPS = ['account', 'recovery', 'profile'] as const

export type RegisterStep = (typeof REGISTER_STEPS)[number]

export type RegisterWizardForm = {
  account: string
  nickname: string
  gender: UserGender | ''
  birthday: string
  passwordResetQuestion: string
  passwordResetAnswer: string
  password: string
  confirmPassword: string
}

export type RegisterStepCopy = {
  heading: string
  mode: string
  previewPrimary: string
  previewSecondary: string
  submitLabel: string
}

export const REGISTER_STEP_COPY: Record<RegisterStep, RegisterStepCopy> = {
  account: {
    heading: '先设一个账号',
    mode: '1 / 3',
    previewPrimary: '先给自己起个登录名。',
    previewSecondary: '密码请自己保管好。',
    submitLabel: '继续'
  },
  recovery: {
    heading: '留下一把备用钥匙',
    mode: '2 / 3',
    previewPrimary: '忘了密码也没关系。',
    previewSecondary: '先留下密保问题和答案。',
    submitLabel: '继续'
  },
  profile: {
    heading: '让伙伴认识你',
    mode: '3 / 3',
    previewPrimary: '再告诉我你是谁。',
    previewSecondary: '昵称、性别和生日均为选填，之后也可以随时修改。',
    submitLabel: '创建并进入 EchoMate'
  }
}

export function nextRegisterStep(step: RegisterStep): RegisterStep | null {
  return REGISTER_STEPS[REGISTER_STEPS.indexOf(step) + 1] ?? null
}

export function prevRegisterStep(step: RegisterStep): RegisterStep | null {
  const index = REGISTER_STEPS.indexOf(step)
  return index > 0 ? (REGISTER_STEPS[index - 1] ?? null) : null
}

export function registerStepError(step: RegisterStep, form: RegisterWizardForm): string {
  if (step === 'account') {
    const account = form.account.trim()
    if (!account) return '请输入账号'
    if (!ACCOUNT_PATTERN.test(account)) {
      return '账号长度需为 4-32 位，且只能包含字母、数字、下划线或连字符'
    }
    if (violatesPasswordPolicy(form.password)) {
      return passwordPolicyMessage()
    }
    if (form.password !== form.confirmPassword) {
      return '两次输入的密码不一致'
    }
    return ''
  }

  if (step === 'recovery') {
    if (!form.passwordResetQuestion.trim()) return '请输入密保问题'
    if (!form.passwordResetAnswer.trim()) return '请输入密保答案'
    return ''
  }

  if (form.gender && !isUserGender(form.gender)) return '性别选项无效'
  return birthdayFieldError(form.birthday)
}

export function toRegisterPayload(form: RegisterWizardForm): RegisterPayload {
  const birthday = form.birthday.trim()
  return {
    account: form.account.trim(),
    password: form.password,
    confirm_password: form.confirmPassword,
    password_reset_question: form.passwordResetQuestion.trim(),
    password_reset_answer: form.passwordResetAnswer.trim(),
    nickname: form.nickname.trim() || undefined,
    gender: isUserGender(form.gender) ? form.gender : undefined,
    birthday: birthday || undefined
  }
}
