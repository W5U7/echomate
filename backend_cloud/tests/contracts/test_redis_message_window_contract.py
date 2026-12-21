from __future__ import annotations

from datetime import datetime, timezone

import pytest

from app.contracts.message import InboundUserMessageCommand
from app.message.window.redis_cache import RedisMessageWindowCache


FIXED_RECEIVED_AT = datetime(2026, 7, 11, 9, 30, 15, tzinfo=timezone.utc)


def _make_command() -> InboundUserMessageCommand:
    return InboundUserMessageCommand(
        user_id=7,
        character_id=11,
        conversation_id=42,
        user_message_id=101,
        raw_text=" 你好，EchoMate ",
        normalized_text="你好，EchoMate",
        request_id="request-contract",
        trace_id="trace-contract",
        received_at=FIXED_RECEIVED_AT,
    )


@pytest.mark.asyncio
async def test_claim_projects_stable_pending_batch_contract(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    command = _make_command()
    await redis_window_cache.enqueue(command, window_seconds=0)

    batches = await redis_window_cache.pop_due_batches()

    assert len(batches) == 1
    batch = batches[0]
    assert batch.user_id == 7
    assert batch.character_id == 11
    assert batch.conversation_id == 42
    assert batch.request_ids == ["request-contract"]
    assert batch.messages == [command]
    assert batch.merged_text == "你好，EchoMate"
    assert batch.window_started_at == FIXED_RECEIVED_AT
    assert batch.window_closed_at == FIXED_RECEIVED_AT
    assert batch.trace_id == "trace-contract"
    assert batch.retry_count == 0
    assert batch.source == "user_message"
    assert batch.display_target == "chat"
    assert batch.trigger_type == "manual"
    assert batch.observation_id is None
    assert batch.companion_mode is False
    assert batch.proactive_context is None
    assert batch.turn_kind == "user"
    assert await redis_window_cache.pop_due_batches() == []
