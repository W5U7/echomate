"""Tests for the unified lightweight in-memory Live2DProactiveTriggerExecutor."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.core.errors import ValidationError
from app.live2d_proactive.application import proactive_trigger as trigger_module
from app.live2d_proactive.application.proactive_trigger import Live2DProactiveTriggerExecutor
from app.live2d_proactive.domain.policies import Live2DProactiveDecider
from app.live2d_proactive.public import ProactiveCandidateCache
from app.message.public import MessageSender
from tests.support.proactive_harness import (
    FakePublisher,
    TrackingTxDb,
    make_live2d_strategy,
    wire_real_message_sender_crud,
)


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
        _ = db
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


def _make_profile(policy_state: dict[str, object] | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        reply_strategy=make_live2d_strategy(),
        proactive_policy_state=dict(policy_state or {}),
    )


def _wire_harness(
    monkeypatch: pytest.MonkeyPatch,
    *,
    profile: SimpleNamespace,
    recent_histories: list[SimpleNamespace] | None = None,
    conversation_created: bool = False,
    fail_profile_for_update: list[bool] | None = None,
) -> dict[str, object]:
    conversation = SimpleNamespace(
        id=55,
        user_id=2,
        character_id=3,
        channel="live2d",
        last_message_content=None,
        last_message_at=None,
    )
    bg_dbs: list[TrackingTxDb] = []
    profile_for_update_flags: list[bool] = []
    conv_create_calls = [0]

    @asynccontextmanager
    async def session_factory():
        tx_db = TrackingTxDb()
        bg_dbs.append(tx_db)
        yield tx_db

    async def fake_owned(**_kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(id=3, user_id=2)

    async def fake_get_or_create_conv(**_kwargs: object) -> tuple[SimpleNamespace, bool]:
        conv_create_calls[0] += 1
        return conversation, conversation_created

    async def fake_get_conv(**_kwargs: object) -> SimpleNamespace:
        return conversation

    async def fake_profile(**kwargs: object) -> SimpleNamespace:
        for_update = bool(kwargs.get("for_update", False))
        profile_for_update_flags.append(for_update)
        if for_update and fail_profile_for_update and fail_profile_for_update[0]:
            raise RuntimeError("simulated profile lock failure")
        return profile

    async def fake_recent(**_kwargs: object) -> list[SimpleNamespace]:
        return list(recent_histories or [])

    monkeypatch.setattr(trigger_module, "assert_character_owned", fake_owned)
    monkeypatch.setattr(trigger_module, "get_or_create_conversation", fake_get_or_create_conv)
    monkeypatch.setattr(trigger_module, "get_conversation_by_id", fake_get_conv)
    monkeypatch.setattr(trigger_module, "get_profile_by_character_id", fake_profile)
    monkeypatch.setattr(trigger_module, "list_completed_merge_histories_by_conversation", fake_recent)
    return {
        "conversation": conversation,
        "session_factory": session_factory,
        "bg_dbs": bg_dbs,
        "profile_for_update_flags": profile_for_update_flags,
        "conv_create_calls": conv_create_calls,
    }


@pytest.mark.asyncio
async def test_proactive_trigger_unified_cooldown_dedup_and_detached_delivery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    two_min_ago = (datetime.now(timezone.utc) - timedelta(minutes=2)).isoformat()
    profile = _make_profile({"last_screen_triggered_at": two_min_ago})
    ctx = _wire_harness(monkeypatch, profile=profile)
    processor = _FakeProcessor()
    sender = _FakeSender()
    executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
    )

    skipped = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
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
            db=TrackingTxDb(),  # type: ignore[arg-type]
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
        db=TrackingTxDb(),  # type: ignore[arg-type]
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
        db=TrackingTxDb(),  # type: ignore[arg-type]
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
    profile = _make_profile()
    ctx = _wire_harness(
        monkeypatch,
        profile=profile,
        recent_histories=[SimpleNamespace(id=1, assistant_content="要不要稍微休息一下？")],
    )
    processor = _FakeProcessor(reply_text="要不要稍微休息一下？")
    sender = _FakeSender()
    executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
        decider=Live2DProactiveDecider(),
    )

    queued = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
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
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=blocking_processor,  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
    )
    first = await executor2.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-block-1",
        trigger_type="manual",
        source="system_nudge",
    )
    assert first.status == "queued"
    second = await executor2.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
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
    profile = _make_profile()
    req_db = TrackingTxDb()
    ctx = _wire_harness(monkeypatch, profile=profile, conversation_created=True)
    executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=_FakeProcessor(),  # type: ignore[arg-type]
        message_sender=_FakeSender(),  # type: ignore[arg-type]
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
    assert ctx["conv_create_calls"][0] == 0  # type: ignore[index]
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
    assert ctx["conv_create_calls"][0] == 1  # type: ignore[index]
    assert req_db.commits == 1

    await executor.wait_for_idle()
    assert True in ctx["profile_for_update_flags"]  # type: ignore[operator]
    assert any(db.commits >= 1 for db in ctx["bg_dbs"])  # type: ignore[union-attr]
    assert isinstance(profile.proactive_policy_state.get("last_text_triggered_at"), str)


@pytest.mark.asyncio
async def test_proactive_trigger_commits_reply_and_policy_state_atomically_with_real_sender(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    profile = _make_profile()
    fail_profile_write = [False]
    ctx = _wire_harness(
        monkeypatch,
        profile=profile,
        fail_profile_for_update=fail_profile_write,
    )
    wire_real_message_sender_crud(monkeypatch, conversation=ctx["conversation"])  # type: ignore[arg-type]

    publisher = FakePublisher()
    real_sender = MessageSender(publisher)  # type: ignore[arg-type]
    executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=_FakeProcessor(),  # type: ignore[arg-type]
        message_sender=real_sender,
    )

    # 1. Happy path: reply persistence + last_text_triggered_at commit together in exactly 1 commit
    queued = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-atomic-text-ok",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert queued.status == "queued"
    await executor.wait_for_idle()

    bg_dbs: list[TrackingTxDb] = ctx["bg_dbs"]  # type: ignore[assignment]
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
        db=TrackingTxDb(),  # type: ignore[arg-type]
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
    ctx = _wire_harness(monkeypatch, profile=_make_profile())
    compressed_calls: list[dict[str, object]] = []

    class _FakeCompressor:
        async def compress_if_needed_with_short_transactions(self, **kwargs: object) -> None:
            compressed_calls.append(kwargs)

    executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=_FakeProcessor(),  # type: ignore[arg-type]
        message_sender=_FakeSender(),  # type: ignore[arg-type]
        history_compressor=_FakeCompressor(),  # type: ignore[arg-type]
    )
    queued = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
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
    ctx = _wire_harness(monkeypatch, profile=_make_profile())
    sender = _FakeSender()

    class _FailingCompressor:
        async def compress_if_needed_with_short_transactions(self, **_kwargs: object) -> None:
            raise RuntimeError("summary llm failed")

    executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=_FakeProcessor(),  # type: ignore[arg-type]
        message_sender=sender,  # type: ignore[arg-type]
        history_compressor=_FailingCompressor(),  # type: ignore[arg-type]
    )
    queued = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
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


@pytest.mark.asyncio
async def test_proactive_trigger_enforces_aimd_backoff_and_emits_interaction_id_and_species_micro_action(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.live2d_proactive.domain.policy_state import apply_feedback_signal

    # Start from 10-minute base interval (600s) with pixel-dog model_id
    strategy = make_live2d_strategy(interval_minutes=10, probability=100)
    strategy["live2d"]["model_id"] = "pixel-dog"  # type: ignore[index]

    # Apply N=3 negative signals -> effective_interval_seconds = 600 * 2^3 = 4800s (capped at 14400s)
    policy_state: dict[str, object] = {}
    for idx in range(3):
        policy_state = apply_feedback_signal(
            policy_state,
            signal_type="bubble_ignored",
            base_interval_seconds=600,
            topic_tag=f"topic_{idx}",
        )
    assert policy_state["consecutive_ignores"] == 3
    assert policy_state["effective_interval_seconds"] == 4800

    # Last proactive happened 20 minutes ago (1200s): exceeds raw base (600s) but STILL inside AIMD 4800s!
    policy_state["last_text_triggered_at"] = (
        datetime.now(timezone.utc) - timedelta(seconds=1200)
    ).isoformat()
    profile = SimpleNamespace(
        reply_strategy=strategy,
        proactive_policy_state=policy_state,
    )
    ctx = _wire_harness(monkeypatch, profile=profile)
    wire_real_message_sender_crud(monkeypatch, conversation=ctx["conversation"])  # type: ignore[arg-type]

    publisher = FakePublisher()
    real_sender = MessageSender(publisher)  # type: ignore[arg-type]
    executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=_FakeProcessor(reply_text="休息一下伸个懒腰吧！"),  # type: ignore[arg-type]
        message_sender=real_sender,
    )

    # 1. Scheduled text proactive must be blocked by AIMD backoff (NOT raw 600s)
    blocked = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-aimd-blocked",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert blocked.status == "skipped"
    assert blocked.skip_reason == "frequency_cooldown"
    assert blocked.retry_after_seconds is not None and blocked.retry_after_seconds > 3500
    assert blocked.next_check_after_seconds == blocked.retry_after_seconds
    assert publisher.events == []

    # 2. Once full AIMD backoff (4800s+) elapses, scheduled trigger queues and returns backed-off next_check_after_seconds
    profile.proactive_policy_state["last_text_triggered_at"] = (
        datetime.now(timezone.utc) - timedelta(seconds=4810)
    ).isoformat()
    allowed = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-aimd-allowed",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert allowed.status == "queued"
    assert allowed.next_check_after_seconds == 4800
    await executor.wait_for_idle()

    assert [ev for _, ev, _ in publisher.events] == ["processing", "reply_chunk", "reply_done"]
    chunk_payload = publisher.events[1][2]
    done_payload = publisher.events[2][2]
    assert isinstance(chunk_payload.get("interaction_id"), str) and chunk_payload["interaction_id"].startswith("int_")
    assert done_payload.get("interaction_id") == chunk_payload.get("interaction_id")
    assert done_payload.get("bubble_text") == "休息一下伸个懒腰吧！"
    assert done_payload.get("compact_text") == "休息一下伸个懒腰吧！"
    assert done_payload.get("topic_tag") == "periodic_checkin"
    assert done_payload.get("micro_action") == "cheer"

    # 3. Manual trigger still bypasses cooldown and also emits non-empty interaction_id
    publisher.events.clear()
    manual = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-manual-int-id",
        topic="喝水提醒",
        trigger_type="manual",
        source="system_nudge",
    )
    assert manual.status == "queued"
    await executor.wait_for_idle()
    manual_done = publisher.events[-1][2]
    assert isinstance(manual_done.get("interaction_id"), str) and manual_done["interaction_id"].startswith("int_")
    assert manual_done.get("topic_tag") == "喝水提醒"

    # 4. Multiline reply collapses whitespace in compact_text, and whitespace-only topic falls back cleanly
    publisher.events.clear()
    multiline_executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=_FakeProcessor(reply_text="第一行\n\n  第二行记得喝水哦！"),  # type: ignore[arg-type]
        message_sender=real_sender,
    )
    multiline = await multiline_executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-manual-multiline",
        topic="   ",
        trigger_type="manual",
        source="system_nudge",
    )
    assert multiline.status == "queued"
    await multiline_executor.wait_for_idle()
    multiline_done = publisher.events[-1][2]
    assert multiline_done.get("compact_text") == "第一行 第二行记得喝水哦！"
    assert multiline_done.get("topic_tag") == "manual_proactive"

    # 5. Positive feedback (bubble_positive) resets AIMD backoff back to base 600s for both paths
    recovered_state = apply_feedback_signal(
        profile.proactive_policy_state,
        signal_type="bubble_positive",
        base_interval_seconds=600,
        topic_tag="periodic_checkin",
    )
    assert recovered_state["consecutive_ignores"] == 0
    assert recovered_state["effective_interval_seconds"] == 600
    recovered_state["last_text_triggered_at"] = (
        datetime.now(timezone.utc) - timedelta(seconds=610)
    ).isoformat()
    profile.proactive_policy_state = recovered_state
    executor._last_triggered_at.clear()
    recovered = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-aimd-recovered",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert recovered.status == "queued"
    assert recovered.next_check_after_seconds == 600
    await executor.wait_for_idle()


@pytest.mark.asyncio
async def test_proactive_trigger_handles_cat_sulking_dog_welcome_and_slime_stress_bounce_memory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 1. Sulking pixel-cat injects cold-war constraint and emits mood_stance='sulking' in reply_done
    cat_strategy = make_live2d_strategy(interval_minutes=10, probability=100)
    cat_strategy["live2d"]["model_id"] = "pixel-cat"  # type: ignore[index]
    cat_profile = SimpleNamespace(
        reply_strategy=cat_strategy,
        proactive_policy_state={
            "companion_bond": {
                "pet_affinity": 0.12,
                "play_count": 0,
                "bounce_count": 0,
                "mood_stance": "sulking",
                "cool_down_until": (datetime.now(timezone.utc) + timedelta(seconds=60)).isoformat(),
            }
        },
    )
    ctx = _wire_harness(monkeypatch, profile=cat_profile)
    wire_real_message_sender_crud(monkeypatch, conversation=ctx["conversation"])  # type: ignore[arg-type]
    publisher = FakePublisher()
    processor = _FakeProcessor(reply_text="……别以为搭话我就原谅你了。")
    executor = Live2DProactiveTriggerExecutor(
        session_factory=ctx["session_factory"],  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        message_sender=MessageSender(publisher),  # type: ignore[arg-type]
    )
    queued_cat = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-cat-sulking",
        trigger_type="schedule",
        source="system_nudge",
    )
    assert queued_cat.status == "queued"
    await executor.wait_for_idle()
    cat_batch = processor.calls[-1]
    assert any("傲娇冷战期" in item for item in cat_batch.proactive_context.constraints)  # type: ignore[attr-defined]
    cat_sulking_done = publisher.events[-1][2]
    assert cat_sulking_done.get("mood_stance") == "sulking"
    assert "micro_action" not in cat_sulking_done
    assert all("micro_action" not in payload for _, _, payload in publisher.events)

    # 1b. Non-sulking pixel-cat still attaches preferred_proactive_micro_action ('peek') and omits mood_stance
    publisher.events.clear()
    cat_profile.proactive_policy_state = {
        "companion_bond": {
            "pet_affinity": 0.45,
            "play_count": 1,
            "bounce_count": 0,
            "mood_stance": "neutral",
            "cool_down_until": None,
        }
    }
    queued_cat_calm = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-cat-calm",
        trigger_type="manual",
        source="system_nudge",
    )
    assert queued_cat_calm.status == "queued"
    await executor.wait_for_idle()
    cat_calm_done = publisher.events[-1][2]
    assert cat_calm_done.get("micro_action") == "peek"
    assert "mood_stance" not in cat_calm_done

    # 2. dog_attention_beg manual topic injects welcome greeting constraint
    dog_res = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-dog-beg",
        topic="dog_attention_beg",
        trigger_type="manual",
        source="system_nudge",
    )
    assert dog_res.status == "queued"
    await executor.wait_for_idle()
    dog_batch = processor.calls[-1]
    assert any("求关注" in item for item in dog_batch.proactive_context.constraints)  # type: ignore[attr-defined]

    # 3. slime_stress_bounce manual topic injects squishy constraint AND calls upsert_slime_stress_relief_memory
    memory_calls: list[dict[str, object]] = []

    async def fake_upsert_slime_memory(**kwargs: object) -> None:
        memory_calls.append(kwargs)

    monkeypatch.setattr(trigger_module, "upsert_slime_stress_relief_memory", fake_upsert_slime_memory)
    slime_res = await executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-slime-bounce",
        topic="slime_stress_bounce",
        trigger_type="manual",
        source="system_nudge",
    )
    assert slime_res.status == "queued"
    await executor.wait_for_idle()
    slime_batch = processor.calls[-1]
    assert any("揉捏" in item for item in slime_batch.proactive_context.constraints)  # type: ignore[attr-defined]
    assert len(memory_calls) == 1
    assert memory_calls[0]["user_id"] == 2
    assert memory_calls[0]["character_id"] == 3
