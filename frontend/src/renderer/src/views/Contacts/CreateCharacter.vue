<template>
  <main class="editor-page">
    <section class="editor-card">
      <div class="head">
        <span>伙伴</span>
        <h1>新建伙伴</h1>
        <p>先保存名称和头像，再进入伙伴配置。</p>
      </div>

      <form class="form" @submit.prevent="handleSubmit">
        <div class="template-section">
          <div class="template-head">
            <span>性格起点模板（可选）</span>
            <small>选择后会预填简介与初始人设提示词，创建后可随时微调</small>
          </div>
          <div class="template-grid">
            <button
              v-for="tpl in personaTemplates"
              :key="tpl.id"
              type="button"
              class="template-card"
              :class="{ active: selectedTemplateId === tpl.id }"
              :disabled="submitting"
              @click="toggleTemplate(tpl.id)"
            >
              <strong>{{ tpl.name }}</strong>
              <small>{{ tpl.tagline }}</small>
            </button>
          </div>
        </div>

        <label>
          <span>名称</span>
          <input v-model="form.name" type="text" maxlength="64" required />
        </label>

        <label>
          <span class="avatar-upload-label">头像</span>
          <div class="avatar-create-row">
            <AvatarImage
              class="avatar-preview"
              :src="avatarPreviewUrl"
              :name="form.name"
              fallback="AI"
            />
            <div class="avatar-create-main">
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
                  :disabled="submitting"
                  @click="chooseAvatarFile"
                >
                  选择头像
                </button>
                <button
                  class="small-btn"
                  type="button"
                  :disabled="submitting || !avatarFileName"
                  @click="clearAvatarFile"
                >
                  移除
                </button>
              </div>
              <span v-if="avatarFileName" class="file-name">{{ avatarFileName }}</span>
              <span v-else class="file-name">上传后会裁剪为正方形头像。</span>
            </div>
          </div>
        </label>

        <label>
          <span>简介</span>
          <input v-model="form.short_description" type="text" maxlength="255" />
        </label>

        <StateBlock
          v-if="errorMessage"
          title="创建失败"
          :description="errorMessage"
          tone="danger"
          compact
        />

        <div class="actions">
          <button class="btn ghost" type="button" @click="goBack">取消</button>
          <button class="btn primary" type="submit" :disabled="submitting">
            {{ submitting ? '创建中...' : '下一步：配置伙伴' }}
          </button>
        </div>
      </form>
    </section>

    <AvatarCropDialog
      :model-value="avatarCropVisible"
      :file="avatarCropFile"
      :busy="submitting"
      title="裁剪伙伴头像"
      @update:model-value="handleAvatarCropVisibleChange"
      @confirm="handleAvatarCropConfirm"
    />
  </main>
</template>

<script setup lang="ts">
import { onBeforeUnmount, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'

import AvatarCropDialog from '@renderer/components/AvatarCropDialog.vue'
import AvatarImage from '@renderer/components/AvatarImage.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import {
  createCharacter,
  updateCharacter,
  uploadCharacterAvatar
} from '@renderer/services/characterService'
import { getErrorMessage } from '@renderer/utils'
import { notifyCharacterCreated } from '@renderer/utils/companionFeedback'
import {
  CHARACTER_PERSONA_TEMPLATES,
  type CharacterPersonaTemplate
} from '@renderer/views/Contacts/features/character-profile/personaTemplates'

const router = useRouter()
const personaTemplates = CHARACTER_PERSONA_TEMPLATES
const selectedTemplateId = ref<string | null>(null)
const submitting = ref(false)
const errorMessage = ref('')
const avatarFileInputRef = ref<HTMLInputElement | null>(null)
const selectedAvatarFile = ref<File | null>(null)
const avatarFileName = ref('')
const avatarPreviewUrl = ref('')
const avatarCropVisible = ref(false)
const avatarCropFile = ref<File | null>(null)
const createdCharacterId = ref<number | null>(null)

const form = reactive({
  name: '',
  short_description: ''
})

function goBack(): void {
  void router.push({ name: 'contacts' })
}

function getSelectedTemplate(): CharacterPersonaTemplate | null {
  if (!selectedTemplateId.value) return null
  return personaTemplates.find((item) => item.id === selectedTemplateId.value) ?? null
}

function toggleTemplate(templateId: string): void {
  if (selectedTemplateId.value === templateId) {
    selectedTemplateId.value = null
    return
  }
  const previous = getSelectedTemplate()
  selectedTemplateId.value = templateId
  const next = getSelectedTemplate()
  if (
    next &&
    (!form.short_description.trim() || form.short_description === previous?.shortDescription)
  ) {
    form.short_description = next.shortDescription
  }
}

function chooseAvatarFile(): void {
  if (submitting.value) return
  avatarFileInputRef.value?.click()
}

function handleAvatarFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] || null
  input.value = ''
  if (!file || submitting.value) return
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
  setSelectedAvatarFile(file)
}

function setSelectedAvatarFile(file: File): void {
  releaseAvatarPreviewUrl()
  selectedAvatarFile.value = file
  avatarFileName.value = file.name
  avatarPreviewUrl.value = URL.createObjectURL(file)
}

function clearAvatarFile(): void {
  releaseAvatarPreviewUrl()
  selectedAvatarFile.value = null
  avatarFileName.value = ''
}

function releaseAvatarPreviewUrl(): void {
  if (!avatarPreviewUrl.value) return
  URL.revokeObjectURL(avatarPreviewUrl.value)
  avatarPreviewUrl.value = ''
}

async function handleSubmit(): Promise<void> {
  if (submitting.value) return
  if (createdCharacterId.value !== null) {
    await router.push({
      name: 'character-profile-create',
      params: { characterId: createdCharacterId.value }
    })
    return
  }
  if (!form.name.trim()) {
    errorMessage.value = '请输入伙伴名称'
    return
  }

  submitting.value = true
  errorMessage.value = ''
  try {
    const created = await createCharacter({
      name: form.name.trim(),
      short_description: form.short_description.trim() || null
    })
    createdCharacterId.value = created.id
    const selectedTemplate = getSelectedTemplate()
    if (selectedTemplate) {
      try {
        await updateCharacter(created.id, {
          profile: {
            system_prompt: selectedTemplate.systemPrompt,
            speaking_style: selectedTemplate.speakingStyle,
            personality_traits: selectedTemplate.personalityTraits.join('、')
          }
        })
      } catch (error) {
        console.warn('Failed to apply persona template after creation', error)
      }
    }
    if (selectedAvatarFile.value) {
      try {
        await uploadCharacterAvatar(created.id, selectedAvatarFile.value)
      } catch (error) {
        errorMessage.value = getErrorMessage(
          error,
          '伙伴已创建，但头像上传失败，请进入伙伴配置后重新上传'
        )
        return
      }
    }
    await router.push({ name: 'character-profile-create', params: { characterId: created.id } })
    notifyCharacterCreated(created.name || form.name.trim())
  } catch (error) {
    errorMessage.value = getErrorMessage(error, '创建伙伴失败')
  } finally {
    submitting.value = false
  }
}

onBeforeUnmount(() => {
  releaseAvatarPreviewUrl()
})
</script>

<style scoped>
.editor-page {
  height: 100%;
  display: block;
  padding: 10px;
  box-sizing: border-box;
  overflow: auto;
}

.editor-card {
  width: min(820px, 100%);
  margin: 0 auto;
  background: transparent;
  border: 0;
  border-radius: 0;
  padding: 0;
  box-shadow: none;
}

.head {
  min-height: 154px;
  display: grid;
  align-content: end;
  padding: 26px 28px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.14), transparent 42%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.15), transparent 48%),
    color-mix(in srgb, var(--em-panel) 94%, transparent);
  box-shadow: var(--em-shadow);
  box-sizing: border-box;
}

.head span {
  display: block;
  margin-bottom: 5px;
  color: var(--em-accent);
  font-size: 12px;
  font-weight: 800;
}

.head h1 {
  margin: 0;
  color: var(--em-text);
  font-size: 30px;
  line-height: 1.2;
}

.head p {
  margin: 6px 0 0;
  color: var(--em-muted);
}

.form {
  margin-top: 12px;
  display: grid;
  gap: 16px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: color-mix(in srgb, var(--em-panel) 94%, transparent);
  padding: 22px;
  box-shadow: var(--em-shadow);
}

.template-section {
  display: grid;
  gap: 8px;
}

.template-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}

.template-head span {
  color: var(--em-text-soft);
  font-size: 13px;
  font-weight: 700;
}

.template-head small {
  color: var(--em-muted);
  font-size: 12px;
}

.template-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.template-card {
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  padding: 10px 11px;
  text-align: left;
  font: inherit;
  cursor: pointer;
  display: grid;
  gap: 4px;
  transition:
    border-color 0.14s ease,
    background-color 0.14s ease;
}

.template-card:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.36);
  background: var(--em-panel-soft);
}

.template-card.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
}

.template-card strong {
  color: var(--em-text);
  font-size: 13px;
}

.template-card small {
  color: var(--em-muted);
  font-size: 11px;
  line-height: 1.4;
}

label {
  display: grid;
  gap: 6px;
}

label span {
  color: var(--em-text-soft);
  font-size: 13px;
  font-weight: 700;
}

input {
  height: 40px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  padding: 0 12px;
  outline: none;
  background: var(--em-panel);
  color: var(--em-text);
}

input:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

.avatar-upload-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.avatar-create-row {
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel-soft);
  padding: 12px;
}

.avatar-preview {
  width: 58px;
  height: 58px;
  flex: 0 0 58px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-weight: 800;
  overflow: hidden;
}

.avatar-create-main {
  min-width: 0;
  display: grid;
  gap: 6px;
}

.file-input {
  display: none;
}

.small-btn {
  height: 32px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-panel);
  color: var(--em-text-soft);
  padding: 0 10px;
  cursor: pointer;
  font-weight: 700;
}

.small-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.small-btn:hover:not(:disabled) {
  border-color: rgba(82, 119, 255, 0.34);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.file-name {
  min-width: 0;
  color: var(--em-muted);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 2px;
}

.btn {
  border: 1px solid transparent;
  border-radius: 8px;
  height: 38px;
  padding: 0 14px;
  font-weight: 600;
  cursor: pointer;
}

.btn.primary {
  background: var(--em-accent);
  color: #fff;
}

.btn.primary:hover:not(:disabled) {
  background: var(--em-accent-strong);
}

.btn.ghost {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

@media (max-width: 620px) {
  .editor-page {
    padding: 0;
  }

  .head,
  .form {
    padding: 22px;
  }

  .avatar-create-row {
    grid-template-columns: 1fr;
  }
}
</style>
