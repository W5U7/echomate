import { ElMessage, ElMessageBox } from 'element-plus'
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'

import {
  buildCharacterCreatedMessage,
  buildFarewellMessage,
  buildWelcomeBackMessage,
  buildWelcomeNewUserMessage,
  type CompanionUserRef
} from './companionFeedbackCopy'

export {
  buildCharacterCreatedMessage,
  buildFarewellMessage,
  buildWelcomeBackMessage,
  buildWelcomeNewUserMessage,
  formatCompanionDisplayName,
  resolveCompanionDaypart,
  type CompanionDaypart,
  type CompanionUserRef
} from './companionFeedbackCopy'

export function notifyWelcomeBack(user?: CompanionUserRef | null, now = new Date()): void {
  ElMessage({
    message: buildWelcomeBackMessage(user, now),
    type: 'info',
    duration: 3200,
    grouping: true,
    customClass: 'em-companion-toast em-companion-toast--welcome'
  })
}

export function notifyWelcomeNewUser(user?: CompanionUserRef | null): void {
  ElMessage({
    message: buildWelcomeNewUserMessage(user),
    type: 'info',
    duration: 3600,
    grouping: true,
    customClass: 'em-companion-toast em-companion-toast--welcome'
  })
}

export function notifyFarewell(user?: CompanionUserRef | null, now = new Date()): void {
  ElMessage({
    message: buildFarewellMessage(user, now),
    type: 'info',
    duration: 3200,
    grouping: true,
    customClass: 'em-companion-toast em-companion-toast--farewell'
  })
}

export function notifyCharacterCreated(characterName?: string | null): void {
  ElMessage({
    message: buildCharacterCreatedMessage(characterName),
    type: 'info',
    duration: 3200,
    grouping: true,
    customClass: 'em-companion-toast em-companion-toast--welcome'
  })
}

export function notifyPasswordResetDone(): void {
  ElMessage({
    message: '密码已重置，现在可以用新密码登录啦',
    type: 'success',
    duration: 3000,
    grouping: true
  })
}

export function notifySessionExpired(): void {
  ElMessage({
    message: '登录状态已过期，重新登录后即可继续对话',
    type: 'warning',
    duration: 3600,
    grouping: true
  })
}

export async function confirmLogout(): Promise<boolean> {
  try {
    await ElMessageBox.confirm(
      '退出后会暂停桌面伙伴陪伴，随时回来继续你们的对话。',
      '要暂时离开吗？',
      {
        confirmButtonText: '下次再见',
        cancelButtonText: '先留下来',
        customClass: 'em-farewell-dialog',
        closeOnClickModal: true,
        closeOnPressEscape: true,
        autofocus: false
      }
    )
    return true
  } catch {
    return false
  }
}
