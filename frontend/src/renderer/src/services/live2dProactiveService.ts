import { apiRequest } from '@renderer/services/util/api'
import type {
  Live2DProactiveMessageRequest,
  Live2DProactiveAttemptResult,
  Live2DProactiveSignalRequest
} from '@renderer/types/live2dProactiveContract'

export async function triggerLive2DProactiveMessageByCharacter(
  characterId: number,
  payload: Live2DProactiveMessageRequest = {}
): Promise<Live2DProactiveAttemptResult> {
  // 主动消息统一触发入口：手动触发、截图分析后的 follow-up 都走这里进入后端入队决策。
  return apiRequest<Live2DProactiveAttemptResult>(
    `/aichat/conversations/by-character/${characterId}/live2d/proactive`,
    {
      method: 'POST',
      body: payload
    }
  )
}

export async function reportLive2DProactiveSignalByCharacter(
  characterId: number,
  payload: Live2DProactiveSignalRequest = {}
): Promise<Live2DProactiveAttemptResult> {
  // 周期主动互动候选入口：后端按主动频率和概率决定是否生成回复。
  return apiRequest<Live2DProactiveAttemptResult>(
    `/aichat/conversations/by-character/${characterId}/live2d/proactive-signals`,
    {
      method: 'POST',
      body: payload
    }
  )
}
