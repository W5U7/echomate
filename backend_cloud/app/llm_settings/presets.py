from __future__ import annotations

from typing import Final, Literal


LlmSlotKey = Literal["text_primary", "vision_observation"]
LlmProviderPreset = Literal["deepseek", "openai_compat", "dashscope", "custom"]
LlmVerificationStatus = Literal["unverified", "verified", "failed"]

VALID_SLOTS: Final[tuple[LlmSlotKey, ...]] = ("text_primary", "vision_observation")
VALID_PRESETS: Final[frozenset[str]] = frozenset(
    {"deepseek", "openai_compat", "dashscope", "custom"}
)
SCREEN_PROACTIVE_PURPOSE: Final[str] = "screen_proactive_runtime"


def slot_for_purpose(purpose: str) -> LlmSlotKey:
    if purpose == SCREEN_PROACTIVE_PURPOSE:
        return "vision_observation"
    return "text_primary"
