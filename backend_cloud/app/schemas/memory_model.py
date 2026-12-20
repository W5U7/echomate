from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


MemoryCategoryLiteral = Literal["profile", "event", "note"]


class StrictMemoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CharacterMemoryItem(BaseModel):
    id: int
    user_id: int
    character_id: int
    conversation_id: int | None = None
    category: MemoryCategoryLiteral
    content: str
    pinned: bool = False
    salience: int = 60
    created_at: datetime | None = None
    updated_at: datetime | None = None


class ConversationSummaryItem(BaseModel):
    id: int
    conversation_id: int
    user_id: int
    character_id: int
    summary_text: str
    token_estimate: int = 0
    created_at: datetime | None = None
    updated_at: datetime | None = None


class CharacterMemorySnapshotResponse(BaseModel):
    user_id: int
    character_id: int
    conversation_id: int | None = None
    memories: list[CharacterMemoryItem]
    conversation_summary: ConversationSummaryItem | None = None


class CharacterMemoryCreateRequest(StrictMemoryRequest):
    category: MemoryCategoryLiteral = "note"
    content: str = Field(..., min_length=1, max_length=2000)
    pinned: bool = False

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("记忆内容不能为空")
        return cleaned


class CharacterMemoryUpdateRequest(StrictMemoryRequest):
    category: MemoryCategoryLiteral | None = None
    content: str | None = Field(default=None, min_length=1, max_length=2000)
    pinned: bool | None = None

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("记忆内容不能为空")
        return cleaned

    @model_validator(mode="after")
    def reject_explicit_null_fields(self) -> "CharacterMemoryUpdateRequest":
        for field_name in self.model_fields_set:
            if getattr(self, field_name) is None:
                raise ValueError(f"{field_name} 不能为 null")
        return self


class CharacterMemoryResponse(BaseModel):
    memory: CharacterMemoryItem


class CharacterMemoryDeleteResponse(BaseModel):
    result: Literal["deleted"]
    memory_id: int
