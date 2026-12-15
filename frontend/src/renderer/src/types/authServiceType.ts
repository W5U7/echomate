export interface LoginPayload {
  account: string
  password: string
}

export type UserGender = 'male' | 'female' | 'prefer_not_to_say'

export interface RegisterPayload {
  account: string
  password: string
  confirm_password: string
  password_reset_question: string
  password_reset_answer: string
  nickname?: string
  gender: UserGender
  birthday: string
}

export interface PasswordResetQuestionPayload {
  account: string
}

export interface PasswordResetQuestionResponse {
  account: string
  password_reset_question: string
}

export interface PasswordResetConfirmPayload {
  account: string
  password_reset_answer: string
  new_password: string
  confirm_password: string
}

export interface UpdatePasswordResetSecurityPayload {
  current_password: string
  password_reset_question: string
  password_reset_answer: string
}

export interface UpdateUserProfilePayload {
  nickname: string | null
  gender?: UserGender | null
  birthday?: string | null
}

export interface ChangePasswordPayload {
  current_password: string
  new_password: string
  confirm_password: string
}

export type AuthResult = 'success'

export type WesternSunSign =
  | 'aries'
  | 'taurus'
  | 'gemini'
  | 'cancer'
  | 'leo'
  | 'virgo'
  | 'libra'
  | 'scorpio'
  | 'sagittarius'
  | 'capricorn'
  | 'aquarius'
  | 'pisces'

export type ZodiacElement = 'fire' | 'earth' | 'air' | 'water'

export interface UserAstroProfile {
  system: 'tropical_western'
  sun_sign: WesternSunSign
  sun_sign_label: string
  element: ZodiacElement
  element_label: string
  source: 'computed_from_birthday'
}

export interface UserMeResponse {
  id: number
  account: string
  nickname: string | null
  gender: UserGender | null
  birthday: string | null
  astro: UserAstroProfile | null
  avatar_url: string | null
  last_login_at: string | null
  created_at: string
  updated_at: string
}

export interface AuthSessionResponse {
  result: AuthResult
  user: UserMeResponse
}

export interface AuthActionResponse {
  result: AuthResult
}
