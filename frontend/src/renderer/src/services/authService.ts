import { apiRequest } from '@renderer/services/util/api'
import type {
  AuthActionResponse,
  AuthSessionResponse,
  ChangePasswordPayload,
  LoginPayload,
  PasswordResetConfirmPayload,
  PasswordResetQuestionPayload,
  PasswordResetQuestionResponse,
  RegisterPayload,
  UpdatePasswordResetSecurityPayload,
  UpdateUserProfilePayload,
  UserMeResponse
} from '@renderer/types/authServiceType'

export async function register(payload: RegisterPayload): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse, RegisterPayload>('/auth/register', {
    method: 'POST',
    body: payload
  })
}

export async function login(payload: LoginPayload): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse, LoginPayload>('/auth/login', {
    method: 'POST',
    body: payload
  })
}

export async function getPasswordResetQuestion(
  payload: PasswordResetQuestionPayload
): Promise<PasswordResetQuestionResponse> {
  return apiRequest<PasswordResetQuestionResponse, PasswordResetQuestionPayload>(
    '/auth/password-reset/question',
    {
      method: 'POST',
      body: payload
    }
  )
}

export async function confirmPasswordReset(
  payload: PasswordResetConfirmPayload
): Promise<AuthActionResponse> {
  return apiRequest<AuthActionResponse, PasswordResetConfirmPayload>(
    '/auth/password-reset/confirm',
    {
      method: 'POST',
      body: payload
    }
  )
}

export async function getCurrentUserMe(): Promise<UserMeResponse> {
  return apiRequest<UserMeResponse>('/me')
}

export async function updateCurrentUserProfile(
  payload: UpdateUserProfilePayload
): Promise<UserMeResponse> {
  return apiRequest<UserMeResponse, UpdateUserProfilePayload>('/me', {
    method: 'PATCH',
    body: payload
  })
}

export async function uploadCurrentUserAvatar(file: File): Promise<UserMeResponse> {
  const formData = new FormData()
  formData.append('file', file)
  return apiRequest<UserMeResponse, FormData>('/me/avatar', {
    method: 'POST',
    body: formData
  })
}

export async function deleteCurrentUserAvatar(): Promise<UserMeResponse> {
  return apiRequest<UserMeResponse>('/me/avatar', {
    method: 'DELETE'
  })
}

export async function changePassword(payload: ChangePasswordPayload): Promise<AuthActionResponse> {
  return apiRequest<AuthActionResponse, ChangePasswordPayload>('/auth/change-password', {
    method: 'POST',
    body: payload
  })
}

export async function updatePasswordResetSecurity(
  payload: UpdatePasswordResetSecurityPayload
): Promise<AuthActionResponse> {
  return apiRequest<AuthActionResponse, UpdatePasswordResetSecurityPayload>(
    '/auth/password-reset/security',
    {
      method: 'PATCH',
      body: payload
    }
  )
}

export async function logout(): Promise<AuthActionResponse> {
  return apiRequest<AuthActionResponse>('/auth/logout', {
    method: 'POST'
  })
}
