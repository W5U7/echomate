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
            <span>性格与物种起点模板（可选）</span>
            <small>选择后将同步绑定推荐桌宠形态、作息策略、人设与物种世界观词条</small>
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
              <div class="template-card-head">
                <PixelPetThumbnail
                  v-if="resolveTemplateStyle(tpl)"
                  :size="32"
                  :style-id="resolveTemplateStyle(tpl)!"
                />
                <div class="template-title-wrap">
                  <strong>{{ tpl.name }}</strong>
                  <span v-if="tpl.speciesBadgeLabel" class="template-species-badge">
                    {{ tpl.speciesBadgeLabel }}
                  </span>
                </div>
              </div>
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
import PixelPetThumbnail from '@renderer/components/pet/PixelPetThumbnail.vue'
import StateBlock from '@renderer/components/StateBlock.vue'
import { createCharacter, uploadCharacterAvatar } from '@renderer/services/characterService'
import { createLorebookEntry } from '@renderer/services/lorebookService'
import { getErrorMessage } from '@renderer/utils'
import { notifyCharacterCreated } from '@renderer/utils/companionFeedback'
import {
  CHARACTER_PERSONA_TEMPLATES,
  type CharacterPersonaTemplate
} from '@renderer/views/Contacts/features/character-profile/personaTemplates'
import {
  buildReplyStrategy,
  createCharacterProfileEditorForm
} from '@renderer/views/Contacts/features/character-profile/rules'
import { modelIdToPixelStyle, type PixelPetStyle } from '@shared/petRendererContract'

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

function resolveTemplateStyle(template: CharacterPersonaTemplate): PixelPetStyle | null {
  return modelIdToPixelStyle(template.recommendedModelId)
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
    const selectedTemplate = getSelectedTemplate()
    const profilePayload = selectedTemplate
      ? (() => {
          const baseForm = createCharacterProfileEditorForm()
          baseForm.live2d_model_id = selectedTemplate.recommendedModelId
          baseForm.live2d_proactive_frequency_mode = selectedTemplate.defaultProactiveFrequencyMode
          baseForm.live2d_quiet_hours_enabled = selectedTemplate.defaultQuietHours.enabled
          baseForm.live2d_quiet_hours_start_hour = selectedTemplate.defaultQuietHours.start_hour
          baseForm.live2d_quiet_hours_end_hour = selectedTemplate.defaultQuietHours.end_hour
          return {
            system_prompt: selectedTemplate.systemPrompt,
            speaking_style: selectedTemplate.speakingStyle,
            personality_traits: selectedTemplate.personalityTraits.join('、'),
            reply_strategy: buildReplyStrategy(baseForm)
          }
        })()
      : undefined
    const created = await createCharacter({
      name: form.name.trim(),
      short_description: form.short_description.trim() || null,
      ...(profilePayload ? { profile: profilePayload } : {})
    })
    createdCharacterId.value = created.id
    if (selectedTemplate && selectedTemplate.lorebookPresets.length > 0) {
      await Promise.allSettled(
        selectedTemplate.lorebookPresets.map((entry) => createLorebookEntry(created.id, entry))
      )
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
  min-height: 100%;
  display: block;
  padding: 0;
  box-sizing: border-box;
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
  border-radius: var(--em-radius-md);
  background:
    linear-gradient(120deg, rgba(82, 119, 255, 0.14), transparent 42%),
    linear-gradient(300deg, rgba(255, 111, 174, 0.15), transparent 48%), var(--em-panel);
  box-shadow: var(--em-shadow-card);
  box-sizing: border-box;
}

.head span {
  display: block;
  margin-bottom: 5px;
  color: var(--em-accent);
  font-size: var(--em-font-xs);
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
  font-size: var(--em-font-base);
}

.form {
  margin-top: 14px;
  display: grid;
  gap: 18px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-md);
  background: var(--em-panel);
  padding: var(--em-space-6) var(--em-space-7);
  box-shadow: var(--em-shadow-card);
  box-sizing: border-box;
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
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  gap: 8px;
}

.template-card {
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  background: var(--em-panel);
  padding: 11px 12px;
  text-align: left;
  font: inherit;
  cursor: pointer;
  display: grid;
  gap: 6px;
  align-content: start;
  transition:
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease;
}

.template-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.template-title-wrap {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.template-species-badge {
  width: max-content;
  padding: 1px 6px;
  border-radius: var(--em-radius-pill);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
  font-size: 10px;
  font-weight: 700;
}

.template-card:hover:not(:disabled) {
  border-color: var(--em-border-strong);
  background: var(--em-panel-soft);
}

.template-card.active {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
}

.template-card strong {
  color: var(--em-text);
  font-size: var(--em-font-sm);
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
  font-size: var(--em-font-sm);
  font-weight: 700;
}

input {
  height: var(--em-control-h-lg);
  border: 1px solid var(--em-border);
  border-radius: var(--em-radius-sm);
  padding: 0 12px;
  outline: none;
  background: var(--em-panel);
  color: var(--em-text);
  font-size: var(--em-font-base);
  box-sizing: border-box;
  transition:
    border-color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

input:focus {
  border-color: var(--em-accent);
  box-shadow: 0 0 0 3px rgba(82, 119, 255, 0.14);
}

:global(html[data-theme='dark']) input:focus {
  box-shadow: 0 0 0 3px rgba(108, 142, 255, 0.22);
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
  border-radius: var(--em-radius-sm);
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
    border-color var(--em-duration-fast) ease,
    background-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease;
}

.small-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.small-btn:hover:not(:disabled) {
  border-color: var(--em-accent);
  background: var(--em-accent-soft);
  color: var(--em-accent-strong);
}

.file-name {
  min-width: 0;
  color: var(--em-muted);
  font-size: var(--em-font-xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
  padding-top: 16px;
  border-top: 1px solid var(--em-border);
}

.btn {
  border: 1px solid transparent;
  border-radius: var(--em-radius-sm);
  height: var(--em-control-h-md);
  padding: 0 14px;
  font-size: var(--em-font-sm);
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--em-duration-fast) ease,
    border-color var(--em-duration-fast) ease,
    color var(--em-duration-fast) ease,
    box-shadow var(--em-duration-fast) ease;
}

.btn.primary {
  background: var(--em-accent);
  color: #ffffff;
}

.btn.primary:hover:not(:disabled) {
  background: var(--em-accent-hover);
  box-shadow: 0 6px 16px rgba(82, 119, 255, 0.24);
}

.btn.ghost {
  border-color: var(--em-border);
  background: var(--em-panel);
  color: var(--em-text-soft);
}

.btn.ghost:hover:not(:disabled) {
  background: var(--em-panel-soft);
  border-color: var(--em-border-strong);
  color: var(--em-text);
}

.btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

@media (max-width: 720px) {
  .template-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 620px) {
  .head,
  .form {
    padding: 20px;
  }

  .avatar-create-row {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .template-card,
  input,
  .small-btn,
  .btn {
    transition: none;
  }
}
</style>
