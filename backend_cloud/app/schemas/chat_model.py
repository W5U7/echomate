from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.contracts.live2d import (
    Live2DProactivePreflightStatus,
    Live2DProactiveQueueStatus,
    Live2DProactiveSource,
    Live2DProactiveTriggerType,
)


class ConversationResponse(BaseModel):
    id: int
    user_id: int
    character_id: int
    channel: Literal["chat", "live2d"] = "chat"
    last_message_content: str | None = None
    last_message_at: datetime | None = None


class MessageResponse(BaseModel):
    id: int
    conversation_id: int
    sender_type: int
    content: str
    emotion: str | None = None
    merge_history_id: int | None = None
    turn_sequence: int | None = None
    message_group_type: str
    created_at: datetime


class ConversationMessagesResponse(BaseModel):
    conversation: ConversationResponse
    messages: list[MessageResponse]
    has_more: bool
    next_before_id: int | None = None


class ConversationClearResponse(BaseModel):
    conversation: ConversationResponse | None = None
    deleted_message_count: int
    deleted_merge_history_count: int


class StrictChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ConversationChatRequest(StrictChatRequest):
    message: str = Field(..., min_length=1, max_length=4000)


class Live2DProactiveMessageRequest(StrictChatRequest):
    """正式触发主动消息的请求体，支持手动触发和截图 follow-up。"""

    candidate_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    topic: str | None = Field(default=None, max_length=240)
    trigger_type: Live2DProactiveTriggerType = "schedule"
    source: Live2DProactiveSource = "system_nudge"
    observation_id: str | None = Field(default=None, max_length=128)
    decision_ticket: str | None = Field(default=None, min_length=1, max_length=1024)


class Live2DProactiveSignalRequest(StrictChatRequest):
    """桌宠周期主动互动候选信号。"""

    candidate_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class Live2DProactivePreflightRequest(StrictChatRequest):
    """截图前预检请求体，ready 后前端才执行截图与视觉分析。"""

    candidate_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class ConversationQueuedResponse(BaseModel):
    conversation: ConversationResponse
    user_message: MessageResponse
    queued_count: int
    merge_window_seconds: int
    request_id: str
    trace_id: str
    status: Literal["queued"] = "queued"


class Live2DProactiveAttemptResponse(BaseModel):
    status: Live2DProactiveQueueStatus
    task_id: str | None = None
    skip_reason: str | None = None
    retry_after_seconds: int | None = None
    next_check_after_seconds: int | None = None


class Live2DProactivePreflightResponse(BaseModel):
    candidate_id: str
    status: Live2DProactivePreflightStatus = "ready"
    decision_ticket: str | None = None
    skip_reason: str | None = None
    retry_after_seconds: int | None = None
    next_check_after_seconds: int | None = None
