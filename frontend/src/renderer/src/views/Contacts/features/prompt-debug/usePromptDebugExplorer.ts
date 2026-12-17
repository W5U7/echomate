import {
  computed,
  onBeforeUnmount,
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

export interface PromptDebugGateway {
  getCharacterPromptReports: typeof getCharacterPromptReports
  getPromptReport: typeof getPromptReport
  getLLMRawOutput: typeof getLLMRawOutput
}

interface PromptDebugExplorerOptions {
  notifyError: (message: string) => void
  gateway?: PromptDebugGateway
}

const defaultGateway: PromptDebugGateway = {
  getCharacterPromptReports,
  getPromptReport,
  getLLMRawOutput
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
  const gateway = options.gateway ?? defaultGateway
  const reports = ref<PromptDebugReport[]>([])
  const selectedReport = ref<PromptDebugReport | null>(null)
  const llmOutput = ref<LLMRawOutputDebug | null>(null)
  const traceInput = ref('')
  const loadingList = ref(false)
  const loadingDetail = ref(false)
  const loadingOutput = ref(false)
  const errorMessage = ref('')
  const outputMessage = ref('尚未加载输出')

  let listRequestEpoch = 0
  let detailRequestEpoch = 0
  let outputRequestEpoch = 0
  let disposed = false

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

    const epoch = ++listRequestEpoch
    loadingList.value = true
    errorMessage.value = ''
    try {
      const nextReports = await gateway.getCharacterPromptReports(currentCharacterId, {
        limit: 20,
        channel: 'chat'
      })
      if (disposed || epoch !== listRequestEpoch || currentCharacterId !== toValue(characterId)) {
        return
      }
      reports.value = nextReports
      if (!selectedReport.value && reports.value.length) {
        await selectReport(reports.value[0])
      }
    } catch (error) {
      if (disposed || epoch !== listRequestEpoch) return
      errorMessage.value = getErrorMessage(error, '加载调试记录失败')
    } finally {
      if (!disposed && epoch === listRequestEpoch) {
        loadingList.value = false
      }
    }
  }

  async function selectReport(report: PromptDebugReport): Promise<void> {
    selectedReport.value = report
    traceInput.value = report.trace_id || ''
    llmOutput.value = null
    if (report.trace_id) {
      await loadOutput(report.trace_id)
    } else {
      outputRequestEpoch += 1
      loadingOutput.value = false
      outputMessage.value =
        '这条调试记录没有 trace_id，无法关联 LLM Output；请发送一条新消息后再查看。'
    }
  }

  async function loadByTraceInput(): Promise<void> {
    const traceId = traceInput.value.trim()
    if (!traceId) return

    const epoch = ++detailRequestEpoch
    loadingDetail.value = true
    errorMessage.value = ''
    try {
      const report = await gateway.getPromptReport(traceId)
      if (disposed || epoch !== detailRequestEpoch) return
      selectedReport.value = report
      llmOutput.value = null
      await loadOutput(traceId)
    } catch (error) {
      if (disposed || epoch !== detailRequestEpoch) return
      options.notifyError(getErrorMessage(error, '查询 trace 失败'))
    } finally {
      if (!disposed && epoch === detailRequestEpoch) {
        loadingDetail.value = false
      }
    }
  }

  async function loadOutput(traceId: string): Promise<void> {
    if (!traceId) return

    const epoch = ++outputRequestEpoch
    loadingOutput.value = true
    outputMessage.value = '加载中...'
    try {
      const result = await gateway.getLLMRawOutput(traceId)
      if (disposed || epoch !== outputRequestEpoch) return
      llmOutput.value = result
      outputMessage.value = ''
    } catch (error) {
      if (disposed || epoch !== outputRequestEpoch) return
      llmOutput.value = null
      outputMessage.value = getErrorMessage(
        error,
        '没有找到 LLM 输出记录；旧记录可能没有 trace_id，或该次调用保存输出失败。'
      )
    } finally {
      if (!disposed && epoch === outputRequestEpoch) {
        loadingOutput.value = false
      }
    }
  }

  function reset(): void {
    listRequestEpoch += 1
    detailRequestEpoch += 1
    outputRequestEpoch += 1
    reports.value = []
    selectedReport.value = null
    llmOutput.value = null
    traceInput.value = ''
    loadingList.value = false
    loadingDetail.value = false
    loadingOutput.value = false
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

  onBeforeUnmount(() => {
    disposed = true
    listRequestEpoch += 1
    detailRequestEpoch += 1
    outputRequestEpoch += 1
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
