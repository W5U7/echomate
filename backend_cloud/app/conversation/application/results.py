"""会话历史应用用例返回的数据结构。"""

from __future__ import annotations

from dataclasses import dataclass

from app.conversation.contracts import ConversationDTO, MessageDTO


@dataclass(slots=True)
class QueueMessageResult:
    """用户消息成功入队后返回给 HTTP 层的轻量结果。"""

    conversation: ConversationDTO
    user_message: MessageDTO
    queued_count: int
    merge_window_seconds: int
    request_id: str
    trace_id: str


@dataclass(slots=True)
class ClearConversationMessagesResult:
    """清空会话消息后的统计结果。"""

    conversation: ConversationDTO | None
    deleted_message_count: int
    deleted_merge_history_count: int


@dataclass(slots=True)
class ConversationMessagesResult:
    """会话消息分页结果。"""

    conversation: ConversationDTO
    messages: list[MessageDTO]
    has_more: bool
    next_before_id: int | None
