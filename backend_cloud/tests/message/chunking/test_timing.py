from __future__ import annotations

from app.contracts.message import ChunkTimingConfig
from app.message.public import resolve_chunk_timing
from app.character_config.public import default_reply_strategy_for_persist


def test_resolve_chunk_timing_maps_validated_strategy_to_shared_contract() -> None:
    reply_strategy = default_reply_strategy_for_persist()
    reply_strategy["chunk_timing"] = {
        "seconds_per_char": 0.17,
        "min_delay_seconds": 0.25,
        "max_delay_seconds": 2.75,
    }

    timing = resolve_chunk_timing(reply_strategy)

    assert type(timing) is ChunkTimingConfig
    assert timing == ChunkTimingConfig(
        seconds_per_char=0.17,
        min_delay_seconds=0.25,
        max_delay_seconds=2.75,
    )
