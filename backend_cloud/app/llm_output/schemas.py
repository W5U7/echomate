from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


ReplyEmotion = Literal["calm", "sad", "angry", "happy", "disappointed"]
ScreenProactiveAction = Literal["silent", "react_only", "bubble_comment"]
ScreenProactiveMicroAction = Literal["none", "nod", "peek", "cheer", "sigh"]
ScreenProactiveChangeLevel = Literal["initial", "unchanged", "minor", "major"]


class StructuredReply(BaseModel):
    model_config = ConfigDict(extra="forbid")

    visible_text: str
    emotion: ReplyEmotion


class ScreenProactiveReply(BaseModel):
    """VLM-First 一体化多模态主动观察输出契约。"""

    model_config = ConfigDict(extra="ignore")

    action: ScreenProactiveAction
    skip_reason: str | None = None
    change_level: ScreenProactiveChangeLevel = "major"
    activity: str = Field(default="unknown", max_length=64)
    topic_tag: str | None = Field(default=None, max_length=64)
    app_category: str | None = Field(default=None, max_length=64)
    workstream_pattern: str | None = Field(default=None, max_length=160)
    confidence: int = Field(default=70, ge=0, le=100)
    salience_score: int = Field(default=50, ge=0, le=100)
    scene_summary: str = Field(default="", max_length=240)
    visual_evidence: str | None = Field(default=None, max_length=240)
    visual_anchors: list[str] = Field(default_factory=list, max_length=8)
    memory_draft: str | None = Field(default=None, max_length=240)
    bubble_text: str | None = Field(default=None, max_length=120)
    compact_text: str | None = Field(default=None, max_length=80)
    emotion: ReplyEmotion = "calm"
    micro_action: ScreenProactiveMicroAction = "none"
