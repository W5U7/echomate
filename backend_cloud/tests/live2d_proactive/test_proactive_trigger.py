"""Tests for the unified lightweight in-memory Live2DProactiveTriggerExecutor."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.character_config.public import default_reply_strategy_for_persist
from app.core.errors import ValidationError
from app.live2d_proactive.application import proactive_trigger as trigger_module
from app.live2d_proactive.application.proactive_trigger import Live2DProactiveTriggerExecutor
from app.live2d_proactive.domain.policies import Live2DProactiveDecider


class _FakeDb:
    async def commit(self) -> None:
        return None

    async def rollback(self) -> None:
        return None


class _FakeProcessor:
    def __init__(self, reply_text: str = "要不要稍微休息一下？", *, gate: asyncio.Event | None = None) -> None:
        self.reply_text = reply_text
        self.gate = gate
        self.calls: list[object] = []

    async def prepare_turn(self, batch: object, *, db: object) -> object:
        _ = db
        return {"batch": batch}

    async def generate_turn(self, batch: object, *, prompt_assembly: object) -> object:
        _ = prompt_assembly
        self.calls.append(batch)
        if self.gate is not None:
            await self.gate.wait()
        return SimpleNamespace(
            user_id=batch.user_id,  # type: ignore[attr-defined]
            character_id=batch.character_id,  # type: ignore[attr-defined]
            conversation_id=batch.conversation_id,  # type: ignore[attr-defined]
            merged_user_content=batch.merged_text,  # type: ignore[attr-defined]
            full_reply_text=self.reply_text,
            sanitized_reply_text=self.reply_text,
            emotion="happy",
            request_ids=batch.request_ids,  # type: ignore[attr-defined]
            trace_id=batch.trace_id,  # type: ignore[attr-defined]
            source=batch.source,  # type: ignore[attr-defined]
            display_target=batch.display_target,  # type: ignore[attr-defined]
            trigger_type=batch.trigger_type,  # type: ignore[attr-defined]
            observation_id=None,
            companion_mode=True,
            turn_kind="proactive",
            runtime_result=None,
        )

    async def save_prompt_report(self, batch: object, *, processed: object) -> None:
        _ = batch, processed


class _FakeSender:
    def __init__(self) -> None:
        self.persisted: list[dict[str, object]] = []
        self.published: list[dict[str, object]] = []

    async def persist_reply_plan(
        self,
        *,
        db: object,
        conversation: object,
        plan: object,
        source_user_message_ids: list[int],
        idempotency_key: str,
    ) -> tuple[int, list[object]]:
        self.persisted.append(
            {
                "conversation": conversation,
                "plan": plan,
                "source_user_message_ids": source_user_message_ids,
                "idempotency_key": idempotency_key,
            }
        )
        return 88, [SimpleNamespace(id=101, content=plan.sanitized_reply_text)]  # type: ignore[attr-defined]

    async def publish_reply_events(
        self,
        *,
        plan: object,
        merge_history_id: int,
        assistant_messages: list[object],
    ) -> None:
        self.published.append(
            {
                "plan": plan,
                "merge_history_id": merge_history_id,
                "assistant_messages": assistant_messages,
            }
        )


def _wire_harness(
    monkeypatch: pytest.MonkeyPatch,
    *,
    profile: SimpleNamespace,
    recent_histories: list[SimpleNamespace] | None = None,
) -> tuple[SimpleNamespace, object]:
    conversation = SimpleNamespace(id=55, user_id=2, character_id=3, channel="live2d")

    @asynccontextmanager
    async def session_factory():
        yield _FakeDb()

    async def fake_owned(**_kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(id=3, user_id=2)

    async def fake_get_or_create_conv(**_kwargs: object) -> tuple[SimpleNamespace, bool]:
        return conversation, False

    async def fake_get_conv(**_kwargs: object) -> SimpleNamespace:
        return conversation

    async def fake_profile(**_kwargs: object) -> SimpleNamespace:
        return profile

    async def fake_recent(**_kwargs: object) -> list[SimpleNamespace]:
        return list(recent_histories or [])

    monkeypatch.setattr(trigger_module, "assert_character_owned", fake_owned)
    monkeypatch.setattr(trigger_module, "get_or_create_conversation", fake_get_or_create_conv)
    monkeypatch.setattr(trigger_module, "get_conversation_by_id", fake_get_conv)
    monkeypatch.setattr(trigger_module, "get_profile_by_character_id", fake_profile)
    monkeypatch.setattr(trigger_module, "list_completed_merge_histories_by_conversation", fake_recent)
    return conversation, session_factory


@pytest.mark.asyncio
async def test_proactive_trigger_unified_cooldown_dedup_and_detached_delivery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    strategy = default_reply_strategy_for_persist()
    strategy["live2d"]["proactive_frequency"] = {
        "mode": "custom",
        "interval_minutes": 10,
        "probability": 100,
    }
    # Recent screen trigger 2 minutes ago blocks scheduled text proactive (unified cooldown!)
    two_min_ago = (datetime.now(timezone.utc) - timedelta(minutes=2)).isoformat()
    profile = SimpleNamespace(
        reply_strategy=strategy,
        proactive_policy_state={"last_screen_triggered_at": two_min_ago},
    )
    _, session_factory = _wire_harness(monkeypatch, profile=profile)
    processor = _FakeProcessor()
    sender = _FakeSender()
    executor = Live2DProactiveTriggerExecutor(
        session_factory=session_factory,  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
    )

    skipped = await executor.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-cool",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert skipped.status == "skipped"
    assert skipped.skip_reason == "frequency_cooldown"
    assert skipped.retry_after_seconds is not None and skipped.retry_after_seconds > 400
    assert processor.calls == []

    # Invalid candidate_id raises ValidationError
    with pytest.raises(ValidationError) as exc_info:
        await executor.trigger(
            db=_FakeDb(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            candidate_id="bad id with spaces!",
            trigger_type="manual",
            source="system_nudge",
        )
    assert exc_info.value.code == "LIVE2D_CANDIDATE_ID_INVALID"

    # Once cooldown passes, scheduled trigger dispatches asynchronously and records last_text_triggered_at
    profile.proactive_policy_state = {}
    queued = await executor.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-ok-1",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert queued.status == "queued"
    assert queued.task_id is not None

    # Same candidate_id replays the same task_id without double dispatch
    replayed = await executor.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-ok-1",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert replayed.status == "queued"
    assert replayed.task_id == queued.task_id

    await executor.wait_for_idle()
    assert len(processor.calls) == 1
    assert len(sender.persisted) == 1
    assert len(sender.published) == 1
    assert isinstance(profile.proactive_policy_state.get("last_text_triggered_at"), str)


@pytest.mark.asyncio
async def test_proactive_trigger_suppresses_duplicate_reply_and_handles_inflight_shutdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    strategy = default_reply_strategy_for_persist()
    strategy["live2d"]["proactive_frequency"] = {
        "mode": "custom",
        "interval_minutes": 10,
        "probability": 100,
    }
    profile = SimpleNamespace(reply_strategy=strategy, proactive_policy_state={})
    _, session_factory = _wire_harness(
        monkeypatch,
        profile=profile,
        recent_histories=[SimpleNamespace(id=1, assistant_content="要不要稍微休息一下？")],
    )
    processor = _FakeProcessor(reply_text="要不要稍微休息一下？")
    sender = _FakeSender()
    executor = Live2DProactiveTriggerExecutor(
        session_factory=session_factory,  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
        decider=Live2DProactiveDecider(),
    )

    queued = await executor.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-dup-reply",
        trigger_type="manual",
        source="system_nudge",
    )
    assert queued.status == "queued"
    await executor.wait_for_idle()
    assert len(processor.calls) == 1
    assert sender.persisted == []
    assert sender.published == []

    # Inflight busy check + clean cancellation on shutdown
    gate = asyncio.Event()
    blocking_processor = _FakeProcessor(gate=gate)
    executor2 = Live2DProactiveTriggerExecutor(
        session_factory=session_factory,  # type: ignore[arg-type]
        processor=blocking_processor,  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
    )
    first = await executor2.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-block-1",
        trigger_type="manual",
        source="system_nudge",
    )
    assert first.status == "queued"
    second = await executor2.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-block-2",
        trigger_type="manual",
        source="system_nudge",
    )
    assert second.status == "skipped"
    assert second.skip_reason == "inflight_busy"

    await executor2.shutdown()
    assert not executor2._tasks
    assert not executor2._inflight_owners


@pytest.mark.asyncio
async def test_proactive_trigger_commits_newly_created_conversation_and_locks_profile_on_write(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    strategy = default_reply_strategy_for_persist()
    strategy["live2d"]["proactive_frequency"] = {
        "mode": "custom",
        "interval_minutes": 10,
        "probability": 100,
    }
    profile = SimpleNamespace(reply_strategy=strategy, proactive_policy_state={})
    conversation = SimpleNamespace(id=77, user_id=2, character_id=3, channel="live2d")

    class _TrackingDb:
        def __init__(self) -> None:
            self.commits = 0
            self.rollbacks = 0

        async def commit(self) -> None:
            self.commits += 1

        async def rollback(self) -> None:
            self.rollbacks += 1

    req_db = _TrackingDb()
    bg_dbs: list[_TrackingDb] = []
    profile_for_update_flags: list[bool] = []
    conv_create_calls = 0

    @asynccontextmanager
    async def session_factory():
        bg_db = _TrackingDb()
        bg_dbs.append(bg_db)
        yield bg_db

    async def fake_owned(**_kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(id=3, user_id=2)

    async def fake_get_or_create_conv(**_kwargs: object) -> tuple[SimpleNamespace, bool]:
        nonlocal conv_create_calls
        conv_create_calls += 1
        return conversation, True

    async def fake_get_conv(**_kwargs: object) -> SimpleNamespace:
        return conversation

    async def fake_profile(**kwargs: object) -> SimpleNamespace:
        profile_for_update_flags.append(bool(kwargs.get("for_update", False)))
        return profile

    async def fake_recent(**_kwargs: object) -> list[SimpleNamespace]:
        return []

    monkeypatch.setattr(trigger_module, "assert_character_owned", fake_owned)
    monkeypatch.setattr(trigger_module, "get_or_create_conversation", fake_get_or_create_conv)
    monkeypatch.setattr(trigger_module, "get_conversation_by_id", fake_get_conv)
    monkeypatch.setattr(trigger_module, "get_profile_by_character_id", fake_profile)
    monkeypatch.setattr(trigger_module, "list_completed_merge_histories_by_conversation", fake_recent)

    processor = _FakeProcessor()
    sender = _FakeSender()
    executor = Live2DProactiveTriggerExecutor(
        session_factory=session_factory,  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
    )

    # Skipped cooldown must NOT create a conversation or commit
    profile.proactive_policy_state = {
        "last_text_triggered_at": (datetime.now(timezone.utc) - timedelta(seconds=10)).isoformat()
    }
    skipped = await executor.trigger(
        db=req_db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-skip-no-conv",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert skipped.status == "skipped"
    assert conv_create_calls == 0
    assert req_db.commits == 0

    # Accepted schedule trigger commits newly created conversation before detached execution
    profile.proactive_policy_state = {}
    queued = await executor.trigger(
        db=req_db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-commit-conv",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert queued.status == "queued"
    assert conv_create_calls == 1
    assert req_db.commits == 1

    await executor.wait_for_idle()
    assert True in profile_for_update_flags
    assert any(db.commits >= 1 for db in bg_dbs)
    assert isinstance(profile.proactive_policy_state.get("last_text_triggered_at"), str)


@pytest.mark.asyncio
async def test_proactive_trigger_commits_reply_and_policy_state_atomically_with_real_sender(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.message.public import MessageSender
    from app.message.sender import message_sender as message_sender_module

    strategy = default_reply_strategy_for_persist()
    strategy["live2d"]["proactive_frequency"] = {
        "mode": "custom",
        "interval_minutes": 10,
        "probability": 100,
    }
    profile = SimpleNamespace(reply_strategy=strategy, proactive_policy_state={})
    conversation = SimpleNamespace(
        id=88,
        user_id=2,
        character_id=3,
        channel="live2d",
        last_message_content=None,
        last_message_at=None,
    )

    class _TrackingTxDb:
        def __init__(self) -> None:
            self.commits = 0
            self.rollbacks = 0
            self.nested_enters = 0
            self.flushes = 0

        @asynccontextmanager
        async def begin_nested(self):
            self.nested_enters += 1
            yield self

        async def flush(self) -> None:
            self.flushes += 1

        async def commit(self) -> None:
            self.commits += 1

        async def rollback(self) -> None:
            self.rollbacks += 1

    class _Publisher:
        def __init__(self) -> None:
            self.events: list[tuple[int, str, dict[str, object]]] = []

        async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
            self.events.append((user_id, event, data))

    bg_dbs: list[_TrackingTxDb] = []
    fail_profile_write = [False]

    @asynccontextmanager
    async def session_factory():
        tx_db = _TrackingTxDb()
        bg_dbs.append(tx_db)
        yield tx_db

    async def fake_owned(**_kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(id=3, user_id=2)

    async def fake_get_or_create_conv(**_kwargs: object) -> tuple[SimpleNamespace, bool]:
        return conversation, False

    async def fake_get_conv(**_kwargs: object) -> SimpleNamespace:
        return conversation

    async def fake_lock_conv(**_kwargs: object) -> SimpleNamespace:
        return conversation

    async def fake_profile(**kwargs: object) -> SimpleNamespace:
        if kwargs.get("for_update") and fail_profile_write[0]:
            raise RuntimeError("simulated profile lock failure")
        return profile

    async def fake_recent(**_kwargs: object) -> list[SimpleNamespace]:
        return []

    async def fake_find_by_key(**_kwargs: object) -> None:
        return None

    async def fake_next_turn(**_kwargs: object) -> int:
        return 1

    async def fake_create_mh(**kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(
            id=901,
            turn_index=kwargs["turn_index"],
            assistant_content=kwargs["assistant_content"],
        )

    async def fake_create_msg(**kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(
            id=902,
            conversation_id=kwargs["conversation_id"],
            sender_type=kwargs["sender_type"],
            content=kwargs["content"],
            emotion=kwargs["emotion"],
            merge_history_id=kwargs["merge_history_id"],
            created_at=datetime.now(timezone.utc),
        )

    monkeypatch.setattr(trigger_module, "assert_character_owned", fake_owned)
    monkeypatch.setattr(trigger_module, "get_or_create_conversation", fake_get_or_create_conv)
    monkeypatch.setattr(trigger_module, "get_conversation_by_id", fake_get_conv)
    monkeypatch.setattr(trigger_module, "get_profile_by_character_id", fake_profile)
    monkeypatch.setattr(trigger_module, "list_completed_merge_histories_by_conversation", fake_recent)
    monkeypatch.setattr(message_sender_module, "get_completed_merge_history_by_idempotency_key", fake_find_by_key)
    monkeypatch.setattr(message_sender_module, "lock_conversation_for_update", fake_lock_conv)
    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_next_turn)
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_mh)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_msg)

    publisher = _Publisher()
    real_sender = MessageSender(publisher)  # type: ignore[arg-type]
    executor = Live2DProactiveTriggerExecutor(
        session_factory=session_factory,  # type: ignore[arg-type]
        processor=_FakeProcessor(),  # type: ignore[arg-type]
        message_sender=real_sender,
    )

    # 1. Happy path: reply persistence + last_text_triggered_at commit together in exactly 1 commit
    queued = await executor.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-atomic-text-ok",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert queued.status == "queued"
    await executor.wait_for_idle()

    write_db_ok = bg_dbs[-1]
    assert write_db_ok.commits == 1
    assert write_db_ok.rollbacks == 0
    assert write_db_ok.nested_enters == 1
    assert isinstance(profile.proactive_policy_state.get("last_text_triggered_at"), str)
    assert [ev for _, ev, _ in publisher.events] == ["processing", "reply_chunk", "reply_done"]

    # 2. Failure path: if policy update fails after staging reply, write tx rolls back with 0 commits and no SSE
    publisher.events.clear()
    profile.proactive_policy_state = {}
    executor._last_triggered_at.clear()
    fail_profile_write[0] = True
    queued_fail = await executor.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-atomic-text-fail",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert queued_fail.status == "queued"
    await executor.wait_for_idle()

    write_db_fail = bg_dbs[-1]
    assert write_db_fail.commits == 0
    assert write_db_fail.rollbacks == 1
    assert profile.proactive_policy_state == {}
    assert publisher.events == []


def test_proactive_candidate_cache_expires_entries_by_ttl_and_evicts_lru() -> None:
    from app.live2d_proactive.public import ProactiveCandidateCache

    now = [100.0]
    cache: ProactiveCandidateCache[str, str] = ProactiveCandidateCache(
        max_size=2,
        ttl_seconds=60.0,
        clock=lambda: now[0],
    )
    cache.set("a", "1")
    cache.set("b", "2")
    assert cache.get("a") == "1"  # promotes 'a' over 'b'
    cache.set("c", "3")
    assert cache.get("b") is None  # evicted LRU
    assert cache.get("a") == "1"
    assert cache.get("c") == "3"

    now[0] += 61.0
    assert cache.get("a") is None
    assert cache.get("c") is None


@pytest.mark.asyncio
async def test_proactive_trigger_invokes_history_compressor_after_delivery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    strategy = default_reply_strategy_for_persist()
    strategy["live2d"]["proactive_frequency"] = {
        "mode": "custom",
        "interval_minutes": 10,
        "probability": 100,
    }
    profile = SimpleNamespace(reply_strategy=strategy, proactive_policy_state={})
    _, session_factory = _wire_harness(monkeypatch, profile=profile)
    compressed_calls: list[dict[str, object]] = []

    class _FakeCompressor:
        async def compress_if_needed_with_short_transactions(self, **kwargs: object) -> None:
            compressed_calls.append(kwargs)

    executor = Live2DProactiveTriggerExecutor(
        session_factory=session_factory,  # type: ignore[arg-type]
        processor=_FakeProcessor(),  # type: ignore[arg-type]
        message_sender=_FakeSender(),  # type: ignore[arg-type]
        history_compressor=_FakeCompressor(),  # type: ignore[arg-type]
    )
    queued = await executor.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-compress-1",
        trigger_type="manual",
        source="system_nudge",
    )
    assert queued.status == "queued"
    await executor.wait_for_idle()

    assert len(compressed_calls) == 1
    assert compressed_calls[0]["conversation_id"] == 55
    assert compressed_calls[0]["character_id"] == 3
    assert compressed_calls[0]["user_id"] == 2


@pytest.mark.asyncio
async def test_proactive_trigger_isolates_history_compressor_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    strategy = default_reply_strategy_for_persist()
    strategy["live2d"]["proactive_frequency"] = {
        "mode": "custom",
        "interval_minutes": 10,
        "probability": 100,
    }
    profile = SimpleNamespace(reply_strategy=strategy, proactive_policy_state={})
    _, session_factory = _wire_harness(monkeypatch, profile=profile)
    sender = _FakeSender()

    class _FailingCompressor:
        async def compress_if_needed_with_short_transactions(self, **_kwargs: object) -> None:
            raise RuntimeError("summary llm failed")

    executor = Live2DProactiveTriggerExecutor(
        session_factory=session_factory,  # type: ignore[arg-type]
        processor=_FakeProcessor(),  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
        history_compressor=_FailingCompressor(),  # type: ignore[arg-type]
    )
    queued = await executor.trigger(
        db=_FakeDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-compress-fail-1",
        trigger_type="manual",
        source="system_nudge",
    )
    assert queued.status == "queued"
    await executor.wait_for_idle()

    assert len(sender.published) == 1
    assert not executor._inflight_owners
