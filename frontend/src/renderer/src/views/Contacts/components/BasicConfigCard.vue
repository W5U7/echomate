<template>
  <section class="card">
    <header class="card-header">
      <div>
        <span class="card-kicker">基础资料</span>
        <h2>基础信息</h2>
      </div>
    </header>

    <div class="form-grid">
      <div class="field">
        <label>助理名称</label>
        <input v-model="nameModel" type="text" maxlength="64" />
      </div>

      <div class="field">
        <label>头像</label>
        <div class="avatar-editor">
          <AvatarImage
            class="avatar-preview"
            :src="props.avatarUrl"
            :name="props.name"
            fallback="AI"
          />
          <div class="avatar-editor-main">
            <div class="avatar-upload-actions">
              <input
                ref="avatarFileInputRef"
                class="file-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                @change="handleAvatarFileChange"
              />
              <button
                class="small-btn"
                type="button"
                :disabled="avatarUploading"
                @click="chooseAvatarFile"
              >
                {{ avatarUploading ? '上传中...' : '上传头像' }}
              </button>
              <button
                class="small-btn"
                type="button"
                :disabled="avatarUploading || !props.avatarUrl"
                @click="emit('avatarRemoved')"
              >
                移除
              </button>
            </div>
            <p>上传后会裁剪为正方形头像。</p>
          </div>
        </div>
      </div>

      <div class="field field-wide">
        <label>简介</label>
        <textarea
          v-model="shortDescriptionModel"
          rows="3"
          maxlength="255"
          placeholder="伙伴的简短介绍"
        ></textarea>
      </div>
    </div>

    <AvatarCropDialog
      :model-value="avatarCropVisible"
      :file="avatarCropFile"
      :busy="avatarUploading"
      title="裁剪伙伴头像"
      @update:model-value="handleAvatarCropVisibleChange"
      @confirm="handleAvatarCropConfirm"
    />
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import AvatarCropDialog from '@renderer/components/AvatarCropDialog.vue'
import AvatarImage from '@renderer/components/AvatarImage.vue'

interface Props {
  name: string
  avatarUrl: string
  shortDescription: string
  avatarUploading?: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (event: 'update:name', value: string): void
  (event: 'update:shortDescription', value: string): void
  (event: 'avatarFileSelected', value: File): void
  (event: 'avatarRemoved'): void
}>()

const avatarFileInputRef = ref<HTMLInputElement | null>(null)
const avatarCropVisible = ref(false)
const avatarCropFile = ref<File | null>(null)

const nameModel = computed({
  get: () => props.name,
  set: (value: string) => emit('update:name', value)
})

const shortDescriptionModel = computed({
  get: () => props.shortDescription,
  set: (value: string) => emit('update:shortDescription', value)
})

function chooseAvatarFile(): void {
  if (props.avatarUploading) return
  avatarFileInputRef.value?.click()
}

function handleAvatarFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || props.avatarUploading) return
  avatarCropFile.value = file
  avatarCropVisible.value = true
}

function handleAvatarCropVisibleChange(value: boolean): void {
  avatarCropVisible.value = value
  if (!value) {
    avatarCropFile.value = null
  }
}

function handleAvatarCropConfirm(file: File): void {
  emit('avatarFileSelected', file)
}
</script>

<style scoped>
.card {
  border: 0;
  border-radius: 0;
  background: transparent;
  padding: 0;
  box-sizing: border-box;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding-bottom: 12px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--em-border);
}

.card-kicker {
  display: block;
  margin-bottom: 4px;
  color: var(--em-muted);
  font-size: 12px;
  font-weight: 700;
}

.card h2 {
  margin: 0;
  font-size: 18px;
  color: var(--em-text);
}

.avatar-preview {
  width: 54px;
  height: 54px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-weight: 800;
}

.avatar-editor {
  min-height: 58px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.avatar-editor-main {
  min-width: 0;
  display: grid;
  gap: 6px;
}

.avatar-editor-main p {
  margin: 0;
  color: var(--em-muted);
  font-size: 12px;
  line-height: 1.4;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.field {
  display: grid;
  gap: 6px;
}

.field-wide {
  grid-column: 1 / -1;
}

.field label {
  color: var(--em-text-soft);
  font-weight: 600;
  font-size: var(--em-font-sm);
}

.field input,
.field textarea {
  width: 100%;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  padding: 9px 12px;
  font-size: var(--em-font-base);
  outline: none;
  box-sizing: border-box;
  font-family: inherit;
  background: var(--em-panel);
  color: var(--em-text);
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.field input {
  height: var(--em-control-h-lg);
  padding: 0 12px;
}

.field input::placeholder,
.field textarea::placeholder {
  color: var(--em-muted-2);
}

.field input:focus,
.field textarea:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:global(html[data-theme='dark']) .field input:focus,
:global(html[data-theme='dark']) .field textarea:focus {
  box-shadow: 0 0 0 3px rgba(108, 142, 255, 0.22);
}

.avatar-upload-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.file-input {
  display: none;
}

.small-btn {
  height: var(--em-control-h-sm);
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 0 11px;
  cursor: pointer;
  font-size: var(--em-font-xs);
  font-weight: 700;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.small-btn:hover:not(:disabled) {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.small-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 720px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .field input,
  .field textarea,
  .small-btn {
    transition: none;
  }
}
</style>
