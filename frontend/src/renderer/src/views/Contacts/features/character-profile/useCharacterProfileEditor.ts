import { computed, onMounted, reactive, ref, type ComputedRef, type Ref } from 'vue'

import {
  deleteCharacter,
  deleteCharacterAvatar,
  getCharacterDetail,
  updateCharacter,
  uploadCharacterAvatar
} from '@renderer/services/characterService'
import { getErrorMessage } from '@renderer/utils'
import {
  buildCharacterUpdatePayload,
  characterEditorFormsFromDetail,
  createCharacterEditorForm,
  createCharacterProfileEditorForm,
  type CharacterConfigTab,
  type CharacterEditorForm,
  type CharacterProfileEditorForm
} from './rules'

interface CharacterProfileEditorOptions {
  confirmDelete: () => Promise<boolean>
  navigateBack: () => void | Promise<void>
  notifyConfigChanged: (
    characterId: number,
    live2DModelId: CharacterProfileEditorForm['live2d_model_id']
  ) => void
  notifyDeleted?: (characterId: number) => void
  notifyError: (message: string) => void
  notifySuccess: (message: string) => void
}

export type CharacterProfileErrorKind = 'load' | 'save' | 'delete' | 'avatar' | null

interface CharacterProfileEditor {
  activeTab: Ref<CharacterConfigTab>
  avatarUploading: Ref<boolean>
  characterForm: CharacterEditorForm
  deleting: Ref<boolean>
  errorKind: Ref<CharacterProfileErrorKind>
  errorMessage: Ref<string>
  handleAvatarRemove: () => Promise<void>
  handleAvatarUpload: (file: File) => Promise<void>
  handleDelete: () => Promise<void>
  handleSave: () => Promise<void>
  isDirty: ComputedRef<boolean>
  loadCharacter: () => Promise<void>
  loading: Ref<boolean>
  profileForm: CharacterProfileEditorForm
  saving: Ref<boolean>
}

export function useCharacterProfileEditor(
  characterId: number,
  options: CharacterProfileEditorOptions
): CharacterProfileEditor {
  const activeTab = ref<CharacterConfigTab>('detail')
  const loading = ref(false)
  const saving = ref(false)
  const deleting = ref(false)
  const avatarUploading = ref(false)
  const errorKind = ref<CharacterProfileErrorKind>(null)
  const errorMessage = ref('')
  const characterForm = reactive<CharacterEditorForm>(createCharacterEditorForm())
  const profileForm = reactive<CharacterProfileEditorForm>(createCharacterProfileEditorForm())
  const savedSnapshot = ref('')

  function serializeEditableFields(): string {
    return JSON.stringify({
      character: {
        name: characterForm.name,
        short_description: characterForm.short_description
      },
      profile: { ...profileForm }
    })
  }

  function markClean(): void {
    savedSnapshot.value = serializeEditableFields()
  }

  const isDirty = computed(
    () => savedSnapshot.value !== '' && serializeEditableFields() !== savedSnapshot.value
  )

  function ensureCharacterId(): boolean {
    if (characterId && !Number.isNaN(characterId)) return true
    errorKind.value = 'load'
    errorMessage.value = '无效的伙伴 ID'
    options.notifyError(errorMessage.value)
    return false
  }

  async function handleSave(): Promise<void> {
    if (saving.value || deleting.value || !ensureCharacterId()) return

    saving.value = true
    errorKind.value = null
    errorMessage.value = ''
    try {
      const payload = buildCharacterUpdatePayload(characterForm, profileForm)
      await updateCharacter(characterId, payload)
      markClean()
      options.notifyConfigChanged(characterId, profileForm.live2d_model_id)
      options.notifySuccess('保存成功')
    } catch (error) {
      const message = getErrorMessage(error, '保存配置失败')
      errorKind.value = 'save'
      errorMessage.value = message
      options.notifyError(message)
    } finally {
      saving.value = false
    }
  }

  async function handleAvatarUpload(file: File): Promise<void> {
    if (avatarUploading.value || saving.value || deleting.value || !ensureCharacterId()) return

    avatarUploading.value = true
    errorKind.value = null
    errorMessage.value = ''
    try {
      const updated = await uploadCharacterAvatar(characterId, file)
      characterForm.avatar_url = updated.avatar_url || ''
      options.notifySuccess('头像已上传')
    } catch (error) {
      const message = getErrorMessage(error, '上传头像失败')
      errorKind.value = 'avatar'
      errorMessage.value = message
      options.notifyError(message)
    } finally {
      avatarUploading.value = false
    }
  }

  async function handleAvatarRemove(): Promise<void> {
    if (
      avatarUploading.value ||
      saving.value ||
      deleting.value ||
      !characterForm.avatar_url ||
      !ensureCharacterId()
    ) {
      return
    }

    avatarUploading.value = true
    errorKind.value = null
    errorMessage.value = ''
    try {
      const updated = await deleteCharacterAvatar(characterId)
      characterForm.avatar_url = updated.avatar_url || ''
      options.notifySuccess('头像已移除')
    } catch (error) {
      const message = getErrorMessage(error, '移除头像失败')
      errorKind.value = 'avatar'
      errorMessage.value = message
      options.notifyError(message)
    } finally {
      avatarUploading.value = false
    }
  }

  async function handleDelete(): Promise<void> {
    if (deleting.value || saving.value || !ensureCharacterId()) return
    if (!(await options.confirmDelete())) return

    deleting.value = true
    errorKind.value = null
    errorMessage.value = ''
    try {
      await deleteCharacter(characterId)
      savedSnapshot.value = ''
      options.notifyDeleted?.(characterId)
      options.notifySuccess('删除成功')
      await options.navigateBack()
    } catch (error) {
      const message = getErrorMessage(error, '删除伙伴失败')
      errorKind.value = 'delete'
      errorMessage.value = message
      options.notifyError(message)
    } finally {
      deleting.value = false
    }
  }

  async function loadCharacter(): Promise<void> {
    if (loading.value || !ensureCharacterId()) return

    loading.value = true
    errorKind.value = null
    errorMessage.value = ''
    try {
      const detail = await getCharacterDetail(characterId)
      const forms = characterEditorFormsFromDetail(detail)
      Object.assign(characterForm, forms.character)
      Object.assign(profileForm, forms.profile)
      markClean()
    } catch (error) {
      errorKind.value = 'load'
      errorMessage.value = getErrorMessage(error, '加载伙伴信息失败')
    } finally {
      loading.value = false
    }
  }

  onMounted(() => {
    void loadCharacter()
  })

  return {
    activeTab,
    avatarUploading,
    characterForm,
    deleting,
    errorKind,
    errorMessage,
    handleAvatarRemove,
    handleAvatarUpload,
    handleDelete,
    handleSave,
    isDirty,
    loadCharacter,
    loading,
    profileForm,
    saving
  }
}
