from __future__ import annotations

import math
from collections.abc import Sequence

from app.llm_gateway.contracts import LLMMessage


def estimate_text_tokens(text: str | None) -> int:
    """Cheap deterministic token estimate for budgeting and reports."""
    if not text or not text.strip():
        return 0

    tokens = 0
    latin_run = 0
    for char in text.strip():
        if char.isspace():
            if latin_run:
                tokens += math.ceil(latin_run / 4)
                latin_run = 0
            continue
        if _is_cjk(char):
            if latin_run:
                tokens += math.ceil(latin_run / 4)
                latin_run = 0
            tokens += 1
        else:
            latin_run += 1

    if latin_run:
        tokens += math.ceil(latin_run / 4)
    return tokens


def estimate_message_tokens(messages: Sequence[LLMMessage]) -> int:
    total = 0
    for message in messages:
        total += estimate_text_tokens(message.content)
    return total


def trim_text_to_estimated_tokens(text: str, max_tokens: int) -> str:
    if max_tokens <= 0 or estimate_text_tokens(text) <= max_tokens:
        return text.strip()

    low = 0
    high = len(text)
    best = ""
    while low <= high:
        mid = (low + high) // 2
        candidate = text[:mid].rstrip()
        if estimate_text_tokens(candidate) <= max_tokens:
            best = candidate
            low = mid + 1
        else:
            high = mid - 1
    return best.rstrip()


def _is_cjk(char: str) -> bool:
    code = ord(char)
    return (
        0x3400 <= code <= 0x4DBF
        or 0x4E00 <= code <= 0x9FFF
        or 0xF900 <= code <= 0xFAFF
        or 0x3040 <= code <= 0x30FF
        or 0xAC00 <= code <= 0xD7AF
    )
