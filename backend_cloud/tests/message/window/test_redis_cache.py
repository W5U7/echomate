from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.core.errors import ValidationError
from app.contracts.message import InboundUserMessageCommand
from app.message.window.redis_cache import RedisMessageWindowCache


def make_command(
    text: str,
    *,
    user_id: int = 1,
    character_id: int = 10,
    conversation_id: int = 100,
    user_message_id: int | None = None,
    trace_id: str | None = None,
) -> InboundUserMessageCommand:
    return InboundUserMessageCommand(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        user_message_id=user_message_id,
        raw_text=text,
        normalized_text=text.strip(),
        request_id=uuid4().hex,
        trace_id=trace_id,
        received_at=datetime.now(timezone.utc),
    )


@pytest.mark.asyncio
async def test_enqueue_counts_messages_and_merges_due_batch(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    first = await redis_window_cache.enqueue(make_command("你好"), window_seconds=0)
    second = await redis_window_cache.enqueue(make_command("你在吗"), window_seconds=0)

    batches = await redis_window_cache.pop_due_batches()

    assert first.queued_count == 1
    assert second.queued_count == 2
    assert len(batches) == 1
    assert batches[0].conversation_id == 100
    assert batches[0].merged_text == "你好\n你在吗"
    assert [item.normalized_text for item in batches[0].messages] == ["你好", "你在吗"]
    assert len(batches[0].request_ids) == 2


@pytest.mark.asyncio
async def test_pop_due_batches_returns_empty_before_deadline(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    await redis_window_cache.enqueue(make_command("你好"), window_seconds=30)

    batches = await redis_window_cache.pop_due_batches()

    assert batches == []


@pytest.mark.asyncio
async def test_later_enqueue_refreshes_window_deadline(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    await redis_window_cache.enqueue(make_command("第一条"), window_seconds=0)
    enqueue_result = await redis_window_cache.enqueue(make_command("第二条"), window_seconds=30)

    batches = await redis_window_cache.pop_due_batches()

    assert enqueue_result.queued_count == 2
    assert batches == []


@pytest.mark.asyncio
async def test_pop_due_batches_claims_batch_once(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    await redis_window_cache.enqueue(make_command("你好"), window_seconds=0)

    first = await redis_window_cache.pop_due_batches()
    second = await redis_window_cache.pop_due_batches()

    assert len(first) == 1
    assert second == []


@pytest.mark.asyncio
async def test_requeue_batch_makes_batch_available_again(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    await redis_window_cache.enqueue(make_command("你好"), window_seconds=0)
    original_batch = (await redis_window_cache.pop_due_batches())[0]
    original_batch.retry_count = 1

    await redis_window_cache.requeue_batch(original_batch, window_seconds=0)
    batches = await redis_window_cache.pop_due_batches()

    assert len(batches) == 1
    assert batches[0].conversation_id == original_batch.conversation_id
    assert batches[0].request_ids == original_batch.request_ids
    assert batches[0].merged_text == "你好"
    assert batches[0].retry_count == 1


@pytest.mark.asyncio
async def test_requeue_batch_preserves_messages_enqueued_after_claim(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    original_command = make_command("处理失败的旧消息", trace_id="trace-old")
    await redis_window_cache.enqueue(original_command, window_seconds=0)
    original_batch = (await redis_window_cache.pop_due_batches())[0]
    original_batch.retry_count = 1

    newer_command = make_command("领取后到达的新消息", trace_id="trace-new")
    await redis_window_cache.enqueue(newer_command, window_seconds=30)
    await redis_window_cache.requeue_batch(original_batch, window_seconds=0)

    batches = await redis_window_cache.pop_due_batches()

    assert len(batches) == 1
    assert batches[0].request_ids == [original_command.request_id, newer_command.request_id]
    assert batches[0].merged_text == "处理失败的旧消息\n领取后到达的新消息"
    assert batches[0].retry_count == 1
    assert batches[0].trace_id == "trace-new"


@pytest.mark.asyncio
async def test_pop_due_batches_respects_limit(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    await redis_window_cache.enqueue(make_command("一", conversation_id=101), window_seconds=0)
    await redis_window_cache.enqueue(make_command("二", conversation_id=102), window_seconds=0)

    first = await redis_window_cache.pop_due_batches(limit=1)
    second = await redis_window_cache.pop_due_batches(limit=20)

    assert len(first) == 1
    assert len(second) == 1
    assert {first[0].conversation_id, second[0].conversation_id} == {101, 102}


@pytest.mark.asyncio
async def test_concurrent_pop_claims_due_batch_once(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    await redis_window_cache.enqueue(make_command("你好"), window_seconds=0)
    another_cache = RedisMessageWindowCache()
    another_cache._prefix = redis_window_cache._prefix
    another_cache._ttl_seconds = redis_window_cache._ttl_seconds

    try:
        result_a, result_b = await asyncio.gather(
            redis_window_cache.pop_due_batches(),
            another_cache.pop_due_batches(),
        )
    finally:
        await another_cache.shutdown()

    claimed_batches = result_a + result_b
    assert len(claimed_batches) == 1
    assert claimed_batches[0].merged_text == "你好"


@pytest.mark.asyncio
async def test_enqueue_between_claim_snapshot_and_commit_prevents_stale_delete(
    redis_window_cache: RedisMessageWindowCache,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    first_command = make_command("快照中的消息")
    await redis_window_cache.enqueue(first_command, window_seconds=0)
    snapshot_ready = asyncio.Event()
    allow_commit = asyncio.Event()
    original_commit = redis_window_cache._commit_claim

    async def delayed_commit(
        *,
        conversation_id: int,
        version: int,
        expected_count: int,
        now_score: float,
    ) -> bool:
        snapshot_ready.set()
        await allow_commit.wait()
        return await original_commit(
            conversation_id=conversation_id,
            version=version,
            expected_count=expected_count,
            now_score=now_score,
        )

    monkeypatch.setattr(redis_window_cache, "_commit_claim", delayed_commit)
    claim_task = asyncio.create_task(redis_window_cache.pop_due_batches())
    await asyncio.wait_for(snapshot_ready.wait(), timeout=1)

    second_command = make_command("快照后到达的消息")
    await redis_window_cache.enqueue(second_command, window_seconds=30)
    allow_commit.set()
    batches = await asyncio.wait_for(claim_task, timeout=1)

    assert batches == []
    raw_commands = await redis_window_cache._redis.lrange(
        redis_window_cache._window_key(first_command.conversation_id or 100),
        0,
        -1,
    )
    assert len(raw_commands) == 2
    assert await redis_window_cache.pop_due_batches() == []


@pytest.mark.asyncio
async def test_invalid_window_command_is_not_deleted_when_claim_fails(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    conversation_id = 100
    window_key = redis_window_cache._window_key(conversation_id)
    meta_key = redis_window_cache._meta_key(conversation_id)
    due_key = redis_window_cache._due_key()
    now = datetime.now(timezone.utc)

    await redis_window_cache._redis.rpush(window_key, "{invalid-json")
    await redis_window_cache._redis.hset(
        meta_key,
        mapping={
            "user_id": "1",
            "character_id": "10",
            "conversation_id": str(conversation_id),
            "first_message_at": now.isoformat(),
            "last_message_at": now.isoformat(),
            "deadline_at": now.isoformat(),
            "trace_id": "trace-invalid-window",
            "retry_count": "0",
        },
    )
    await redis_window_cache._redis.zadd(due_key, {str(conversation_id): now.timestamp()})

    with pytest.raises(ValidationError, match="command JSON is invalid"):
        await redis_window_cache.pop_due_batches()

    assert await redis_window_cache._redis.lrange(window_key, 0, -1) == ["{invalid-json"]
    assert await redis_window_cache._redis.hget(meta_key, "retry_count") == "0"
    assert await redis_window_cache._redis.zscore(due_key, str(conversation_id)) is not None


@pytest.mark.asyncio
async def test_invalid_due_conversation_id_is_not_silently_removed(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    due_key = redis_window_cache._due_key()
    now = datetime.now(timezone.utc)

    await redis_window_cache._redis.zadd(due_key, {"invalid-conversation-id": now.timestamp()})

    with pytest.raises(ValidationError, match="conversation_id is invalid"):
        await redis_window_cache.pop_due_batches()

    assert await redis_window_cache._redis.zscore(due_key, "invalid-conversation-id") is not None


@pytest.mark.asyncio
async def test_enqueue_caps_sliding_deadline_at_max_wait_seconds(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    from dataclasses import replace
    from datetime import timedelta

    redis_window_cache._max_wait_seconds = 15
    first_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    first_cmd = replace(make_command("第一条"), received_at=first_at)
    await redis_window_cache.enqueue(first_cmd, window_seconds=10)

    second_cmd = make_command("第二条")
    await redis_window_cache.enqueue(second_cmd, window_seconds=10)

    metadata = await redis_window_cache._redis.hgetall(redis_window_cache._meta_key(100))
    due_score = await redis_window_cache._redis.zscore(redis_window_cache._due_key(), "100")
    assert due_score is not None
    expected_cap = (first_at + timedelta(seconds=15)).timestamp()
    assert abs(due_score - expected_cap) < 0.001
    assert abs(datetime.fromisoformat(metadata["deadline_at"]).timestamp() - due_score) < 0.001


@pytest.mark.asyncio
async def test_enqueue_flushes_immediately_when_max_batch_messages_reached(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    redis_window_cache._max_batch_messages = 3
    await redis_window_cache.enqueue(make_command("一"), window_seconds=30)
    await redis_window_cache.enqueue(make_command("二"), window_seconds=30)
    assert await redis_window_cache.pop_due_batches() == []

    await redis_window_cache.enqueue(make_command("三"), window_seconds=30)
    batches = await redis_window_cache.pop_due_batches()

    assert len(batches) == 1
    assert batches[0].merged_text == "一\n二\n三"


@pytest.mark.asyncio
async def test_pop_due_batches_quarantines_poison_pill_without_blocking_healthy_batches(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    due_key = redis_window_cache._due_key()
    now = datetime.now(timezone.utc)
    poison_cid = 100
    await redis_window_cache._redis.rpush(redis_window_cache._window_key(poison_cid), "{broken")
    await redis_window_cache._redis.set(redis_window_cache._cap_key(poison_cid), str(now.timestamp()))
    await redis_window_cache._redis.hset(
        redis_window_cache._meta_key(poison_cid),
        mapping={
            "user_id": "1",
            "character_id": "10",
            "conversation_id": str(poison_cid),
            "first_message_at": now.isoformat(),
            "last_message_at": now.isoformat(),
            "deadline_at": now.isoformat(),
            "trace_id": "trace-poison",
            "retry_count": "0",
        },
    )
    await redis_window_cache._redis.zadd(due_key, {str(poison_cid): now.timestamp() - 5})
    await redis_window_cache.enqueue(make_command("健康消息", conversation_id=200), window_seconds=0)

    batches = await redis_window_cache.pop_due_batches(quarantine_invalid=True)

    assert len(batches) == 1
    assert batches[0].conversation_id == 200
    assert await redis_window_cache._redis.zscore(due_key, str(poison_cid)) is None
    assert await redis_window_cache._redis.get(redis_window_cache._cap_key(poison_cid)) is None
    quarantine_items = await redis_window_cache._redis.lrange(
        f"{redis_window_cache._prefix}:quarantine:{poison_cid}", 0, -1
    )
    assert len(quarantine_items) == 1
    assert "{broken" in quarantine_items[0]


@pytest.mark.asyncio
async def test_enqueue_preserves_existing_retry_count_and_clear_window_drops_pending(
    redis_window_cache: RedisMessageWindowCache,
) -> None:
    await redis_window_cache.enqueue(make_command("旧消息"), window_seconds=0)
    batch = (await redis_window_cache.pop_due_batches())[0]
    batch.retry_count = 2
    await redis_window_cache.requeue_batch(batch, window_seconds=10)

    await redis_window_cache.enqueue(make_command("补充消息"), window_seconds=0)
    batches = await redis_window_cache.pop_due_batches()
    assert len(batches) == 1
    assert batches[0].retry_count == 2

    await redis_window_cache.enqueue(make_command("清空前残留"), window_seconds=0)
    await redis_window_cache.clear_conversation_window(100)
    assert await redis_window_cache.pop_due_batches() == []
