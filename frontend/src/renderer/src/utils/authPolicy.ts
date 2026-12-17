import type { UserGender } from '@renderer/types/authServiceType'

export const ACCOUNT_PATTERN = /^[A-Za-z0-9_-]{4,32}$/
export const MIN_PASSWORD_LENGTH = 8
export const MIN_BIRTH_YEAR = 1900

export const USER_GENDER_OPTIONS: ReadonlyArray<{ value: UserGender; label: string }> = [
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
  { value: 'prefer_not_to_say', label: '暂不透露' }
]

export function violatesPasswordPolicy(password: string): boolean {
  return password.length < MIN_PASSWORD_LENGTH || /^\d+$/.test(password)
}

export function passwordPolicyMessage(label = '密码'): string {
  return `${label}至少为 ${MIN_PASSWORD_LENGTH} 位，且不能为纯数字`
}

export function isUserGender(value: string): value is UserGender {
  return USER_GENDER_OPTIONS.some((option) => option.value === value)
}

export function userGenderLabel(value: UserGender | null | undefined): string {
  if (!value) return '-'
  return USER_GENDER_OPTIONS.find((option) => option.value === value)?.label ?? '-'
}

export function birthdayFieldError(
  value: string,
  options: { required?: boolean; today?: Date } = {}
): string {
  const birthday = value.trim()
  if (!birthday) return options.required ? '请选择生日' : ''

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday)
  if (!match) {
    return '请填写有效生日'
  }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const parsed = new Date(year, month - 1, day)
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return '请填写有效生日'
  }

  const today = options.today ?? new Date()
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  if (parsed > todayStart) {
    return '生日不能是未来日期'
  }
  if (year < MIN_BIRTH_YEAR) {
    return '请填写有效生日'
  }
  return ''
}
