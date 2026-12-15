"""会话模块对外稳定的 DTO 与只读视图契约。"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol


ConversationChannel = Literal["chat", "live2d"]


class ConversationSource(Protocol):
    id: int
    user_id: int
    character_id: int
    channel: str
    last_message_content: str | None
    last_message_at: datetime | None


class MessageSource(Protocol):
    id: int
    conversation_id: int
    sender_type: object
    content: str
    emotion: str | None
    merge_history_id: int | None
    turn_sequence: int | None
    message_group_type: str
    created_at: datetime


@dataclass(frozen=True, slots=True)
class ConversationDTO:
    id: int
    user_id: int
    character_id: int
    channel: ConversationChannel
    last_message_content: str | None
    last_message_at: datetime | None

    @classmethod
    def from_source(cls, source: ConversationSource) -> ConversationDTO:
        channel: ConversationChannel = "live2d" if source.channel == "live2d" else "chat"
        return cls(
            id=source.id,
            user_id=source.user_id,
            character_id=source.character_id,
            channel=channel,
            last_message_content=source.last_message_content,
            last_message_at=source.last_message_at,
        )


@dataclass(frozen=True, slots=True)
class MessageDTO:
    id: int
    conversation_id: int
    sender_type: int
    content: str
    emotion: str | None
    merge_history_id: int | None
    turn_sequence: int | None
    message_group_type: str
    created_at: datetime

    @classmethod
    def from_source(cls, source: MessageSource) -> MessageDTO:
        sender_value = getattr(source.sender_type, "value", source.sender_type)
        sender_type = 1 if sender_value == "user" else 2
        return cls(
            id=source.id,
            conversation_id=source.conversation_id,
            sender_type=sender_type,
            content=source.content,
            emotion=source.emotion,
            merge_history_id=source.merge_history_id,
            turn_sequence=source.turn_sequence,
            message_group_type=source.message_group_type,
            created_at=source.created_at,
        )


__all__ = [
    "ConversationChannel",
    "ConversationDTO",
    "ConversationSource",
    "MessageDTO",
    "MessageSource",
]
