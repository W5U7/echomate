import {
  computed,
  onMounted,
  reactive,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref
} from 'vue'

import {
  createLorebookEntry,
  deleteLorebookEntry,
  getLorebookEntries,
  previewLorebookEntries,
  updateLorebookEntry
} from '@renderer/services/lorebookService'
import type { LorebookEntry, LorebookPreviewEntry } from '@renderer/types/lorebookServiceType'
import { getErrorMessage } from '@renderer/utils'
import {
  buildLorebookPayload,
  createLorebookForm,
  sortLorebookEntries,
  type LorebookForm
} from './rules'

interface LorebookEditorOptions {
  notifyError: (message: string) => void
  notifySuccess: (message: string) => void
}

interface LorebookEditor {
  editingId: Ref<number | null>
  errorMessage: Ref<string>
  form: LorebookForm
  keysText: Ref<string>
  loadEntries: () => Promise<void>
  loading: Ref<boolean>
  previewEntries: Ref<LorebookPreviewEntry[]>
  previewing: Ref<boolean>
  previewMessage: Ref<string>
  previewText: Ref<string>
  removeEntry: (entry: LorebookEntry) => Promise<void>
  runPreview: () => Promise<void>
  saveEntry: () => Promise<void>
  saving: Ref<boolean>
  selectedEntry: Ref<LorebookEntry | null>
  selectEntry: (entry: LorebookEntry) => void
  sortedEntries: ComputedRef<LorebookEntry[]>
  startCreate: () => void
  toggleEntry: (entry: LorebookEntry) => Promise<void>
}

export function useLorebookEditor(
  characterId: MaybeRefOrGetter<number>,
  options: LorebookEditorOptions
): LorebookEditor {
  const entries = ref<LorebookEntry[]>([])
  const selectedEntry = ref<LorebookEntry | null>(null)
  const editingId = ref<number | null>(null)
  const keysText = ref('')
  const loading = ref(false)
  const saving = ref(false)
  const previewText = ref('')
  const previewEntries = ref<LorebookPreviewEntry[]>([])
  const previewing = ref(false)
  const previewMessage = ref('')
  const errorMessage = ref('')
  const form = reactive<LorebookForm>(createLorebookForm())

  const sortedEntries = computed(() => sortLorebookEntries(entries.value))

  async function loadEntries(): Promise<void> {
    const currentCharacterId = toValue(characterId)
    if (!currentCharacterId || Number.isNaN(currentCharacterId)) {
      errorMessage.value = '无效的伙伴 ID'
      return
    }

    loading.value = true
    errorMessage.value = ''
    try {
      entries.value = await getLorebookEntries(currentCharacterId)
      if (editingId.value) {
        const refreshed = entries.value.find((entry) => entry.id === editingId.value)
        if (refreshed) {
          selectEntry(refreshed)
        } else {
          startCreate()
        }
      }
    } catch (error) {
      errorMessage.value = getErrorMessage(error, '加载世界观失败')
    } finally {
      loading.value = false
    }
  }

  function selectEntry(entry: LorebookEntry): void {
    selectedEntry.value = entry
    editingId.value = entry.id
    Object.assign(form, createLorebookForm(entry))
    keysText.value = entry.keys.join(', ')
  }

  function startCreate(): void {
    selectedEntry.value = null
    editingId.value = null
    Object.assign(form, createLorebookForm())
    keysText.value = ''
  }

  async function saveEntry(): Promise<void> {
    if (saving.value) return

    let payload
    try {
      payload = buildLorebookPayload(form, keysText.value)
    } catch (error) {
      options.notifyError(getErrorMessage(error, '世界观配置无效'))
      return
    }

    saving.value = true
    try {
      const saved = editingId.value
        ? await updateLorebookEntry(editingId.value, payload)
        : await createLorebookEntry(toValue(characterId), payload)
      await loadEntries()
      const current = entries.value.find((entry) => entry.id === saved.id)
      if (current) selectEntry(current)
      options.notifySuccess('世界观已保存')
    } catch (error) {
      options.notifyError(getErrorMessage(error, '保存世界观失败'))
    } finally {
      saving.value = false
    }
  }

  async function toggleEntry(entry: LorebookEntry): Promise<void> {
    if (saving.value) return

    saving.value = true
    try {
      const updated = await updateLorebookEntry(entry.id, { enabled: !entry.enabled })
      const index = entries.value.findIndex((item) => item.id === updated.id)
      if (index >= 0) entries.value[index] = updated
      if (editingId.value === updated.id) selectEntry(updated)
      options.notifySuccess(updated.enabled ? '条目已启用' : '条目已停用')
    } catch (error) {
      options.notifyError(getErrorMessage(error, '更新条目失败'))
    } finally {
      saving.value = false
    }
  }

  async function removeEntry(entry: LorebookEntry): Promise<void> {
    if (saving.value) return

    saving.value = true
    try {
      await deleteLorebookEntry(entry.id)
      entries.value = entries.value.filter((item) => item.id !== entry.id)
      if (editingId.value === entry.id) startCreate()
      options.notifySuccess('世界观已删除')
    } catch (error) {
      options.notifyError(getErrorMessage(error, '删除世界观失败'))
    } finally {
      saving.value = false
    }
  }

  async function runPreview(): Promise<void> {
    const text = previewText.value.trim()
    if (!text || previewing.value) return

    previewing.value = true
    previewMessage.value = ''
    previewEntries.value = []
    try {
      const result = await previewLorebookEntries(toValue(characterId), text)
      previewEntries.value = result.matched_entries
      previewMessage.value = result.matched_entries.length ? '' : '没有触发世界观条目'
    } catch (error) {
      previewMessage.value = getErrorMessage(error, '测试触发失败')
    } finally {
      previewing.value = false
    }
  }

  function resetForCharacter(): void {
    startCreate()
    previewText.value = ''
    previewEntries.value = []
    previewMessage.value = ''
  }

  watch(
    () => toValue(characterId),
    () => {
      resetForCharacter()
      void loadEntries()
    }
  )

  onMounted(() => {
    void loadEntries()
  })

  return {
    editingId,
    errorMessage,
    form,
    keysText,
    loadEntries,
    loading,
    previewEntries,
    previewing,
    previewMessage,
    previewText,
    removeEntry,
    runPreview,
    saveEntry,
    saving,
    selectedEntry,
    selectEntry,
    sortedEntries,
    startCreate,
    toggleEntry
  }
}
