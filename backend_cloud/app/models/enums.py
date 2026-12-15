from __future__ import annotations

from enum import StrEnum


class UserStatus(StrEnum):
    ACTIVE = "active"
    DISABLED = "disabled"


class UserGender(StrEnum):
    MALE = "male"
    FEMALE = "female"
    PREFER_NOT_TO_SAY = "prefer_not_to_say"


class MessageSenderType(StrEnum):
    USER = "user"
    ASSISTANT = "assistant"


class ConversationChannel(StrEnum):
    CHAT = "chat"
    LIVE2D = "live2d"


class MergeHistoryStatus(StrEnum):
    QUEUED = "queued"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"


class MessageDeadLetterStatus(StrEnum):
    PENDING = "pending"
    HANDLED = "handled"
    RETRIED = "retried"


class MemoryRecordStatus(StrEnum):
    CANDIDATE = "candidate"
    ACTIVE = "active"
    ARCHIVED = "archived"
    CONTRADICTED = "contradicted"
