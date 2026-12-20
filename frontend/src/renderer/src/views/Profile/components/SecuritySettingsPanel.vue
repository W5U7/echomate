<template>
  <div class="security-stack">
    <form class="settings-form" @submit.prevent="emit('submit-password')">
      <div class="section-head">
        <h2>修改密码</h2>
        <p>修改成功后会撤销所有设备的登录状态，需要重新登录。</p>
      </div>

      <div class="form-column">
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

        <div class="field-row-2">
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
        </div>

        <div class="form-actions">
          <button
            class="secondary-button"
            type="button"
            :disabled="savingPassword || !hasPasswordInput"
            @click="emit('clear-password')"
          >
            清空
          </button>
          <button class="danger-button" type="submit" :disabled="savingPassword">
            <Lock class="button-icon" />
            {{ savingPassword ? '更新中...' : '更新密码' }}
          </button>
        </div>
      </div>
    </form>

    <form class="settings-form reset-security-form" @submit.prevent="emit('submit-reset-security')">
      <div class="section-head">
        <h2>密码找回密保</h2>
        <p>用于登录页忘记密码流程。更新密保前需要先验证当前密码。</p>
      </div>

      <div class="form-column">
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
            :disabled="savingResetSecurity || !hasResetInput"
            @click="emit('clear-reset-security')"
          >
            清空
          </button>
          <button class="primary-button" type="submit" :disabled="savingResetSecurity">
            <Check class="button-icon" />
            {{ savingResetSecurity ? '保存中...' : '保存密保' }}
          </button>
        </div>
      </div>
    </form>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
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

const props = defineProps<Props>()

const showPasswordFields = ref(false)
const showRecoveryFields = ref(false)
const hasPasswordInput = computed(() =>
  Boolean(props.passwordCurrentPassword || props.newPassword || props.confirmPassword)
)
const hasResetInput = computed(() =>
  Boolean(props.resetCurrentPassword || props.passwordResetQuestion || props.passwordResetAnswer)
)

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
  padding: 28px 32px 30px;
}

.reset-security-form {
  border-top: 1px solid var(--em-border);
}

.section-head {
  margin-bottom: 18px;
}

.section-head h2,
.section-head p {
  margin: 0;
}

.section-head h2 {
  color: var(--em-text);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.015em;
}

.section-head p {
  margin-top: 5px;
  color: var(--em-muted);
  font-size: var(--em-font-sm);
  line-height: 1.5;
}

.form-column {
  width: min(560px, 100%);
  display: grid;
  gap: 16px;
}

.field-row-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.field {
  width: 100%;
  display: grid;
  gap: 7px;
}

.field span {
  color: var(--em-text-soft);
  font-size: var(--em-font-sm);
  font-weight: 600;
}

.field input {
  width: 100%;
  height: var(--em-control-h-lg);
  box-sizing: border-box;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text);
  font-size: var(--em-font-base);
  padding: 0 12px;
  outline: none;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.field input:hover:not(:focus) {
  border-color: var(--em-border-strong);
}

.field input:focus {
  border-color: var(--em-accent);
  box-shadow: var(--em-focus-ring);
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
  border-radius: var(--em-radius-xs);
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

.visibility-btn:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.toggle-icon {
  width: 16px;
  height: 16px;
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  border-top: 1px solid var(--em-border);
  margin-top: 4px;
  padding-top: 16px;
}

.button-icon {
  width: 15px;
  height: 15px;
}

.primary-button,
.secondary-button,
.danger-button {
  height: var(--em-control-h-md);
  border-radius: var(--em-radius-sm);
  border: 1px solid transparent;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font: inherit;
  font-size: var(--em-font-sm);
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.primary-button {
  background: var(--em-accent);
  color: #ffffff;
}

.primary-button:hover:not(:disabled) {
  background: var(--em-accent-hover);
  box-shadow: 0 6px 16px rgba(82, 119, 255, 0.24);
}

.secondary-button {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.secondary-button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--em-accent) 42%, var(--em-border));
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.danger-button {
  background: var(--em-danger);
  color: #ffffff;
}

.danger-button:hover:not(:disabled) {
  filter: brightness(1.06);
}

.primary-button:focus-visible,
.secondary-button:focus-visible,
.danger-button:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.primary-button:disabled,
.secondary-button:disabled,
.danger-button:disabled {
  cursor: not-allowed;
  opacity: 0.52;
}

@media (max-width: 620px) {
  .settings-form {
    padding: 20px;
  }

  .field-row-2 {
    grid-template-columns: 1fr;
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
