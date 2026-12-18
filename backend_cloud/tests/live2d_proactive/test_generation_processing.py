from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

from app.contracts.message import PendingMessageBatch, ProcessedReplyResult, ProactiveRuntimeContext
from app.contracts.runtime import RuntimeReplyResult
from app.live2d_proactive.application.generation_processing import dispatch_proactive_memory_capture


class FakeDispatcher:
    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []

    def dispatch_turn(self, *, batch: object, runtime_result: object) -> None:
        self.calls.append({"batch": batch, "runtime_result": runtime_result})


def _batch() -> PendingMessageBatch:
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
        source="proactive_screen_observation",
        display_target="live2d",
        trigger_type="screen",
        companion_mode=True,
        turn_kind="proactive",
        observation_id="obs-1",
        proactive_context=ProactiveRuntimeContext(
            source="proactive_screen_observation",
            trigger_type="screen",
            display_target="live2d",
            companion_mode=True,
            interaction_type="screen_comment",
            screen_summary="编辑器打开着",
        ),
    )


def _processed(*, runtime_result: object | None) -> ProcessedReplyResult:
    return ProcessedReplyResult(
        user_id=1,
        character_id=2,
        conversation_id=3,
        merged_user_content="task",
        full_reply_text="raw",
        sanitized_reply_text="写到哪了？",
        emotion="calm",
        request_ids=["req-1"],
        trace_id="trace-1",
        runtime_result=runtime_result,
        source="proactive_screen_observation",
        display_target="live2d",
        trigger_type="screen",
        companion_mode=True,
        turn_kind="proactive",
    )


def test_dispatch_proactive_memory_capture_uses_sanitized_reply() -> None:
    dispatcher = FakeDispatcher()
    runtime_result = RuntimeReplyResult(
        raw_output_text='{"visible_text": "raw"}',
        visible_text="raw",
        emotion="calm",
    )

    dispatch_proactive_memory_capture(
        batch=_batch(),
        processed=_processed(runtime_result=runtime_result),
        dispatcher=dispatcher,  # type: ignore[arg-type]
    )

    assert len(dispatcher.calls) == 1
    captured = dispatcher.calls[0]["runtime_result"]
    assert captured.visible_text == "写到哪了？"


def test_dispatch_proactive_memory_capture_skips_when_dispatcher_missing() -> None:
    dispatch_proactive_memory_capture(
        batch=_batch(),
        processed=_processed(
            runtime_result=RuntimeReplyResult(
                raw_output_text="raw",
                visible_text="raw",
                emotion="calm",
            )
        ),
        dispatcher=None,
    )


def test_dispatch_proactive_memory_capture_skips_non_runtime_result() -> None:
    dispatcher = FakeDispatcher()
    dispatch_proactive_memory_capture(
        batch=_batch(),
        processed=_processed(runtime_result=SimpleNamespace(visible_text="raw")),
        dispatcher=dispatcher,  # type: ignore[arg-type]
    )
    assert dispatcher.calls == []


def test_dispatch_proactive_memory_capture_skips_text_only_proactive_batch() -> None:
    dispatcher = FakeDispatcher()
    now = datetime(2026, 8, 21, 12, 0, tzinfo=timezone.utc)
    text_batch = PendingMessageBatch(
        user_id=1,
        character_id=2,
        conversation_id=3,
        request_ids=["req-text-1"],
        messages=[],
        merged_text="主动问候",
        window_started_at=now,
        window_closed_at=now,
        trace_id="trace-text-1",
        source="proactive_idle",
        display_target="live2d",
        trigger_type="idle",
        companion_mode=True,
        turn_kind="proactive",
        observation_id=None,
        proactive_context=None,
    )
    dispatch_proactive_memory_capture(
        batch=text_batch,
        processed=_processed(
            runtime_result=RuntimeReplyResult(
                raw_output_text="raw",
                visible_text="raw",
                emotion="calm",
            )
        ),
        dispatcher=dispatcher,  # type: ignore[arg-type]
    )
    assert dispatcher.calls == []
