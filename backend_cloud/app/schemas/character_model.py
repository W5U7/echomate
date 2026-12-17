from __future__ import annotations

from datetime import datetime
from typing import Literal, TypeAlias

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from app.contracts.live2d import (
    DEFAULT_QUIET_HOURS_ENABLED,
    DEFAULT_QUIET_HOURS_END_HOUR,
    DEFAULT_QUIET_HOURS_START_HOUR,
    DEFAULT_QUIET_HOURS_TIMEZONE_OFFSET_MINUTES,
    Live2DModelId,
    Live2DProactiveFrequencyMode,
    PRESET_LIVE2D_PROACTIVE_FREQUENCY,
)


JSONValue: TypeAlias = str | int | float | bool | None | list["JSONValue"] | dict[str, "JSONValue"]
JSONObject: TypeAlias = dict[str, JSONValue]


class StrictRequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


def _normalize_optional_text(value: str | None) -> str | None:
    """裁剪可选文本字段，并把空字符串归一为 None。"""
    if value is None:
        return None
    normalized = value.strip()
    return normalized or None


class ReplyMergeConfig(StrictRequestModel):
    window_seconds: int = Field(ge=0, le=60)


class ReplyChunkTimingConfig(StrictRequestModel):
    seconds_per_char: float = Field(ge=0)
    min_delay_seconds: float = Field(ge=0)
    max_delay_seconds: float = Field(ge=0)

    @model_validator(mode="after")
    def validate_delay_order(self) -> "ReplyChunkTimingConfig":
        """校验分片回复最大延迟不能小于最小延迟。"""
        if self.max_delay_seconds < self.min_delay_seconds:
            raise ValueError("max_delay_seconds cannot be less than min_delay_seconds")
        return self


class Live2DProactiveFrequencyConfig(StrictRequestModel):
    mode: Live2DProactiveFrequencyMode
    interval_minutes: int = Field(ge=1)
    probability: int = Field(ge=0, le=100)

    @model_validator(mode="after")
    def validate_preset_values(self) -> "Live2DProactiveFrequencyConfig":
        """校验非自定义主动频率必须使用预设值。"""
        if self.mode == "custom":
            return self
        expected_interval, expected_probability = PRESET_LIVE2D_PROACTIVE_FREQUENCY[self.mode]
        if self.interval_minutes != expected_interval or self.probability != expected_probability:
            raise ValueError("preset proactive frequency must use its canonical interval and probability")
        return self


class Live2DProactiveScreenObservationConfig(StrictRequestModel):
    enabled: StrictBool


class Live2DProactiveQuietHoursConfig(StrictRequestModel):
    enabled: StrictBool = DEFAULT_QUIET_HOURS_ENABLED
    start_hour: int = Field(default=DEFAULT_QUIET_HOURS_START_HOUR, ge=0, le=23)
    end_hour: int = Field(default=DEFAULT_QUIET_HOURS_END_HOUR, ge=0, le=23)
    timezone_offset_minutes: int = Field(
        default=DEFAULT_QUIET_HOURS_TIMEZONE_OFFSET_MINUTES,
        ge=-720,
        le=840,
    )

    @model_validator(mode="after")
    def validate_quiet_window(self) -> "Live2DProactiveQuietHoursConfig":
        """启用安静时段时，起始与结束小时不能相同。"""
        if self.enabled and self.start_hour == self.end_hour:
            raise ValueError("quiet_hours start_hour and end_hour must differ when enabled")
        return self


class ReplyLive2DConfig(StrictRequestModel):
    model_id: Live2DModelId
    proactive_frequency: Live2DProactiveFrequencyConfig
    proactive_screen_observation: Live2DProactiveScreenObservationConfig
    quiet_hours: Live2DProactiveQuietHoursConfig = Field(
        default_factory=Live2DProactiveQuietHoursConfig
    )


class ReplyStrategyConfig(StrictRequestModel):
    merge: ReplyMergeConfig
    chunk_timing: ReplyChunkTimingConfig
    live2d: ReplyLive2DConfig


class CharacterProfileUpsertRequest(StrictRequestModel):
    personality_traits: str | None = Field(default=None, max_length=10000)
    speaking_style: str | None = Field(default=None, max_length=10000)
    system_prompt: str | None = Field(default=None, max_length=20000)
    reply_strategy: ReplyStrategyConfig | None = None

    @field_validator(
        "personality_traits",
        "speaking_style",
        "system_prompt",
    )
    @classmethod
    def normalize_optional_text_fields(cls, value: str | None) -> str | None:
        """裁剪角色资料中的可选文本字段。"""
        return _normalize_optional_text(value)

    @model_validator(mode="after")
    def reject_null_configs(self) -> "CharacterProfileUpsertRequest":
        """拒绝显式传入 null 的资料配置对象。"""
        if "reply_strategy" in self.model_fields_set and self.reply_strategy is None:
            raise ValueError("reply_strategy cannot be null")
        return self


class CharacterCreateRequest(StrictRequestModel):
    name: str = Field(min_length=1, max_length=64)
    short_description: str | None = Field(default=None, max_length=255)
    profile: CharacterProfileUpsertRequest | None = None

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> object:
        """裁剪创建角色名称并拒绝空名称。"""
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if not normalized:
            raise ValueError("name cannot be empty")
        return normalized

    @field_validator("short_description")
    @classmethod
    def normalize_optional_fields(cls, value: str | None) -> str | None:
        """裁剪创建角色请求中的可选文本字段。"""
        return _normalize_optional_text(value)

    @model_validator(mode="after")
    def reject_null_profile(self) -> "CharacterCreateRequest":
        """拒绝创建角色时显式传入 null 的 profile。"""
        if "profile" in self.model_fields_set and self.profile is None:
            raise ValueError("profile cannot be null")
        return self


class CharacterUpdateRequest(StrictRequestModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    short_description: str | None = Field(default=None, max_length=255)
    profile: CharacterProfileUpsertRequest | None = None

    @field_validator("name", mode="before")
    @classmethod
    def normalize_optional_name(cls, value: object) -> object:
        """裁剪更新角色名称，并区分未传和显式空值。"""
        if value is None:
            return None
        if not isinstance(value, str):
            return value
        normalized = value.strip()
        if not normalized:
            raise ValueError("name cannot be empty")
        return normalized

    @field_validator("short_description")
    @classmethod
    def normalize_optional_fields(cls, value: str | None) -> str | None:
        """裁剪更新角色请求中的可选文本字段。"""
        return _normalize_optional_text(value)

    @model_validator(mode="after")
    def reject_ambiguous_nulls(self) -> "CharacterUpdateRequest":
        """拒绝更新角色时把不可置空字段显式传为 null。"""
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("name cannot be null")
        if "profile" in self.model_fields_set and self.profile is None:
            raise ValueError("profile cannot be null")
        return self


class CharacterProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    character_id: int
    personality_traits: str | None = None
    speaking_style: str | None = None
    system_prompt: str | None = None
    reply_strategy: ReplyStrategyConfig
    created_at: datetime
    updated_at: datetime


class CharacterResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    name: str
    avatar_url: str | None = None
    short_description: str | None = None
    created_at: datetime
    updated_at: datetime
    profile: CharacterProfileResponse | None = None


class CharacterDeleteResponse(BaseModel):
    result: Literal["deleted"]
    character_id: int


class CharacterChatListItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    name: str
    avatar_url: str | None = None
    short_description: str | None = None
    created_at: datetime
    updated_at: datetime
    conversation_id: int | None = None
    last_message_content: str | None = None
    last_message_at: datetime | None = None
    profile: CharacterProfileResponse | None = None
