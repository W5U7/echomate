from __future__ import annotations

from app.contracts.runtime import CharacterReplyContext, CharacterRuntimeState, ConversationHistoryItem
from app.contracts.message import PendingMessageBatch


class RuntimeStateResolver:
    """Convert a worker batch plus resolved profile data into runtime state."""

    def resolve(
        self,
        *,
        batch: PendingMessageBatch,
        character_context: CharacterReplyContext | None = None,
        history_messages: list[ConversationHistoryItem] | None = None,
    ) -> CharacterRuntimeState:
        """把 worker batch 转成角色运行时状态。

        Live2D 主动消息的 proactive_context 在这里随 batch 进入 runtime state，
        后续 ContextPlanner 会把它转为 prompt block。
        """
        turn_kind = batch.turn_kind
        is_proactive = turn_kind == "proactive"
        current_user_message = "" if is_proactive else batch.merged_text.strip()
        runtime_instruction = batch.merged_text.strip() if is_proactive else None
        retrieval_query = self._build_retrieval_query(batch) if is_proactive else current_user_message

        if character_context is None:
            return CharacterRuntimeState(
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id,
                current_user_message=current_user_message,
                current_message_time=batch.window_closed_at,
                trace_id=batch.trace_id,
                history_messages=list(history_messages or []),
                proactive_context=batch.proactive_context,
                turn_kind=turn_kind,
                runtime_instruction=runtime_instruction,
                retrieval_query=retrieval_query,
            )

        return CharacterRuntimeState(
            user_id=batch.user_id,
            character_id=batch.character_id,
            conversation_id=batch.conversation_id,
            current_user_message=current_user_message,
            current_message_time=batch.window_closed_at,
            trace_id=batch.trace_id,
            system_prompt=character_context.system_prompt,
            personality_traits=character_context.personality_traits,
            speaking_style=character_context.speaking_style,
            user_astro=character_context.user_astro,
            history_messages=list(history_messages or []),
            proactive_context=batch.proactive_context,
            turn_kind=turn_kind,
            runtime_instruction=runtime_instruction,
            retrieval_query=retrieval_query,
        )

    @staticmethod
    def _build_retrieval_query(batch: PendingMessageBatch) -> str:
        """用主动观察事实构造召回查询，避免拿系统任务文本命中记忆或世界书。"""
        context = batch.proactive_context
        if context is None:
            return ""
        parts = [context.screen_summary, context.screen_activity, context.suggested_topic]
        return " ".join(part.strip() for part in parts if isinstance(part, str) and part.strip())
