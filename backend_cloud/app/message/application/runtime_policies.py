"""Pure adapters from persisted character settings to Message runtime policies."""

from __future__ import annotations

from app.character_config.public import validate_reply_strategy_for_runtime
from app.contracts.message import ChunkTimingConfig


def resolve_merge_window_seconds(reply_strategy: object | None) -> int:
    """Resolve the validated Redis message merge-window duration."""
    return validate_reply_strategy_for_runtime(reply_strategy).merge.window_seconds


def resolve_chunk_timing(reply_strategy: object | None) -> ChunkTimingConfig:
    """Resolve the validated delivery cadence as a Message-owned contract."""
    chunk_timing = validate_reply_strategy_for_runtime(reply_strategy).chunk_timing
    return ChunkTimingConfig(
        seconds_per_char=chunk_timing.seconds_per_char,
        min_delay_seconds=chunk_timing.min_delay_seconds,
        max_delay_seconds=chunk_timing.max_delay_seconds,
    )


__all__ = ["resolve_chunk_timing", "resolve_merge_window_seconds"]
