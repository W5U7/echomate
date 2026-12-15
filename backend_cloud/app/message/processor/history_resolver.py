from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.runtime import ConversationHistoryItem
from app.crud.merge_history import list_completed_merge_histories_by_conversation


class ConversationHistoryResolver:
    """Read recent completed merge histories as prompt-ready dialogue items."""

    def __init__(self, *, max_messages: int = 20) -> None:
        """设置进入 prompt 的最近历史消息条数上限。"""
        self._max_messages = max(1, int(max_messages))

    async def resolve(
        self,
        *,
        db: AsyncSession,
        conversation_id: int,
    ) -> list[ConversationHistoryItem]:
        """读取已完成 merge history，并拆成 user/assistant 两类历史项。"""
        merge_histories = await list_completed_merge_histories_by_conversation(
            db=db,
            conversation_id=conversation_id,
            limit=self._max_messages,
        )
        history: list[ConversationHistoryItem] = []
        for item in merge_histories:
            merge_history_id = item.id
            created_at = item.created_at
            turn_kind = getattr(item, "turn_kind", "user")
            if turn_kind == "user" and item.merged_user_content.strip():
                history.append(
                    ConversationHistoryItem(
                        id=merge_history_id,
                        sender_type="user",
                        content=item.merged_user_content,
                        message_group_type="merged_user",
                        merge_history_id=merge_history_id,
                        created_at=created_at,
                    )
                )
            if item.assistant_content.strip():
                history.append(
                    ConversationHistoryItem(
                        id=merge_history_id,
                        sender_type="assistant",
                        content=item.assistant_content,
                        message_group_type="assistant_full",
                        merge_history_id=merge_history_id,
                        created_at=created_at,
                    )
                )
        return history[-self._max_messages :]
