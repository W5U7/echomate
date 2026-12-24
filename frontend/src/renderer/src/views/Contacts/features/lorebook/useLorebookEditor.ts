import {
  computed,
  onBeforeUnmount,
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
  estimateLorebookTokens,
  isLorebookFormDirty,
  normalizeLorebookKeys,
  sortLorebookEntries,
  validateLorebookRegex,
  type LorebookForm
} from './rules'

interface LorebookEditorOptions {
  notifyError: (message: string) => void
  notifySuccess: (message: string) => void
}

interface LorebookEditor {
  addKeywordChip: (raw: string) => void
  editingId: Ref<number | null>
  errorMessage: Ref<string>
  estimatedTokens: ComputedRef<number>
  form: LorebookForm
  isDirty: ComputedRef<boolean>
  keywordChips: ComputedRef<string[]>
  loadEntries: () => Promise<void>
  loading: Ref<boolean>
  previewEntries: Ref<LorebookPreviewEntry[]>
  previewing: Ref<boolean>
  previewMessage: Ref<string>
  previewText: Ref<string>
  regexError: ComputedRef<string>
  removeEntry: (entry: LorebookEntry) => Promise<void>
  removeKeywordChip: (keyword: string) => void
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
  let loadEpoch = 0
  let disposed = false

  function isCurrent(epoch: number, expectedCharacterId: number): boolean {
    return !disposed && epoch === loadEpoch && expectedCharacterId === toValue(characterId)
  }

  const sortedEntries = computed(() => sortLorebookEntries(entries.value))
  const keywordChips = computed(() => normalizeLorebookKeys(keysText.value))
  const regexError = computed(() =>
    form.trigger_type === 'regex' ? validateLorebookRegex(form.regex_pattern) : ''
  )
  const estimatedTokens = computed(() => estimateLorebookTokens(form.content))
  const isDirty = computed(() => isLorebookFormDirty(form, keysText.value, selectedEntry.value))

  function addKeywordChip(raw: string): void {
    const merged = normalizeLorebookKeys(`${keysText.value}, ${raw}`)
    keysText.value = merged.join(', ')
  }

  function removeKeywordChip(keyword: string): void {
    const lowered = keyword.toLowerCase()
    const remaining = keywordChips.value.filter((item) => item.toLowerCase() !== lowered)
    keysText.value = remaining.join(', ')
  }

  async function loadEntries(): Promise<void> {
    const currentCharacterId = toValue(characterId)
    if (!currentCharacterId || Number.isNaN(currentCharacterId)) {
      errorMessage.value = '无效的伙伴 ID'
      return
    }

    const epoch = ++loadEpoch
    loading.value = true
    errorMessage.value = ''
    try {
      const nextEntries = await getLorebookEntries(currentCharacterId)
      if (!isCurrent(epoch, currentCharacterId)) return
      entries.value = nextEntries
      if (editingId.value) {
        const refreshed = entries.value.find((entry) => entry.id === editingId.value)
        if (refreshed) {
          selectEntry(refreshed)
        } else {
          startCreate()
        }
      }
    } catch (error) {
      if (!isCurrent(epoch, currentCharacterId)) return
      errorMessage.value = getErrorMessage(error, '加载世界观失败')
    } finally {
      if (epoch === loadEpoch) {
        loading.value = false
      }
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

    const activeCharacterId = toValue(characterId)
    const epoch = loadEpoch
    saving.value = true
    try {
      const saved = editingId.value
        ? await updateLorebookEntry(editingId.value, payload)
        : await createLorebookEntry(activeCharacterId, payload)
      if (!isCurrent(epoch, activeCharacterId)) return
      await loadEntries()
      if (disposed || activeCharacterId !== toValue(characterId)) return
      const current = entries.value.find((entry) => entry.id === saved.id)
      if (current) selectEntry(current)
      options.notifySuccess('世界观已保存')
    } catch (error) {
      if (!isCurrent(epoch, activeCharacterId)) return
      options.notifyError(getErrorMessage(error, '保存世界观失败'))
    } finally {
      if (disposed || activeCharacterId === toValue(characterId)) {
        saving.value = false
      }
    }
  }

  async function toggleEntry(entry: LorebookEntry): Promise<void> {
    if (saving.value) return

    const activeCharacterId = toValue(characterId)
    const epoch = loadEpoch
    saving.value = true
    try {
      const updated = await updateLorebookEntry(entry.id, { enabled: !entry.enabled })
      if (!isCurrent(epoch, activeCharacterId)) return
      const index = entries.value.findIndex((item) => item.id === updated.id)
      if (index >= 0) entries.value[index] = updated
      if (editingId.value === updated.id) selectEntry(updated)
      options.notifySuccess(updated.enabled ? '条目已启用' : '条目已停用')
    } catch (error) {
      if (!isCurrent(epoch, activeCharacterId)) return
      options.notifyError(getErrorMessage(error, '更新条目失败'))
    } finally {
      if (epoch === loadEpoch) {
        saving.value = false
      }
    }
  }

  async function removeEntry(entry: LorebookEntry): Promise<void> {
    if (saving.value) return

    const activeCharacterId = toValue(characterId)
    const epoch = loadEpoch
    saving.value = true
    try {
      await deleteLorebookEntry(entry.id)
      if (!isCurrent(epoch, activeCharacterId)) return
      entries.value = entries.value.filter((item) => item.id !== entry.id)
      if (editingId.value === entry.id) startCreate()
      options.notifySuccess('世界观已删除')
    } catch (error) {
      if (!isCurrent(epoch, activeCharacterId)) return
      options.notifyError(getErrorMessage(error, '删除世界观失败'))
    } finally {
      if (epoch === loadEpoch) {
        saving.value = false
      }
    }
  }

  async function runPreview(): Promise<void> {
    const text = previewText.value.trim()
    if (!text || previewing.value) return

    const activeCharacterId = toValue(characterId)
    const epoch = loadEpoch
    previewing.value = true
    previewMessage.value = ''
    previewEntries.value = []
    try {
      const result = await previewLorebookEntries(activeCharacterId, text)
      if (!isCurrent(epoch, activeCharacterId)) return
      previewEntries.value = result.matched_entries
      previewMessage.value = result.matched_entries.length ? '' : '没有触发世界观条目'
    } catch (error) {
      if (!isCurrent(epoch, activeCharacterId)) return
      previewMessage.value = getErrorMessage(error, '测试触发失败')
    } finally {
      if (epoch === loadEpoch) {
        previewing.value = false
      }
    }
  }

  function resetForCharacter(): void {
    loadEpoch += 1
    entries.value = []
    errorMessage.value = ''
    saving.value = false
    previewing.value = false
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

  onBeforeUnmount(() => {
    disposed = true
    loadEpoch += 1
  })

  return {
    addKeywordChip,
    editingId,
    errorMessage,
    estimatedTokens,
    form,
    isDirty,
    keywordChips,
    loadEntries,
    loading,
    previewEntries,
    previewing,
    previewMessage,
    previewText,
    regexError,
    removeEntry,
    removeKeywordChip,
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
