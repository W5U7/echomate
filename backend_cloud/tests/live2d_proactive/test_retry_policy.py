from __future__ import annotations

import pytest

from app.core.errors import ValidationError
from app.live2d_proactive.application.execution_payload import (
    ProactiveExecutionPayloadError,
)
from app.live2d_proactive.domain import retry_policy as retry_policy_module
from app.live2d_proactive.domain.retry_policy import decide_proactive_retry


@pytest.fixture
def no_jitter(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(retry_policy_module.random, "uniform", lambda _low, _high: 1.0)


def test_timeout_retries_with_bounded_backoff(no_jitter: None) -> None:
    decision = decide_proactive_retry(
        TimeoutError("model timeout"),
        attempt_count=2,
        max_attempts=3,
    )

    assert decision.retryable is True
    assert decision.delay_seconds == 30.0
    assert decision.reason == "transient_error"


def test_attempt_limit_turns_transient_error_terminal(no_jitter: None) -> None:
    decision = decide_proactive_retry(
        TimeoutError("model timeout"),
        attempt_count=3,
        max_attempts=3,
    )

    assert decision.retryable is False
    assert decision.reason == "attempts_exhausted"


def test_contract_errors_are_not_retried(no_jitter: None) -> None:
    for exc in (
        ProactiveExecutionPayloadError("bad payload"),
        ValidationError("bad request"),
    ):
        decision = decide_proactive_retry(
            exc,
            attempt_count=1,
            max_attempts=3,
        )
        assert decision.retryable is False
        assert decision.reason == "non_retryable_contract_error"


def test_llm_client_errors_are_not_retried_at_worker_layer(no_jitter: None) -> None:
    from app.llm_gateway.public import LLMAuthenticationError, LLMTimeoutError

    for exc in (
        LLMAuthenticationError("invalid key"),
        LLMTimeoutError("gateway already retried"),
    ):
        decision = decide_proactive_retry(
            exc,
            attempt_count=1,
            max_attempts=3,
        )
        assert decision.retryable is False
        assert decision.reason == "non_retryable_llm_error"
