import { apiRequest } from '@renderer/services/util/api'
import type {
  LlmSettingsOverview,
  LlmSlotConfigView,
  LlmSlotDeleteResponse,
  LlmSlotKey,
  LlmSlotTestRequest,
  LlmSlotTestResponse,
  LlmSlotUpsertRequest,
  UsageSummaryResponse
} from '@renderer/types/llmSettingsType'

export async function getLlmSettingsOverview(): Promise<LlmSettingsOverview> {
  return apiRequest<LlmSettingsOverview>('/settings/llm', { method: 'GET' })
}

export async function upsertLlmSlot(
  slot: LlmSlotKey,
  payload: LlmSlotUpsertRequest
): Promise<LlmSlotConfigView> {
  return apiRequest<LlmSlotConfigView>(`/settings/llm/slots/${slot}`, {
    method: 'PUT',
    body: payload
  })
}

export async function testLlmSlot(
  slot: LlmSlotKey,
  payload?: LlmSlotTestRequest
): Promise<LlmSlotTestResponse> {
  return apiRequest<LlmSlotTestResponse>(`/settings/llm/slots/${slot}/test`, {
    method: 'POST',
    body: payload ?? {},
    timeout: 20000
  })
}

export async function deleteLlmSlot(slot: LlmSlotKey): Promise<LlmSlotDeleteResponse> {
  return apiRequest<LlmSlotDeleteResponse>(`/settings/llm/slots/${slot}`, {
    method: 'DELETE'
  })
}

export async function getUsageSummary(
  tz?: string,
  options: { signal?: AbortSignal } = {}
): Promise<UsageSummaryResponse> {
  const qs = tz ? `?tz=${encodeURIComponent(tz)}` : ''
  return apiRequest<UsageSummaryResponse>(`/usage/summary${qs}`, {
    method: 'GET',
    signal: options.signal
  })
}
