<template>
  <div class="security-stack">
    <form class="settings-form" @submit.prevent="emit('submit-password')">
      <div class="section-head">
        <p class="eyebrow">Password</p>
        <h2>修改密码</h2>
        <p>修改成功后会撤销所有设备的登录状态，需要重新登录。</p>
      </div>

      <label class="field">
        <span>当前密码</span>
        <div class="input-with-toggle">
          <input
            :value="passwordCurrentPassword"
            :type="showPasswordFields ? 'text' : 'password'"
            autocomplete="current-password"
            @input="emitInput('update:passwordCurrentPassword', $event)"
          />
          <button
            type="button"
            class="visibility-btn"
            :aria-label="showPasswordFields ? '隐藏密码' : '显示密码'"
            @click="showPasswordFields = !showPasswordFields"
          >
            <component :is="showPasswordFields ? Hide : View" class="toggle-icon" />
          </button>
        </div>
      </label>

      <label class="field">
        <span>新密码</span>
        <input
          :value="newPassword"
          :type="showPasswordFields ? 'text' : 'password'"
          autocomplete="new-password"
          @input="emitInput('update:newPassword', $event)"
        />
      </label>

      <label class="field">
        <span>确认新密码</span>
        <input
          :value="confirmPassword"
          :type="showPasswordFields ? 'text' : 'password'"
          autocomplete="new-password"
          @input="emitInput('update:confirmPassword', $event)"
        />
      </label>

      <div class="form-actions">
        <button
          class="secondary-button"
          type="button"
          :disabled="savingPassword"
          @click="emit('clear-password')"
        >
          清空
        </button>
        <button class="danger-button" type="submit" :disabled="savingPassword">
          <Lock class="button-icon" />
          {{ savingPassword ? '更新中...' : '更新密码' }}
        </button>
      </div>
    </form>

    <form class="settings-form reset-security-form" @submit.prevent="emit('submit-reset-security')">
      <div class="section-head">
        <p class="eyebrow">Recovery</p>
        <h2>密码找回密保</h2>
        <p>用于登录页忘记密码流程。更新密保需要先验证当前密码。</p>
      </div>

      <label class="field">
        <span>当前密码</span>
        <div class="input-with-toggle">
          <input
            :value="resetCurrentPassword"
            :type="showRecoveryFields ? 'text' : 'password'"
            autocomplete="current-password"
            @input="emitInput('update:resetCurrentPassword', $event)"
          />
          <button
            type="button"
            class="visibility-btn"
            :aria-label="showRecoveryFields ? '隐藏密码与答案' : '显示密码与答案'"
            @click="showRecoveryFields = !showRecoveryFields"
          >
            <component :is="showRecoveryFields ? Hide : View" class="toggle-icon" />
          </button>
        </div>
      </label>

      <label class="field">
        <span>密保问题</span>
        <input
          :value="passwordResetQuestion"
          type="text"
          maxlength="128"
          autocomplete="off"
          placeholder="例如：你的第一只桌宠叫什么？"
          @input="emitInput('update:passwordResetQuestion', $event)"
        />
      </label>

      <label class="field">
        <span>密保答案</span>
        <input
          :value="passwordResetAnswer"
          :type="showRecoveryFields ? 'text' : 'password'"
          maxlength="128"
          autocomplete="off"
          @input="emitInput('update:passwordResetAnswer', $event)"
        />
      </label>

      <div class="form-actions">
        <button
          class="secondary-button"
          type="button"
          :disabled="savingResetSecurity"
          @click="emit('clear-reset-security')"
        >
          清空
        </button>
        <button class="primary-button" type="submit" :disabled="savingResetSecurity">
          <Check class="button-icon" />
          {{ savingResetSecurity ? '保存中...' : '保存密保' }}
        </button>
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { Check, Hide, Lock, View } from '@element-plus/icons-vue'

interface Props {
  passwordCurrentPassword: string
  newPassword: string
  confirmPassword: string
  resetCurrentPassword: string
  passwordResetQuestion: string
  passwordResetAnswer: string
  savingPassword: boolean
  savingResetSecurity: boolean
}

defineProps<Props>()

const showPasswordFields = ref(false)
const showRecoveryFields = ref(false)

type InputEventName =
  | 'update:passwordCurrentPassword'
  | 'update:newPassword'
  | 'update:confirmPassword'
  | 'update:resetCurrentPassword'
  | 'update:passwordResetQuestion'
  | 'update:passwordResetAnswer'

const emit = defineEmits<{
  (event: InputEventName, value: string): void
  (event: 'clear-password'): void
  (event: 'submit-password'): void
  (event: 'clear-reset-security'): void
  (event: 'submit-reset-security'): void
}>()

function emitInput(event: InputEventName, inputEvent: Event): void {
  emit(event, (inputEvent.target as HTMLInputElement).value)
}
</script>

<style scoped>
.security-stack {
  min-width: 0;
  display: grid;
}

.settings-form {
  padding: 26px 28px;
}

.reset-security-form {
  border-top: 1px solid var(--em-border);
}

.section-head {
  margin-bottom: 22px;
}

.section-head h2,
.section-head p {
  margin: 0;
}

.eyebrow {
  margin: 0 0 7px;
  color: var(--em-accent);
  font-size: 13px;
  font-weight: 800;
}

.section-head h2 {
  color: var(--em-text);
  font-size: 20px;
}

.section-head p:last-child {
  margin-top: 7px;
  color: var(--em-muted);
  font-size: 13px;
}

.field {
  width: min(560px, 100%);
  display: grid;
  gap: 8px;
  margin-bottom: 18px;
}

.field span {
  color: var(--em-text-soft);
  font-size: 13px;
  font-weight: 700;
}

.field input {
  width: 100%;
  height: 40px;
  box-sizing: border-box;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text);
  font-size: 14px;
  padding: 0 12px;
  outline: none;
}

.field input:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.input-with-toggle {
  position: relative;
  display: flex;
  align-items: center;
}

.input-with-toggle input {
  padding-right: 40px;
}

.visibility-btn {
  position: absolute;
  right: 6px;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--em-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}

.visibility-btn:hover {
  background: var(--em-panel-soft);
  color: var(--em-text);
}

.toggle-icon {
  width: 16px;
  height: 16px;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding-top: 6px;
}

.button-icon {
  width: 16px;
  height: 16px;
}

.primary-button,
.secondary-button,
.danger-button {
  height: 38px;
  border-radius: 8px;
  border: 1px solid transparent;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  font: inherit;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease,
    transform 0.16s ease;
}

.primary-button {
  background: var(--em-accent);
  color: #ffffff;
}

.primary-button:hover:not(:disabled) {
  background: var(--em-accent-strong);
  transform: translateY(-1px);
}

.secondary-button {
  border-color: var(--em-border);
  background: var(--em-panel-soft);
  color: var(--em-text-soft);
}

.secondary-button:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.danger-button {
  background: var(--em-danger);
  color: #ffffff;
}

.danger-button:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
}

.primary-button:disabled,
.secondary-button:disabled,
.danger-button:disabled {
  cursor: not-allowed;
  opacity: 0.65;
}

@media (max-width: 620px) {
  .settings-form {
    padding: 22px;
  }

  .form-actions {
    justify-content: stretch;
    flex-direction: column-reverse;
  }

  .primary-button,
  .secondary-button,
  .danger-button {
    width: 100%;
  }
}
</style>
