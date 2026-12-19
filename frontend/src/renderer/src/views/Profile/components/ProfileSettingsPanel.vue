<template>
  <form class="settings-form" @submit.prevent="emit('submit')">
    <div class="section-head">
      <h2>个人信息</h2>
      <p>修改昵称、性别、生日和头像，账号本身不可变更。</p>
    </div>

    <div class="form-column">
      <div class="avatar-upload-row">
        <AvatarImage class="avatar-preview" :src="avatarUrl" :name="displayName" fallback="U" />
        <div class="avatar-copy">
          <strong>头像</strong>
          <p>支持 JPG、PNG、WebP 或 GIF，上传后自动裁剪。</p>
        </div>
        <div class="avatar-actions">
          <input
            ref="avatarFileInputRef"
            class="file-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            @change="handleAvatarFileChange"
          />
          <button
            class="secondary-button"
            type="button"
            :disabled="avatarBusy"
            @click="chooseAvatarFile"
          >
            {{ avatarBusy ? '上传中...' : '上传头像' }}
          </button>
          <button
            class="ghost-danger-button"
            type="button"
            :disabled="avatarBusy || !avatarUrl"
            @click="emit('remove-avatar')"
          >
            移除
          </button>
        </div>
      </div>

      <label class="field">
        <span>昵称</span>
        <input
          :value="nickname"
          type="text"
          maxlength="64"
          autocomplete="nickname"
          placeholder="设置你在 EchoMate 中的显示昵称"
          @input="emit('update:nickname', ($event.target as HTMLInputElement).value)"
        />
      </label>

      <div class="field">
        <span>性别</span>
        <GenderChoice
          :model-value="gender"
          clearable
          @update:model-value="emit('update:gender', $event)"
        />
      </div>

      <div class="field">
        <div class="field-label-row">
          <span>生日</span>
          <span v-if="astro" class="zodiac-pill">
            <WesternZodiacGlyph class="zodiac-glyph" :sign="astro.sun_sign" />
            <span>{{ astro.sun_sign_label }}</span>
          </span>
        </div>
        <BirthdayFields
          :model-value="birthday"
          @update:model-value="emit('update:birthday', $event)"
          @incomplete-change="emit('birthday-incomplete-change', $event)"
        />
        <p v-if="birthdayIncomplete" class="field-hint error">
          请完整选择年、月、日，或将三项全部留空
        </p>
      </div>

      <div class="form-actions">
        <span v-if="dirty" class="save-status dirty">
          <span class="save-status-dot" aria-hidden="true"></span>
          有未保存的更改
        </span>
        <div class="action-buttons">
          <button
            class="secondary-button"
            type="button"
            :disabled="!dirty || saving || avatarBusy"
            @click="emit('reset')"
          >
            还原
          </button>
          <button class="primary-button" type="submit" :disabled="saving || avatarBusy">
            <Check class="button-icon" />
            {{ saving ? '保存中...' : '保存资料' }}
          </button>
        </div>
      </div>

      <dl v-if="account" class="account-meta" aria-label="账号基础信息">
        <div class="account-meta-item">
          <dt>登录账号</dt>
          <dd>{{ account }}</dd>
        </div>
        <div class="account-meta-item">
          <dt>注册时间</dt>
          <dd class="tabular">{{ formatCompactDate(createdAt) }}</dd>
        </div>
        <div class="account-meta-item">
          <dt>最近登录</dt>
          <dd class="tabular">{{ formatCompactDate(lastLoginAt) }}</dd>
        </div>
      </dl>
    </div>
  </form>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { Check } from '@element-plus/icons-vue'

import AvatarImage from '@renderer/components/AvatarImage.vue'
import BirthdayFields from '@renderer/components/BirthdayFields.vue'
import GenderChoice from '@renderer/components/GenderChoice.vue'
import type { UserAstroProfile, UserGender } from '@renderer/types/authServiceType'

import WesternZodiacGlyph from './WesternZodiacGlyph.vue'

interface Props {
  account?: string
  astro?: UserAstroProfile | null
  createdAt?: string | null
  lastLoginAt?: string | null
  nickname: string
  gender: UserGender | ''
  birthday: string
  birthdayIncomplete?: boolean
  avatarUrl: string
  displayName: string
  dirty?: boolean
  saving: boolean
  avatarBusy: boolean
}

const props = withDefaults(defineProps<Props>(), {
  account: '',
  astro: null,
  createdAt: null,
  lastLoginAt: null,
  birthdayIncomplete: false,
  dirty: false
})

const emit = defineEmits<{
  (event: 'update:nickname', value: string): void
  (event: 'update:gender', value: UserGender | ''): void
  (event: 'update:birthday', value: string): void
  (event: 'birthday-incomplete-change', value: boolean): void
  (event: 'avatar-file-selected', value: File): void
  (event: 'remove-avatar'): void
  (event: 'reset'): void
  (event: 'submit'): void
}>()

const avatarFileInputRef = ref<HTMLInputElement | null>(null)

function chooseAvatarFile(): void {
  if (props.avatarBusy) return
  avatarFileInputRef.value?.click()
}

function handleAvatarFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || props.avatarBusy) return
  emit('avatar-file-selected', file)
}

function formatCompactDate(value?: string | null): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${y}/${m}/${d} ${hh}:${mm}`
}
</script>

<style scoped>
.settings-form {
  padding: 28px 32px 30px;
}

.section-head {
  margin-bottom: 22px;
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
  gap: 18px;
}

.field {
  width: 100%;
  display: grid;
  gap: 7px;
}

.field > span,
.field-label-row > span:first-child {
  color: var(--em-text-soft);
  font-size: var(--em-font-sm);
  font-weight: 600;
}

.field-label-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.zodiac-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--em-radius-pill);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 11.5px;
  font-weight: 600;
}

.zodiac-glyph {
  width: 11px;
  height: 11px;
  flex-shrink: 0;
}

.field > input {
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

.field > input:hover:not(:focus) {
  border-color: var(--em-border-strong);
}

.field > input:focus {
  border-color: var(--em-accent);
  box-shadow: var(--em-focus-ring);
}

.field-hint {
  margin: 0;
  font-size: var(--em-font-xs);
  color: var(--em-muted);
}

.field-hint.error {
  color: var(--em-danger);
}

.avatar-upload-row {
  width: 100%;
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr) auto;
  align-items: center;
  gap: 14px;
  padding: 0 0 18px;
  border-bottom: 1px solid var(--em-border);
  box-sizing: border-box;
}

.avatar-preview {
  width: 56px;
  height: 56px;
  flex: 0 0 56px;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--em-border);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 20px;
  font-weight: 800;
}

.avatar-copy {
  min-width: 0;
  display: grid;
  gap: 3px;
}

.avatar-copy strong {
  color: var(--em-text);
  font-size: 14px;
  font-weight: 700;
}

.avatar-copy p {
  margin: 0;
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  line-height: 1.45;
}

.avatar-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.file-input {
  display: none;
}

.form-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  border-top: 1px solid var(--em-border);
  margin-top: 4px;
  padding-top: 18px;
}

.save-status {
  margin-right: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--em-warning);
  font-size: var(--em-font-xs);
  font-weight: 600;
}

.save-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--em-warning);
}

.action-buttons {
  display: flex;
  align-items: center;
  gap: 8px;
}

.account-meta {
  margin: 4px 0 0;
  padding: 16px 0 0;
  border-top: 1px dashed var(--em-border);
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 16px;
}

.account-meta-item {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.account-meta-item dt {
  margin: 0;
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  font-weight: 500;
}

.account-meta-item dd {
  margin: 0;
  color: var(--em-text-soft);
  font-size: var(--em-font-sm);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tabular {
  font-variant-numeric: tabular-nums;
}

.button-icon {
  width: 15px;
  height: 15px;
}

.primary-button,
.secondary-button,
.ghost-danger-button {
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

.ghost-danger-button {
  border-color: var(--em-border);
  background: transparent;
  color: var(--em-muted);
}

.ghost-danger-button:hover:not(:disabled) {
  border-color: var(--em-danger-border);
  background: var(--em-danger-soft);
  color: var(--em-danger);
}

.primary-button:focus-visible,
.secondary-button:focus-visible,
.ghost-danger-button:focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: 2px;
}

.primary-button:disabled,
.secondary-button:disabled,
.ghost-danger-button:disabled {
  cursor: not-allowed;
  opacity: 0.52;
}

@media (max-width: 620px) {
  .settings-form {
    padding: 20px;
  }

  .avatar-upload-row {
    grid-template-columns: 1fr;
  }

  .form-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .avatar-actions,
  .action-buttons {
    justify-content: stretch;
    flex-direction: column-reverse;
  }

  .primary-button,
  .secondary-button,
  .ghost-danger-button {
    width: 100%;
  }

  .account-meta {
    grid-template-columns: 1fr;
  }
}
</style>
