"""Retry classification and bounded backoff for proactive generation failures."""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Final

from app.core.errors import NotFoundError, ValidationError
from app.live2d_proactive.application.execution_payload import (
    ProactiveExecutionPayloadError,
)
from app.llm_gateway.public import LLMClientError


RETRY_DELAYS_SECONDS: Final[tuple[float, ...]] = (5.0, 30.0, 120.0)


class ProactiveLeaseLostError(RuntimeError):
    """Raised when a worker no longer owns the fencing token for a task."""


@dataclass(frozen=True, slots=True)
class ProactiveRetryDecision:
    retryable: bool
    delay_seconds: float | None
    reason: str


def decide_proactive_retry(
    exc: Exception,
    *,
    attempt_count: int,
    max_attempts: int,
) -> ProactiveRetryDecision:
    if isinstance(exc, ProactiveLeaseLostError):
        return ProactiveRetryDecision(False, None, "lease_lost")
    if isinstance(
        exc,
        (
            ProactiveExecutionPayloadError,
            NotFoundError,
            ValidationError,
            TypeError,
            KeyError,
        ),
    ):
        return ProactiveRetryDecision(False, None, "non_retryable_contract_error")
    if isinstance(exc, LLMClientError):
        return ProactiveRetryDecision(False, None, "non_retryable_llm_error")
    if attempt_count >= max_attempts:
        return ProactiveRetryDecision(False, None, "attempts_exhausted")

    transient = isinstance(
        exc,
        (TimeoutError, ConnectionError, OSError),
    ) or type(exc).__module__.startswith("sqlalchemy.")
    reason = "transient_error" if transient else "unclassified_error"
    delay = RETRY_DELAYS_SECONDS[min(max(attempt_count - 1, 0), len(RETRY_DELAYS_SECONDS) - 1)]
    factor = random.uniform(0.85, 1.15)
    return ProactiveRetryDecision(True, max(0.0, delay * factor), reason)


__all__ = [
    "ProactiveLeaseLostError",
    "ProactiveRetryDecision",
    "RETRY_DELAYS_SECONDS",
    "decide_proactive_retry",
]
