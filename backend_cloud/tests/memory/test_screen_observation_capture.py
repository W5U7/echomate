from __future__ import annotations

from datetime import datetime, timezone

from app.contracts.message import PendingMessageBatch, ProactiveRuntimeContext
from app.memory.screen_observation_capture import (
    SCREEN_OBSERVATION_EVENT_TYPE,
    build_daily_screen_digest_capture_key,
    build_screen_observation_capture_text,
    is_screen_observation_memory_batch,
    prepare_screen_observation_candidates,
    screen_observation_digest_day,
)
from app.memory.types import MemoryCandidateKind, MemoryExtractionCandidate


def _batch(
    *,
    source: str = "proactive_screen_observation",
    trigger_type: str = "screen",
    interaction_type: str = "screen_comment",
    screen_summary: str | None = "编辑器打开着",
    screen_activity: str | None = "coding",
    screen_change_summary: str | None = "从浏览器切到编辑器",
) -> PendingMessageBatch:
    now = datetime(2026, 8, 21, 12, 0, tzinfo=timezone.utc)
    return PendingMessageBatch(
        user_id=1,
        character_id=2,
        conversation_id=3,
        request_ids=["req-1"],
        messages=[],
        merged_text="请只依据提供的屏幕观察事实，做一句自然、克制的轻量评论。",
        window_started_at=now,
        window_closed_at=now,
        trace_id="trace-1",
        source=source,  # type: ignore[arg-type]
        display_target="live2d",
        trigger_type=trigger_type,  # type: ignore[arg-type]
        companion_mode=True,
        turn_kind="proactive",
        proactive_context=ProactiveRuntimeContext(
            source=source,  # type: ignore[arg-type]
            trigger_type=trigger_type,  # type: ignore[arg-type]
            display_target="live2d",
            companion_mode=True,
            interaction_type=interaction_type,  # type: ignore[arg-type]
            screen_summary=screen_summary,
            screen_activity=screen_activity,
            screen_change_summary=screen_change_summary,
        ),
    )


def test_screen_observation_batch_is_detected_from_source() -> None:
    assert is_screen_observation_memory_batch(_batch()) is True
    idle = _batch(
        source="proactive_idle",
        trigger_type="idle",
        interaction_type="periodic_checkin",
        screen_summary=None,
        screen_activity=None,
        screen_change_summary=None,
    )
    assert is_screen_observation_memory_batch(idle) is False


def test_screen_observation_capture_text_uses_facts_not_task_instruction() -> None:
    text = build_screen_observation_capture_text(_batch())
    assert text is not None
    assert "画面摘要：编辑器打开着" in text
    assert "当前活动：coding" in text
    assert "变化摘要：从浏览器切到编辑器" in text
    assert "请只依据提供的屏幕观察事实" not in text


def test_screen_observation_capture_text_empty_without_facts() -> None:
    text = build_screen_observation_capture_text(
        _batch(
            source="proactive_idle",
            trigger_type="idle",
            interaction_type="periodic_checkin",
            screen_summary=None,
            screen_activity=None,
            screen_change_summary=None,
        )
    )
    assert text is None


def test_prepare_screen_observation_candidates_keeps_events_and_clamps_confidence() -> None:
    prepared = prepare_screen_observation_candidates(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.USER_PROFILE_FACT,
                content="CONTACT_USER 是程序员",
                confidence=90,
                salience=80,
                reason="llm_extraction",
                fact_type="occupation",
            ),
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content="CONTACT_USER 正在使用代码编辑器",
                confidence=92,
                salience=70,
                reason="llm_extraction",
                event_type="important_share",
            ),
        ]
    )

    assert len(prepared) == 1
    assert prepared[0].event_type == SCREEN_OBSERVATION_EVENT_TYPE
    assert prepared[0].confidence == 75


def test_prepare_screen_observation_candidates_keeps_only_one_digest() -> None:
    prepared = prepare_screen_observation_candidates(
        [
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content="CONTACT_USER 今天主要在写代码",
                confidence=70,
                salience=55,
                reason="llm_extraction",
                event_type="screen_observation",
            ),
            MemoryExtractionCandidate(
                kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
                content="CONTACT_USER 还打开了浏览器",
                confidence=70,
                salience=55,
                reason="llm_extraction",
                event_type="screen_observation",
            ),
        ]
    )

    assert len(prepared) == 1
    assert prepared[0].content == "CONTACT_USER 今天主要在写代码"


def test_daily_screen_digest_key_uses_shanghai_calendar_day() -> None:
    afternoon_utc = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    late_utc = datetime(2026, 5, 24, 16, 0, tzinfo=timezone.utc)

    assert screen_observation_digest_day(afternoon_utc).isoformat() == "2026-05-24"
    assert screen_observation_digest_day(late_utc).isoformat() == "2026-05-25"
    assert (
        build_daily_screen_digest_capture_key(user_id=1, character_id=10, day=screen_observation_digest_day(afternoon_utc))
        == "relationship_event:daily_screen:1:10:2026-05-24"
    )
