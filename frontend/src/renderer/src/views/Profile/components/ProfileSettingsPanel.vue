<template>
  <form class="settings-form" @submit.prevent="emit('submit')">
    <div class="section-head">
      <p class="eyebrow">Profile</p>
      <h2>个人信息</h2>
      <p>修改昵称、性别、生日和头像，账号本身不可变更。</p>
    </div>

    <label class="field">
      <span>昵称</span>
      <input
        :value="nickname"
        type="text"
        maxlength="64"
        autocomplete="nickname"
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
      <span>生日</span>
      <BirthdayFields
        :model-value="birthday"
        @update:model-value="emit('update:birthday', $event)"
        @incomplete-change="emit('birthday-incomplete-change', $event)"
      />
      <p v-if="birthdayIncomplete" class="field-hint error">
        请完整选择年、月、日，或将三项全部留空
      </p>
    </div>

    <div class="field avatar-field">
      <span>头像</span>
      <div class="avatar-upload-row">
        <AvatarImage class="avatar-preview" :src="avatarUrl" :name="displayName" fallback="U" />
        <div class="avatar-copy">
          <strong>当前头像</strong>
          <p>上传后会裁剪为正方形头像。</p>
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
            class="secondary-button"
            type="button"
            :disabled="avatarBusy || !avatarUrl"
            @click="emit('remove-avatar')"
          >
            移除
          </button>
        </div>
      </div>
    </div>

    <div class="form-actions">
      <button
        class="secondary-button"
        type="button"
        :disabled="saving || avatarBusy"
        @click="emit('reset')"
      >
        还原
      </button>
      <button class="primary-button" type="submit" :disabled="saving || avatarBusy">
        <Check class="button-icon" />
        {{ saving ? '保存中...' : '保存资料' }}
      </button>
    </div>
  </form>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { Check } from '@element-plus/icons-vue'

import AvatarImage from '@renderer/components/AvatarImage.vue'
import BirthdayFields from '@renderer/components/BirthdayFields.vue'
import GenderChoice from '@renderer/components/GenderChoice.vue'
import type { UserGender } from '@renderer/types/authServiceType'

interface Props {
  nickname: string
  gender: UserGender | ''
  birthday: string
  birthdayIncomplete?: boolean
  avatarUrl: string
  displayName: string
  saving: boolean
  avatarBusy: boolean
}

const props = withDefaults(defineProps<Props>(), {
  birthdayIncomplete: false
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
</script>

<style scoped>
.settings-form {
  padding: 26px 28px;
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

.field > span {
  color: var(--em-text-soft);
  font-size: 13px;
  font-weight: 700;
}

.field > input {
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

.field > input:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.field-hint {
  margin: 0;
  font-size: 12px;
  color: var(--em-muted);
}

.field-hint.error {
  color: var(--em-danger);
}

.avatar-upload-row {
  width: min(680px, 100%);
  min-height: 76px;
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  box-sizing: border-box;
}

.avatar-preview {
  width: 56px;
  height: 56px;
  flex: 0 0 56px;
  border-radius: 7px;
  overflow: hidden;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 20px;
  font-weight: 700;
}

.avatar-copy {
  min-width: 0;
  display: grid;
  gap: 4px;
}

.avatar-copy strong {
  color: var(--em-text);
  font-size: 14px;
}

.avatar-copy p {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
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
  justify-content: flex-end;
  gap: 10px;
  padding-top: 6px;
}

.button-icon {
  width: 16px;
  height: 16px;
}

.primary-button,
.secondary-button {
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

.primary-button:disabled,
.secondary-button:disabled {
  cursor: not-allowed;
  opacity: 0.65;
}

@media (max-width: 620px) {
  .settings-form {
    padding: 22px;
  }

  .avatar-upload-row {
    grid-template-columns: 1fr;
  }

  .avatar-actions,
  .form-actions {
    justify-content: stretch;
    flex-direction: column-reverse;
  }

  .primary-button,
  .secondary-button {
    width: 100%;
  }
}
</style>
