from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable


def build_memory_capture_key(
    *,
    memory_kind: str,
    user_id: int,
    character_id: int,
    conversation_id: int | None = None,
    memory_type: str | None = None,
    content: str,
    source_message_ids: Iterable[int] | None = None,
) -> str:
    if character_id is None:
        raise ValueError("character_id is required for memory capture keys")

    payload = {
        "character_id": character_id,
        "content": _normalize_text(content),
        "conversation_id": conversation_id,
        "kind": memory_kind,
        "memory_type": memory_type,
        "source_message_ids": sorted({int(item) for item in source_message_ids or []}),
        "user_id": int(user_id),
    }
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    return f"{memory_kind}:{digest}"


def _normalize_text(value: str) -> str:
    return " ".join(value.strip().split())
