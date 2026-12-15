import { apiRequest } from '@renderer/services/util/api'
import type {
  Live2DProactivePreflightRequest,
  Live2DProactivePreflightResponse
} from '@renderer/types/live2dProactivePreflightContract'

export async function preflightLive2DProactiveByCharacter(
  characterId: number,
  payload: Live2DProactivePreflightRequest = {}
): Promise<Live2DProactivePreflightResponse> {
  // 截图前预检入口：先判断本轮主动候选是否成立，ready 后前端才执行截图与视觉分析。
  return apiRequest<Live2DProactivePreflightResponse>(
    `/aichat/conversations/by-character/${characterId}/live2d/proactive-preflight`,
    {
      method: 'POST',
      body: payload
    }
  )
}
