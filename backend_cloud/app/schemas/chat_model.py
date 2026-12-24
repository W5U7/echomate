from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.contracts.live2d import (
    Live2DProactiveQueueStatus,
    Live2DProactiveSource,
    Live2DProactiveTriggerType,
    ProactiveFeedbackSignal,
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
    reply_to_proactive_message_id: int | None = Field(default=None, ge=1)


class Live2DProactiveMessageRequest(StrictChatRequest):
    """正式触发主动消息的请求体，支持手动触发与定时文本陪伴。"""

    candidate_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    topic: str | None = Field(default=None, max_length=240)
    trigger_type: Live2DProactiveTriggerType = "schedule"
    source: Live2DProactiveSource = "system_nudge"


class Live2DProactiveSignalRequest(StrictChatRequest):
    """桌宠周期主动互动候选信号。"""

    candidate_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class Live2DProactiveFeedbackRequest(StrictChatRequest):
    """用户对桌宠主动气泡的显式或隐式反馈信号。"""

    interaction_id: str = Field(..., min_length=1, max_length=64)
    observation_id: str | None = Field(default=None, max_length=64)
    signal_type: ProactiveFeedbackSignal
    topic_tag: str | None = Field(default=None, max_length=64)
    app_category: str | None = Field(default=None, max_length=64)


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


class Live2DProactiveObserveAcceptedResponse(BaseModel):
    status: Literal["accepted", "skipped_cooldown", "skipped_busy"] = "accepted"
    candidate_id: str
    observation_id: str | None = None
    trace_id: str
    skip_reason: str | None = None
    retry_after_seconds: int | None = None
    next_check_after_seconds: int | None = None


class Live2DProactiveFeedbackResponse(BaseModel):
    interaction_id: str
    signal_type: ProactiveFeedbackSignal
    effective_interval_seconds: int
    consecutive_ignores: int
    daily_bubble_used: int
    daily_bubble_budget: int


class Live2DCompanionBondResponse(BaseModel):
    pet_affinity: float
    play_count: int
    bounce_count: int
    mood_stance: Literal["neutral", "sulking", "playful", "soothed"]
    cool_down_until: str | None = None
    last_interaction_kind: str | None = None
    last_interaction_at: str | None = None


class Live2DCompanionBondSyncRequest(StrictChatRequest):
    """前端桌宠短时交互状态向服务端 companion_bond 持久层的轻量节流同步。"""

    pet_affinity: float | None = Field(default=None, ge=0.0, le=1.0, allow_inf_nan=False)
    play_delta: int = Field(default=0, ge=0, le=50)
    bounce_delta: int = Field(default=0, ge=0, le=50)
    mood_stance: Literal["neutral", "sulking", "playful", "soothed"] | None = None
    cool_down_seconds: int | None = Field(default=None, ge=0, le=3600)
    clear_cooldown: bool = False
    interaction_kind: str | None = Field(default=None, max_length=48)
    record_stress_relief_memory: bool = False


class Live2DCompanionActivityItem(BaseModel):
    """SpotMe 透明静默陪伴记录单条摘要（严格脱敏，不含原始截图与敏感窗口标题）。"""

    ts: str
    observation_id: str
    action: Literal["silent", "react_only", "bubble_comment"]
    app_category: str
    activity: str
    workstream_pattern: str
    summary_label: str


class Live2DCompanionActivityResponse(BaseModel):
    items: list[Live2DCompanionActivityItem]
    companion_bond: Live2DCompanionBondResponse
    daily_bubble_used: int
    daily_bubble_budget: int
