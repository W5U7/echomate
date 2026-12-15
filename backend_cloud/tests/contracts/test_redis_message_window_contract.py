from __future__ import annotations

import json
from dataclasses import replace
from datetime import datetime, timezone

import pytest

from app.contracts.message import InboundUserMessageCommand
from app.message.window import redis_cache as redis_cache_module
from app.message.window.redis_cache import RedisMessageWindowCache


FIXED_RECEIVED_AT = datetime(2026, 7, 11, 9, 30, 15, tzinfo=timezone.utc)
EXPECTED_COMMAND_PAYLOAD = {
    "user_id": 7,
    "character_id": 11,
    "conversation_id": 42,
    "user_message_id": 101,
    "raw_text": " 你好，EchoMate ",
    "normalized_text": "你好，EchoMate",
    "request_id": "request-contract",
    "trace_id": "trace-contract",
    "received_at": FIXED_RECEIVED_AT.isoformat(),
}
EXPECTED_META_FIELDS = {
    "user_id",
    "character_id",
    "conversation_id",
    "first_message_at",
    "last_message_at",
    "deadline_at",
    "trace_id",
    "retry_count",
    "version",
}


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


def test_production_message_window_key_contract(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    redis_sentinel = object()
    monkeypatch.setattr(
        redis_cache_module,
        "redis_from_url",
        lambda *_args, **_kwargs: redis_sentinel,
    )

    cache = RedisMessageWindowCache()

    assert cache._redis is redis_sentinel
    assert cache._prefix == "mw"
    assert cache._window_key(42) == "mw:window:42"
    assert cache._meta_key(42) == "mw:meta:42"
    assert cache._due_key() == "mw:due"


def test_inbound_command_redis_payload_contract() -> None:
    command = _make_command()

    raw_payload = RedisMessageWindowCache._serialize_command(command)
    restored = RedisMessageWindowCache._deserialize_command(raw_payload)
    nullable_command = replace(command, user_message_id=None, trace_id=None)
    nullable_payload = RedisMessageWindowCache._serialize_command(nullable_command)

    assert json.loads(raw_payload) == EXPECTED_COMMAND_PAYLOAD
    assert restored == command
    assert json.loads(nullable_payload)["user_message_id"] is None
    assert json.loads(nullable_payload)["trace_id"] is None
    assert RedisMessageWindowCache._deserialize_command(nullable_payload) == nullable_command


@pytest.mark.asyncio
async def test_enqueue_persists_stable_redis_layout(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    command = _make_command()

    await redis_window_cache.enqueue(command, window_seconds=30)

    window_key = redis_window_cache._window_key(42)
    meta_key = redis_window_cache._meta_key(42)
    due_key = redis_window_cache._due_key()
    redis = redis_window_cache._redis

    assert await redis.type(window_key) == "list"
    assert await redis.type(meta_key) == "hash"
    assert await redis.type(due_key) == "zset"

    raw_payloads = await redis.lrange(window_key, 0, -1)
    metadata = await redis.hgetall(meta_key)
    due_score = await redis.zscore(due_key, "42")

    assert len(raw_payloads) == 1
    assert json.loads(raw_payloads[0]) == EXPECTED_COMMAND_PAYLOAD
    assert set(metadata) == EXPECTED_META_FIELDS
    assert metadata["user_id"] == "7"
    assert metadata["character_id"] == "11"
    assert metadata["conversation_id"] == "42"
    assert metadata["first_message_at"] == FIXED_RECEIVED_AT.isoformat()
    assert metadata["last_message_at"] == FIXED_RECEIVED_AT.isoformat()
    assert metadata["trace_id"] == "trace-contract"
    assert metadata["retry_count"] == "0"
    assert metadata["version"] == "1"
    assert due_score == datetime.fromisoformat(metadata["deadline_at"]).timestamp()

    window_ttl = await redis.ttl(window_key)
    meta_ttl = await redis.ttl(meta_key)
    assert 0 < window_ttl <= redis_window_cache._ttl_seconds
    assert 0 < meta_ttl <= redis_window_cache._ttl_seconds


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
    assert await redis_window_cache._redis.exists(
        redis_window_cache._window_key(42),
        redis_window_cache._meta_key(42),
    ) == 0
    assert await redis_window_cache._redis.zscore(
        redis_window_cache._due_key(),
        "42",
    ) is None


@pytest.mark.asyncio
async def test_requeue_persists_stable_redis_layout(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    command = _make_command()
    await redis_window_cache.enqueue(command, window_seconds=0)
    batch = (await redis_window_cache.pop_due_batches())[0]
    batch.retry_count = 2

    await redis_window_cache.requeue_batch(batch, window_seconds=30)

    window_key = redis_window_cache._window_key(42)
    meta_key = redis_window_cache._meta_key(42)
    due_key = redis_window_cache._due_key()
    redis = redis_window_cache._redis
    raw_payloads = await redis.lrange(window_key, 0, -1)
    metadata = await redis.hgetall(meta_key)
    due_score = await redis.zscore(due_key, "42")

    assert [json.loads(item) for item in raw_payloads] == [EXPECTED_COMMAND_PAYLOAD]
    assert set(metadata) == EXPECTED_META_FIELDS
    assert metadata["first_message_at"] == FIXED_RECEIVED_AT.isoformat()
    assert metadata["last_message_at"] == FIXED_RECEIVED_AT.isoformat()
    assert metadata["trace_id"] == "trace-contract"
    assert metadata["retry_count"] == "2"
    assert metadata["version"] == "1"
    assert due_score == datetime.fromisoformat(metadata["deadline_at"]).timestamp()
    assert 0 < await redis.ttl(window_key) <= redis_window_cache._ttl_seconds
    assert 0 < await redis.ttl(meta_key) <= redis_window_cache._ttl_seconds
