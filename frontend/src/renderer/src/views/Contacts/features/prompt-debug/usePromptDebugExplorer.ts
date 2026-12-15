import {
  computed,
  onMounted,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref
} from 'vue'

import {
  getCharacterPromptReports,
  getLLMRawOutput,
  getPromptReport
} from '@renderer/services/debugService'
import type { LLMRawOutputDebug, PromptDebugReport } from '@renderer/types/debugServiceType'
import { getErrorMessage } from '@renderer/utils'
import { promptModelName } from './presentation'

interface PromptDebugExplorerOptions {
  notifyError: (message: string) => void
}

interface PromptDebugExplorer {
  displayModelName: ComputedRef<string>
  errorMessage: Ref<string>
  llmOutput: Ref<LLMRawOutputDebug | null>
  loadingDetail: Ref<boolean>
  loadingList: Ref<boolean>
  loadingOutput: Ref<boolean>
  loadByTraceInput: () => Promise<void>
  loadOutput: (traceId: string) => Promise<void>
  loadReports: () => Promise<void>
  lorebookRefs: ComputedRef<PromptDebugReport['included_lorebook_refs']>
  outputMessage: Ref<string>
  reports: Ref<PromptDebugReport[]>
  selectedReport: Ref<PromptDebugReport | null>
  selectedTraceId: ComputedRef<string>
  selectReport: (report: PromptDebugReport) => Promise<void>
  traceInput: Ref<string>
}

export function usePromptDebugExplorer(
  characterId: MaybeRefOrGetter<number>,
  options: PromptDebugExplorerOptions
): PromptDebugExplorer {
  const reports = ref<PromptDebugReport[]>([])
  const selectedReport = ref<PromptDebugReport | null>(null)
  const llmOutput = ref<LLMRawOutputDebug | null>(null)
  const traceInput = ref('')
  const loadingList = ref(false)
  const loadingDetail = ref(false)
  const loadingOutput = ref(false)
  const errorMessage = ref('')
  const outputMessage = ref('尚未加载输出')

  const selectedTraceId = computed(() => selectedReport.value?.trace_id || '')
  const lorebookRefs = computed(() => selectedReport.value?.included_lorebook_refs || [])
  const displayModelName = computed(() => {
    const reportModelName = selectedReport.value?.model_name?.trim()
    if (reportModelName) return reportModelName
    return llmOutput.value ? promptModelName(llmOutput.value) : '-'
  })

  async function loadReports(): Promise<void> {
    const currentCharacterId = toValue(characterId)
    if (!currentCharacterId || Number.isNaN(currentCharacterId)) {
      errorMessage.value = '无效的伙伴 ID'
      return
    }

    loadingList.value = true
    errorMessage.value = ''
    try {
      reports.value = await getCharacterPromptReports(currentCharacterId, {
        limit: 20,
        channel: 'chat'
      })
      if (!selectedReport.value && reports.value.length) {
        await selectReport(reports.value[0])
      }
    } catch (error) {
      errorMessage.value = getErrorMessage(error, '加载调试记录失败')
    } finally {
      loadingList.value = false
    }
  }

  async function selectReport(report: PromptDebugReport): Promise<void> {
    selectedReport.value = report
    traceInput.value = report.trace_id || ''
    llmOutput.value = null
    outputMessage.value = report.trace_id
      ? '尚未加载输出'
      : '这条调试记录没有 trace_id，无法关联 LLM Output；请发送一条新消息后再查看。'
    if (report.trace_id) {
      await loadOutput(report.trace_id)
    }
  }

  async function loadByTraceInput(): Promise<void> {
    const traceId = traceInput.value.trim()
    if (!traceId || loadingDetail.value) return

    loadingDetail.value = true
    errorMessage.value = ''
    try {
      selectedReport.value = await getPromptReport(traceId)
      llmOutput.value = null
      await loadOutput(traceId)
    } catch (error) {
      options.notifyError(getErrorMessage(error, '查询 trace 失败'))
    } finally {
      loadingDetail.value = false
    }
  }

  async function loadOutput(traceId: string): Promise<void> {
    if (!traceId || loadingOutput.value) return

    loadingOutput.value = true
    outputMessage.value = '加载中...'
    try {
      llmOutput.value = await getLLMRawOutput(traceId)
      outputMessage.value = ''
    } catch (error) {
      llmOutput.value = null
      outputMessage.value = getErrorMessage(
        error,
        '没有找到 LLM 输出记录；旧记录可能没有 trace_id，或该次调用保存输出失败。'
      )
    } finally {
      loadingOutput.value = false
    }
  }

  function reset(): void {
    reports.value = []
    selectedReport.value = null
    llmOutput.value = null
    traceInput.value = ''
    outputMessage.value = '尚未加载输出'
  }

  watch(
    () => toValue(characterId),
    () => {
      reset()
      void loadReports()
    }
  )

  onMounted(() => {
    void loadReports()
  })

  return {
    displayModelName,
    errorMessage,
    llmOutput,
    loadingDetail,
    loadingList,
    loadingOutput,
    loadByTraceInput,
    loadOutput,
    loadReports,
    lorebookRefs,
    outputMessage,
    reports,
    selectedReport,
    selectedTraceId,
    selectReport,
    traceInput
  }
}
