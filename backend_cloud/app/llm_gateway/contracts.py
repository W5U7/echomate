from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal, Protocol

from pydantic import BaseModel


type JSONValue = (
    str
    | int
    | float
    | bool
    | None
    | list["JSONValue"]
    | dict[str, "JSONValue"]
)
type LLMRole = Literal["system", "user", "assistant"]
type LLMOutputMode = Literal["text", "json_object"]
type LLMImageDetail = Literal["low", "high"]
type LLMThinkingMode = Literal["enabled", "disabled"]


@dataclass(frozen=True, slots=True)
class LLMTextPart:
    text: str

    def __post_init__(self) -> None:
        if not isinstance(self.text, str) or not self.text.strip():
            raise ValueError("LLM text part must not be empty")


@dataclass(frozen=True, slots=True)
class LLMImagePart:
    url: str
    detail: LLMImageDetail = "low"

    def __post_init__(self) -> None:
        if not isinstance(self.url, str) or not self.url.strip():
            raise ValueError("LLM image part url must not be empty")
        if self.detail not in {"low", "high"}:
            raise ValueError(f"unsupported LLM image detail: {self.detail}")


type LLMContentPart = LLMTextPart | LLMImagePart
type LLMMessageContent = str | tuple[LLMContentPart, ...]


@dataclass(frozen=True, slots=True)
class LLMMessage:
    role: LLMRole
    content: LLMMessageContent

    def __post_init__(self) -> None:
        if self.role not in {"system", "user", "assistant"}:
            raise ValueError(f"unsupported LLM message role: {self.role}")
        if isinstance(self.content, str):
            if not self.content.strip():
                raise ValueError("LLM message content must not be empty")
            return
        if isinstance(self.content, tuple):
            if not self.content:
                raise ValueError("LLM message content parts must not be empty")
            if not all(isinstance(part, (LLMTextPart, LLMImagePart)) for part in self.content):
                raise ValueError("LLM message content parts must be LLMTextPart or LLMImagePart")
            return
        raise ValueError("LLM message content must be a string or tuple of content parts")


@dataclass(frozen=True, slots=True)
class LLMCallContext:
    purpose: str
    user_id: int | None = None
    trace_id: str | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.purpose, str) or not self.purpose.strip():
            raise ValueError("LLM call purpose must not be empty")


@dataclass(frozen=True, slots=True)
class LLMOptions:
    temperature: float | None = None
    max_output_tokens: int | None = None

    def __post_init__(self) -> None:
        if self.max_output_tokens is not None and self.max_output_tokens <= 0:
            raise ValueError("max_output_tokens must be positive")


@dataclass(frozen=True, slots=True)
class LLMPurposePolicy:
    model: str
    timeout_seconds: float
    max_retries: int
    default_max_output_tokens: int | None = None
    structured_repair_retries: int = 0
    thinking_mode: LLMThinkingMode | None = None

    def __post_init__(self) -> None:
        if not self.model.strip():
            raise ValueError("LLM policy model must not be empty")
        if self.timeout_seconds <= 0:
            raise ValueError("LLM policy timeout_seconds must be positive")
        if not 0 <= self.max_retries <= 3:
            raise ValueError("LLM policy max_retries must be between 0 and 3")
        if self.default_max_output_tokens is not None and self.default_max_output_tokens <= 0:
            raise ValueError("LLM policy default_max_output_tokens must be positive")
        if not 0 <= self.structured_repair_retries <= 2:
            raise ValueError("LLM policy structured_repair_retries must be between 0 and 2")
        if self.thinking_mode not in {None, "enabled", "disabled"}:
            raise ValueError("LLM policy thinking_mode must be 'enabled', 'disabled', or None")


@dataclass(frozen=True, slots=True)
class LLMProviderRequest:
    messages: tuple[LLMMessage, ...]
    model: str
    output_mode: LLMOutputMode
    temperature: float | None = None
    max_output_tokens: int | None = None
    thinking_mode: LLMThinkingMode | None = None


@dataclass(frozen=True, slots=True)
class LLMUsage:
    input_tokens: int | None = None
    output_tokens: int | None = None
    total_tokens: int | None = None
    reasoning_tokens: int | None = None
    prompt_cache_hit_tokens: int | None = None
    prompt_cache_miss_tokens: int | None = None

    def to_metadata(self) -> dict[str, int]:
        return {
            key: value
            for key, value in (
                ("input_tokens", self.input_tokens),
                ("output_tokens", self.output_tokens),
                ("total_tokens", self.total_tokens),
                ("reasoning_tokens", self.reasoning_tokens),
                ("prompt_cache_hit_tokens", self.prompt_cache_hit_tokens),
                ("prompt_cache_miss_tokens", self.prompt_cache_miss_tokens),
            )
            if value is not None
        }


@dataclass(frozen=True, slots=True)
class LLMResponse:
    content: str
    reasoning_content: str | None = None
    model: str | None = None
    response_id: str | None = None
    finish_reason: str | None = None
    usage: LLMUsage | None = None
    metadata: dict[str, JSONValue] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class StructuredLLMResponse[T: BaseModel]:
    parsed: T
    raw_content: str
    reasoning_content: str | None = None
    model: str | None = None
    response_id: str | None = None
    finish_reason: str | None = None
    usage: LLMUsage | None = None
    metadata: dict[str, JSONValue] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class LLMUserRouteOverride:
    slot: str
    provider_preset: str
    base_url: str
    model: str
    api_key: str
    compat_send_thinking: bool = True
    compat_json_object: bool = True


@dataclass(frozen=True, slots=True)
class LLMUserRouteDecision:
    slot: str
    fallback_to_platform_enabled: bool = True
    platform_default_available: bool = True
    platform_quota_exceeded: bool = False
    platform_quota_used: int = 0
    platform_quota_limit: int | None = None
    override: LLMUserRouteOverride | None = None


class LLMUserRouteHooks(Protocol):
    async def resolve_route(
        self,
        *,
        user_id: int,
        purpose: str,
    ) -> LLMUserRouteDecision: ...

    async def validate_override_url(self, base_url: str) -> str: ...

    async def record_usage(
        self,
        *,
        user_id: int,
        purpose: str,
        credential_source: Literal["platform", "byok"],
        provider_name: str,
        model: str,
        usage: LLMUsage | None,
        trace_id: str | None = None,
        latency_ms: int | None = None,
    ) -> None: ...

    async def record_slot_error(
        self,
        *,
        user_id: int,
        slot: str,
        error: Exception,
        secret: str,
    ) -> None: ...


class LLMProvider(Protocol):
    async def complete(self, request: LLMProviderRequest) -> LLMResponse: ...


class LLMClient(Protocol):
    async def complete(
        self,
        messages: Sequence[LLMMessage],
        *,
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> LLMResponse: ...

    async def complete_structured[T: BaseModel](
        self,
        messages: Sequence[LLMMessage],
        *,
        schema: type[T],
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> StructuredLLMResponse[T]: ...


__all__ = [
    "JSONValue",
    "LLMCallContext",
    "LLMClient",
    "LLMContentPart",
    "LLMImageDetail",
    "LLMImagePart",
    "LLMMessage",
    "LLMMessageContent",
    "LLMOptions",
    "LLMOutputMode",
    "LLMProvider",
    "LLMProviderRequest",
    "LLMPurposePolicy",
    "LLMResponse",
    "LLMRole",
    "LLMTextPart",
    "LLMThinkingMode",
    "LLMUsage",
    "LLMUserRouteDecision",
    "LLMUserRouteHooks",
    "LLMUserRouteOverride",
    "StructuredLLMResponse",
]
