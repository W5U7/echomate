from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from app.lorebook.regex_validation import (
    MAX_LOREBOOK_REGEX_LENGTH,
    validate_lorebook_regex_pattern,
)


LorebookTriggerType = Literal["keyword", "regex", "always"]
class LorebookEntryCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=128)
    content: str = Field(min_length=1, max_length=20000)
    trigger_type: LorebookTriggerType = "keyword"
    keys: list[str] = Field(default_factory=list, max_length=50)
    regex_pattern: str | None = Field(default=None, max_length=MAX_LOREBOOK_REGEX_LENGTH)
    priority: int = Field(default=50, ge=0, le=100)
    token_budget: int = Field(default=200, ge=1, le=2000)
    enabled: StrictBool = True

    @field_validator("title", "content")
    @classmethod
    def normalize_required_text(cls, value: str) -> str:
        """裁剪 lorebook 必填文本，并拒绝空字符串。"""
        normalized = value.strip()
        if not normalized:
            raise ValueError("field cannot be empty")
        return normalized

    @field_validator("regex_pattern")
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        """裁剪 lorebook 可选文本，并把空字符串归一为 None。"""
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None

    @field_validator("keys")
    @classmethod
    def normalize_keys(cls, value: list[str]) -> list[str]:
        """裁剪、去重并校验 lorebook 关键词列表。"""
        normalized: list[str] = []
        seen: set[str] = set()
        for item in value:
            key = item.strip()
            if not key:
                continue
            if len(key) > 80:
                raise ValueError("lorebook keys cannot exceed 80 characters")
            lowered = key.lower()
            if lowered in seen:
                continue
            seen.add(lowered)
            normalized.append(key)
        return normalized

    @model_validator(mode="after")
    def validate_trigger_config(self) -> "LorebookEntryCreateRequest":
        """校验 lorebook 触发类型与关键词或正则配置匹配。"""
        if self.trigger_type == "keyword" and not self.keys:
            raise ValueError("keyword lorebook entries require at least one key")
        if self.trigger_type == "regex" and not self.regex_pattern:
            raise ValueError("regex lorebook entries require regex_pattern")
        if self.regex_pattern:
            validate_lorebook_regex_pattern(self.regex_pattern)
        return self


class LorebookEntryUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=128)
    content: str | None = Field(default=None, min_length=1, max_length=20000)
    trigger_type: LorebookTriggerType | None = None
    keys: list[str] | None = Field(default=None, max_length=50)
    regex_pattern: str | None = Field(default=None, max_length=MAX_LOREBOOK_REGEX_LENGTH)
    priority: int | None = Field(default=None, ge=0, le=100)
    token_budget: int | None = Field(default=None, ge=1, le=2000)
    enabled: StrictBool | None = None

    @field_validator("title", "content")
    @classmethod
    def normalize_optional_required_text(cls, value: str | None) -> str | None:
        """裁剪更新请求中的可选必填文本，并拒绝空字符串。"""
        if value is None:
            return None
        normalized = value.strip()
        if not normalized:
            raise ValueError("field cannot be empty")
        return normalized

    @field_validator("regex_pattern")
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        """裁剪更新请求中的可选文本，并在非空时复用统一安全正则校验。"""
        if value is None:
            return None
        normalized = value.strip()
        if not normalized:
            return None
        return validate_lorebook_regex_pattern(normalized)

    @field_validator("keys")
    @classmethod
    def normalize_keys(cls, value: list[str] | None) -> list[str] | None:
        """裁剪并去重更新请求中的 lorebook 关键词列表。"""
        if value is None:
            return None
        return LorebookEntryCreateRequest.normalize_keys(value)


class LorebookEntryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    character_id: int
    title: str
    content: str
    trigger_type: str
    keys: list[str]
    regex_pattern: str | None = None
    priority: int
    token_budget: int
    enabled: bool
    created_at: datetime
    updated_at: datetime


class LorebookEntryDeleteResponse(BaseModel):
    result: str
    entry_id: int


class LorebookPreviewRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)

    @field_validator("text")
    @classmethod
    def normalize_text(cls, value: str) -> str:
        """裁剪 lorebook 预览文本，并拒绝空字符串。"""
        normalized = value.strip()
        if not normalized:
            raise ValueError("text cannot be empty")
        return normalized


class LorebookPreviewEntryResponse(BaseModel):
    entry_id: int
    title: str
    content_preview: str
    trigger_type: str
    matched_keys: list[str]
    priority: int
    token_budget: int


class LorebookPreviewResponse(BaseModel):
    text: str
    matched_entries: list[LorebookPreviewEntryResponse]
