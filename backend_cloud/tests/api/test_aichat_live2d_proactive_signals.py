from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.api.v1 import live2d_proactive
from app.live2d_proactive.public import ProactiveMessageAttemptResult
from app.schemas.chat_model import (
    Live2DProactiveFeedbackRequest,
    Live2DProactiveFeedbackResponse,
    Live2DProactiveObserveAcceptedResponse,
    Live2DProactiveSignalRequest,
)


@pytest.mark.asyncio
async def test_periodic_signal_enqueues_one_durable_task(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, object] = {}
    result = ProactiveMessageAttemptResult(
        task_id="request-idle",
        status="queued",
    )

    async def fake_enqueue(**kwargs: object) -> ProactiveMessageAttemptResult:
        calls.update(kwargs)
        return result

    monkeypatch.setattr(live2d_proactive.chat_flow_service, "enqueue_live2d_proactive_message", fake_enqueue)
    response = await live2d_proactive.report_live2d_proactive_signal(
        character_id=3,
        payload=Live2DProactiveSignalRequest(candidate_id="candidate-idle"),
        request=SimpleNamespace(state=SimpleNamespace(trace_id="trace-idle")),  # type: ignore[arg-type]
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls["candidate_id"] == "candidate-idle"
    assert calls["source"] == "system_nudge"
    assert response["data"] == {  # type: ignore[index]
        "status": "queued",
        "task_id": "request-idle",
    }


@pytest.mark.asyncio
async def test_proactive_observe_delegates_to_executor_and_returns_202_envelope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: dict[str, object] = {}
    accepted = Live2DProactiveObserveAcceptedResponse(
        status="accepted",
        candidate_id="candidate-observe",
        observation_id="obs-123",
        trace_id="trace-observe",
        next_check_after_seconds=600,
    )

    async def fake_accept(**kwargs: object) -> Live2DProactiveObserveAcceptedResponse:
        calls.update(kwargs)
        return accepted

    monkeypatch.setattr(
        live2d_proactive.proactive_observe_executor,
        "accept_proactive_observe",
        fake_accept,
    )
    response = await live2d_proactive.observe_live2d_proactive_screen(
        character_id=3,
        request=SimpleNamespace(state=SimpleNamespace(trace_id="trace-observe")),  # type: ignore[arg-type]
        current_image=object(),  # type: ignore[arg-type]
        anchor_image=None,
        candidate_id="candidate-observe",
        capture_session_id="11111111-1111-4111-8111-111111111111",
        source_name="VS Code",
        app_name="Code.exe",
        captured_at=None,
        width=1280,
        height=720,
        anchor_observation_id=None,
        local_diff_json=None,
        last_chat_activity_at=None,
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls["character_id"] == 3
    assert calls["user_id"] == 2
    assert calls["candidate_id"] == "candidate-observe"
    assert calls["app_name"] == "Code.exe"
    assert response["message"] == "accepted"
    assert response["data"] == {  # type: ignore[index]
        "status": "accepted",
        "candidate_id": "candidate-observe",
        "observation_id": "obs-123",
        "trace_id": "trace-observe",
        "next_check_after_seconds": 600,
    }


@pytest.mark.asyncio
async def test_proactive_feedback_delegates_to_executor(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, object] = {}
    feedback_response = Live2DProactiveFeedbackResponse(
        interaction_id="int-1",
        signal_type="bubble_dismiss",
        effective_interval_seconds=1200,
        consecutive_ignores=1,
        daily_bubble_used=2,
        daily_bubble_budget=24,
    )

    async def fake_feedback(**kwargs: object) -> Live2DProactiveFeedbackResponse:
        calls.update(kwargs)
        return feedback_response

    monkeypatch.setattr(
        live2d_proactive.proactive_observe_executor,
        "record_proactive_feedback",
        fake_feedback,
    )
    payload = Live2DProactiveFeedbackRequest(
        interaction_id="int-1",
        observation_id="obs-1",
        signal_type="bubble_dismiss",
        topic_tag="debugging",
    )
    response = await live2d_proactive.report_live2d_proactive_feedback(
        character_id=3,
        payload=payload,
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls["user_id"] == 2
    assert calls["character_id"] == 3
    assert calls["payload"] is payload
    assert response["data"] == {  # type: ignore[index]
        "interaction_id": "int-1",
        "signal_type": "bubble_dismiss",
        "effective_interval_seconds": 1200,
        "consecutive_ignores": 1,
        "daily_bubble_used": 2,
        "daily_bubble_budget": 24,
    }
