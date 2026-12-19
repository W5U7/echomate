import { isDesktopApiProtocolActive, resolveApiUrl } from '@renderer/config/runtime'
import type { ChatStreamEventSourceLike } from '@renderer/services/chatStreamManager'

export function openGlobalChatEventsSSE(lastEventId?: string | null): ChatStreamEventSourceLike {
  const url = new URL(resolveApiUrl('/aichat/events/stream'))
  if (lastEventId) url.searchParams.set('last_event_id', lastEventId)
  return new EventSource(url.toString(), {
    withCredentials: !isDesktopApiProtocolActive()
  })
}
