from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace
from typing import cast

import pytest

from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)
from app.live2d_proactive.application.execution_payload import (
    ProactiveExecutionPayloadError,
    deserialize_proactive_batch,
    serialize_proactive_batch,
)
from app.live2d_proactive.application.runtime_context import build_proactive_runtime_context


def test_execution_payload_round_trips_complete_proactive_batch() -> None:
    now = datetime(2026, 7, 18, 12, 30, tzinfo=timezone.utc)
    command = InboundUserMessageCommand(
        user_id=1,
        character_id=2,
        conversation_id=3,
        user_message_id=None,
        raw_text="trusted instruction",
        normalized_text="trusted instruction",
        request_id="request-1",
        trace_id="trace-1",
        received_at=now,
    )
    context = ProactiveRuntimeContext(
        source="proactive_screen_observation",
        trigger_type="screen",
        display_target="live2d",
        companion_mode=True,
        interaction_type="screen_comment",
        observation_id="obs-1",
        screen_summary="Editor is open",
        screen_activity="writing",
        screen_confidence=88,
        screen_change_level="major",
        screen_change_summary="The editor changed to a test result.",
        screen_reference_observation_id="obs-0",
        screen_similar_streak=3,
        screen_prior_similar_streak=7,
        suggested_topic="Ask about progress",
        constraints=("brief", "natural"),
    )
    batch = PendingMessageBatch(
        user_id=1,
        character_id=2,
        conversation_id=3,
        request_ids=["request-1"],
        messages=[command],
        merged_text="trusted instruction",
        window_started_at=now,
        window_closed_at=now,
        trace_id="trace-1",
        source="proactive_screen_observation",
        display_target="live2d",
        trigger_type="screen",
        observation_id="obs-1",
        companion_mode=True,
        proactive_context=context,
        turn_kind="proactive",
    )

    payload = serialize_proactive_batch(batch)
    serialized_batch = cast(dict[str, object], payload["batch"])
    serialized_context = cast(dict[str, object], serialized_batch["proactive_context"])
    assert serialized_context["screen_change_level"] == "major"
    assert serialized_context["screen_change_summary"] == "The editor changed to a test result."
    assert serialized_context["screen_reference_observation_id"] == "obs-0"
    assert serialized_context["screen_similar_streak"] == 3
    assert serialized_context["screen_prior_similar_streak"] == 7

    restored = deserialize_proactive_batch(payload)

    assert restored == batch

    serialized_context["screen_change_level"] = "candidate_major"
    with pytest.raises(
        ProactiveExecutionPayloadError,
        match="context.screen_change_level must be one of",
    ):
        deserialize_proactive_batch(payload)


def test_execution_payload_defaults_new_screen_change_fields_for_legacy_version_one_payload() -> None:
    now = datetime(2026, 7, 18, 12, 30, tzinfo=timezone.utc)
    batch = PendingMessageBatch(
        user_id=1,
        character_id=2,
        conversation_id=3,
        request_ids=["request-1"],
        messages=[
            InboundUserMessageCommand(
                user_id=1,
                character_id=2,
                conversation_id=3,
                user_message_id=None,
                raw_text="trusted instruction",
                normalized_text="trusted instruction",
                request_id="request-1",
                trace_id="trace-1",
                received_at=now,
            )
        ],
        merged_text="trusted instruction",
        window_started_at=now,
        window_closed_at=now,
        trace_id="trace-1",
        source="proactive_screen_observation",
        display_target="live2d",
        trigger_type="screen",
        observation_id="obs-1",
        companion_mode=True,
        proactive_context=ProactiveRuntimeContext(
            source="proactive_screen_observation",
            trigger_type="screen",
            display_target="live2d",
            companion_mode=True,
        ),
        turn_kind="proactive",
    )
    payload = serialize_proactive_batch(batch)
    serialized_batch = cast(dict[str, object], payload["batch"])
    context = cast(dict[str, object], serialized_batch["proactive_context"])
    for field in (
        "screen_change_level",
        "screen_change_summary",
        "screen_reference_observation_id",
        "screen_similar_streak",
        "screen_prior_similar_streak",
    ):
        context.pop(field)

    restored = deserialize_proactive_batch(payload)

    assert restored.proactive_context is not None
    assert restored.proactive_context.screen_change_level is None
    assert restored.proactive_context.screen_change_summary is None
    assert restored.proactive_context.screen_reference_observation_id is None
    assert restored.proactive_context.screen_similar_streak == 0
    assert restored.proactive_context.screen_prior_similar_streak == 0


def test_runtime_context_reads_and_persists_screen_change_fields() -> None:
    observation = SimpleNamespace(
        summary="用户正在查看测试结果。",
        activity="testing",
        confidence=92,
        suggested_topic="可以自然询问测试是否顺利",
        change_level="major",
        change_summary="从编辑代码切换到测试结果。",
        reference_observation_id="obs-previous",
        similar_streak=4,
    )
    context = build_proactive_runtime_context(
        source="proactive_screen_observation",
        trigger_type="screen",
        observation_id="obs-current",
        interaction_type="screen_comment",
        requested_topic=None,
        screen_observation=observation,  # type: ignore[arg-type]
    )

    assert context.screen_change_level == "major"
    assert context.screen_change_summary == "从编辑代码切换到测试结果。"
    assert context.screen_reference_observation_id == "obs-previous"
    assert context.screen_similar_streak == 4
    assert context.screen_prior_similar_streak == 0


@pytest.mark.parametrize(
    "payload",
    (
        None,
        {},
        {"payload_version": 99, "batch": {}},
        {"payload_version": 1, "batch": {"request_ids": []}},
    ),
)
def test_execution_payload_rejects_missing_or_unsupported_contract(payload: object) -> None:
    with pytest.raises(ProactiveExecutionPayloadError):
        deserialize_proactive_batch(payload)
