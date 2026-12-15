import { apiRequest } from '@renderer/services/util/api'
import type {
  Live2DProactiveTaskDebug,
  Live2DProactiveTaskSummaryDebug,
  LLMRawOutputDebug,
  PromptDebugReport,
  ScreenObservationDebugReport,
  ScreenObservationImageDeleteResult
} from '@renderer/types/debugServiceType'

type PromptReportChannel = 'chat' | 'live2d'

interface CharacterPromptReportOptions {
  limit?: number
  channel?: PromptReportChannel
}

export async function getCharacterPromptReports(
  characterId: number,
  options: CharacterPromptReportOptions = {}
): Promise<PromptDebugReport[]> {
  const { limit = 20, channel = 'chat' } = options
  const params = new URLSearchParams({
    limit: String(limit),
    channel
  })
  return apiRequest<PromptDebugReport[]>(
    `/debug/characters/${characterId}/prompt-reports?${params.toString()}`
  )
}

export async function getPromptReport(traceId: string): Promise<PromptDebugReport> {
  return apiRequest<PromptDebugReport>(`/debug/prompts/${encodeURIComponent(traceId)}`)
}

export async function getLLMRawOutput(traceId: string): Promise<LLMRawOutputDebug> {
  return apiRequest<LLMRawOutputDebug>(`/debug/llm-outputs/${encodeURIComponent(traceId)}`)
}

export async function getCharacterScreenObservationDebugReports(
  characterId: number,
  options: { limit?: number; beforeId?: number } = {}
): Promise<ScreenObservationDebugReport[]> {
  const params = new URLSearchParams({ limit: String(options.limit ?? 20) })
  if (options.beforeId) params.set('before_id', String(options.beforeId))
  return apiRequest<ScreenObservationDebugReport[]>(
    `/debug/characters/${characterId}/screen-observations?${params.toString()}`
  )
}

export async function deleteScreenObservationImages(
  observationIds: string[]
): Promise<ScreenObservationImageDeleteResult[]> {
  return apiRequest<ScreenObservationImageDeleteResult[], { observation_ids: string[] }>(
    '/debug/screen-observations/images/delete',
    {
      method: 'POST',
      body: { observation_ids: observationIds }
    }
  )
}

export async function getCharacterLive2DProactiveTasks(
  characterId: number,
  limit: number = 20
): Promise<Live2DProactiveTaskSummaryDebug[]> {
  return apiRequest<Live2DProactiveTaskSummaryDebug[]>(
    `/debug/characters/${characterId}/live2d-proactive-tasks?limit=${limit}`
  )
}

export async function getCharacterLive2DProactiveTask(
  characterId: number,
  taskId: string
): Promise<Live2DProactiveTaskDebug> {
  return apiRequest<Live2DProactiveTaskDebug>(
    `/debug/characters/${characterId}/live2d-proactive-tasks/${encodeURIComponent(taskId)}`
  )
}
