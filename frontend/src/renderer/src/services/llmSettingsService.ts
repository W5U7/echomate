import { isDesktopApiProtocolActive, resolveApiUrl } from '@renderer/config/runtime'
import { expireSession } from '@renderer/services/sessionCoordinator'
import { apiRequest, refreshAccessToken } from '@renderer/services/util/api'
import { ApiAuthenticationExpiredError } from '@renderer/types/common'
import { isRecord } from '@shared/guards'
import type {
  LlmSettingsOverview,
  LlmSlotConfigView,
  LlmSlotDeleteResponse,
  LlmSlotKey,
  LlmSlotTestRequest,
  LlmSlotTestResponse,
  LlmSlotUpsertRequest,
  UsageAnalyticsQuery,
  UsageAnalyticsResponse
} from '@renderer/types/llmSettingsType'

export async function getLlmSettingsOverview(): Promise<LlmSettingsOverview> {
  return apiRequest<LlmSettingsOverview>('/settings/llm', { method: 'GET' })
}

export async function updateLlmRouting(
  fallbackToPlatformEnabled: boolean
): Promise<LlmSettingsOverview> {
  return apiRequest<LlmSettingsOverview>('/settings/llm/routing', {
    method: 'PUT',
    body: {
      fallback_to_platform_enabled: fallbackToPlatformEnabled
    }
  })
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

export function buildUsageQueryString(query: UsageAnalyticsQuery): string {
  const params = new URLSearchParams()
  if (query.preset) params.set('preset', query.preset)
  if (query.start) params.set('start', query.start)
  if (query.end) params.set('end', query.end)
  if (query.granularity) params.set('granularity', query.granularity)
  if (query.tz) params.set('tz', query.tz)
  if (query.source && query.source !== 'all') params.set('source', query.source)
  if (query.purpose && query.purpose !== 'all') params.set('purpose', query.purpose)
  if (query.model && query.model !== 'all') params.set('model', query.model)
  const serialized = params.toString()
  return serialized ? `?${serialized}` : ''
}

export async function getUsageAnalytics(
  query: UsageAnalyticsQuery,
  options: { signal?: AbortSignal } = {}
): Promise<UsageAnalyticsResponse> {
  const qs = buildUsageQueryString(query)
  return apiRequest<UsageAnalyticsResponse>(`/usage/analytics${qs}`, {
    method: 'GET',
    signal: options.signal
  })
}

export async function exportUsageCsv(
  query: UsageAnalyticsQuery
): Promise<{ filename: string; blob: Blob }> {
  const qs = buildUsageQueryString(query)
  const url = resolveApiUrl(`/usage/export${qs}`)

  const fetchWithTimeout = async (): Promise<Response> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20000)
    try {
      return await fetch(url, {
        method: 'GET',
        credentials: isDesktopApiProtocolActive() ? 'omit' : 'include',
        signal: controller.signal
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error('导出请求超时，请稍后重试')
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  let response = await fetchWithTimeout()

  if (response.status === 401) {
    try {
      await refreshAccessToken()
    } catch (error) {
      if (error instanceof ApiAuthenticationExpiredError) {
        await expireSession()
      }
      throw error
    }
    response = await fetchWithTimeout()
    if (response.status === 401) {
      await expireSession()
      throw new Error('登录状态已过期，请重新登录')
    }
  }

  if (!response.ok) {
    let serverMessage = ''
    try {
      const parsed: unknown = await response.json()
      if (isRecord(parsed) && typeof parsed.message === 'string' && parsed.message.trim()) {
        serverMessage = parsed.message.trim()
      }
    } catch {
      // Non-JSON error body
    }
    throw new Error(serverMessage || `导出失败（HTTP ${response.status}）`)
  }

  const disposition = response.headers.get('content-disposition') || ''
  const filenameMatch = /filename="([^"]+)"/i.exec(disposition)
  const filename = filenameMatch?.[1] || 'echomate-usage.csv'
  const blob = await response.blob()
  return { filename, blob }
}
