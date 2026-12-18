from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal

from app.core.config import settings


LlmSlotKey = Literal["text_primary", "vision_observation"]
LlmProviderPreset = Literal["deepseek", "openai_compat", "dashscope", "custom"]
LlmVerificationStatus = Literal["unverified", "verified", "failed"]
UsageCredentialSource = Literal["platform", "byok"]
UsagePurpose = Literal[
    "character_runtime",
    "screen_proactive_runtime",
    "memory_extraction",
    "history_conversation_summary",
]

VALID_SLOTS: Final[tuple[LlmSlotKey, ...]] = ("text_primary", "vision_observation")
VALID_PRESETS: Final[frozenset[str]] = frozenset(
    {"deepseek", "openai_compat", "dashscope", "custom"}
)
VALID_PURPOSES: Final[tuple[UsagePurpose, ...]] = (
    "character_runtime",
    "screen_proactive_runtime",
    "memory_extraction",
    "history_conversation_summary",
)
SCREEN_PROACTIVE_PURPOSE: Final[str] = "screen_proactive_runtime"


@dataclass(frozen=True, slots=True)
class SlotPlatformDefault:
    slot: LlmSlotKey
    provider_preset: LlmProviderPreset
    base_url: str
    model: str
    available: bool


def slot_for_purpose(purpose: str) -> LlmSlotKey:
    if purpose == SCREEN_PROACTIVE_PURPOSE:
        return "vision_observation"
    return "text_primary"


def get_slot_platform_default(slot: LlmSlotKey) -> SlotPlatformDefault:
    if slot == "vision_observation":
        return SlotPlatformDefault(
            slot="vision_observation",
            provider_preset="dashscope",
            base_url=settings.QWEN_VL_BASE_URL,
            model=settings.QWEN_VL_MODEL,
            available=bool(settings.QWEN_VL_API_KEY.strip()),
        )
    return SlotPlatformDefault(
        slot="text_primary",
        provider_preset="deepseek",
        base_url=settings.DEEPSEEK_BASE_URL,
        model=settings.DEEPSEEK_CHAT_MODEL,
        available=bool(settings.DEEPSEEK_API_KEY.strip()),
    )


def any_platform_default_available() -> bool:
    return bool(settings.DEEPSEEK_API_KEY.strip() or settings.QWEN_VL_API_KEY.strip())
