import { resolveApiUrl } from '@renderer/config/runtime'

export function openGlobalChatEventsSSE(lastEventId?: string | null): EventSource {
  const url = new URL(resolveApiUrl('/aichat/events/stream'))
  if (lastEventId) url.searchParams.set('last_event_id', lastEventId)
  return new EventSource(url.toString(), { withCredentials: true })
}
