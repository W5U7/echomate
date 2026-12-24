from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.contracts.live2d import DEFAULT_LIVE2D_MODEL_ID, Live2DModelId, normalize_live2d_model_id
from app.contracts.message import PendingMessageBatch
from app.contracts.runtime import CharacterReplyContext, CharacterRuntimeState, ConversationHistoryItem
from app.contracts.species import get_species_ecosystem_spec

_UTC_PLUS_8 = timezone(timedelta(hours=8))


_SPECIAL_PROACTIVE_TOPIC_QUERIES: dict[str, str] = {
    "dog_attention_beg": "dog_attention_beg 求关注 摸头 散步 早安",
    "slime_stress_bounce": "slime_stress_bounce 解压 揉捏 皇冠 冒泡 能量果冻",
}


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
        resolved_model_id: Live2DModelId = (
            normalize_live2d_model_id(character_context.model_id)
            if character_context is not None
            else DEFAULT_LIVE2D_MODEL_ID
        )
        normalized_history = list(history_messages or [])
        retrieval_query = (
            self._build_retrieval_query(
                batch,
                model_id=resolved_model_id,
                history_messages=normalized_history,
            )
            if is_proactive
            else current_user_message
        )

        if character_context is None:
            return CharacterRuntimeState(
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id,
                current_user_message=current_user_message,
                current_message_time=batch.window_closed_at,
                trace_id=batch.trace_id,
                history_messages=normalized_history,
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
            model_id=resolved_model_id,
            history_messages=normalized_history,
            proactive_context=batch.proactive_context,
            turn_kind=turn_kind,
            runtime_instruction=runtime_instruction,
            retrieval_query=retrieval_query,
        )

    @staticmethod
    def _build_retrieval_query(
        batch: PendingMessageBatch,
        *,
        model_id: Live2DModelId = DEFAULT_LIVE2D_MODEL_ID,
        history_messages: list[ConversationHistoryItem] | None = None,
    ) -> str:
        """用主动互动建议话题、物种关键词与近期对话片段构造召回查询，避免拿系统任务文本误触发。"""
        context = batch.proactive_context
        if context is not None and isinstance(context.suggested_topic, str):
            topic = context.suggested_topic.strip()
            if topic:
                return _SPECIAL_PROACTIVE_TOPIC_QUERIES.get(topic, topic)

        parts: list[str] = []
        species_spec = get_species_ecosystem_spec(model_id)
        if species_spec.proactive_recall_keywords:
            parts.append(" ".join(species_spec.proactive_recall_keywords))
        if model_id == "pixel-cat":
            local_time = (batch.window_closed_at or datetime.now(timezone.utc)).astimezone(_UTC_PLUS_8)
            if local_time.hour >= 23 or local_time.hour < 5:
                parts.append("深夜 熬夜")

        for item in (history_messages or [])[-2:]:
            snippet = " ".join((item.content or "").split()).strip()[:80]
            if snippet:
                parts.append(snippet)

        return " ".join(parts).strip()
