from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.api.v1 import live2d_proactive
from app.live2d_proactive.public import (
    ProactiveMessageAttemptResult,
    ProactiveMessagePreflightResult,
)
from app.schemas.chat_model import Live2DProactivePreflightRequest, Live2DProactiveSignalRequest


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
async def test_preflight_returns_only_decision_ticket(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, object] = {}
    result = ProactiveMessagePreflightResult(
        candidate_id="candidate-preflight",
        status="ready",
        decision_ticket="signed-ticket",
    )

    async def fake_preflight(**kwargs: object) -> ProactiveMessagePreflightResult:
        calls.update(kwargs)
        return result

    monkeypatch.setattr(live2d_proactive.chat_flow_service, "preflight_live2d_proactive_message", fake_preflight)
    response = await live2d_proactive.preflight_live2d_proactive_message(
        character_id=3,
        payload=Live2DProactivePreflightRequest(candidate_id="candidate-preflight"),
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls["candidate_id"] == "candidate-preflight"
    assert response["data"] == {  # type: ignore[index]
        "candidate_id": "candidate-preflight",
        "status": "ready",
        "decision_ticket": "signed-ticket",
        "skip_reason": None,
        "retry_after_seconds": None,
        "next_check_after_seconds": None,
    }
