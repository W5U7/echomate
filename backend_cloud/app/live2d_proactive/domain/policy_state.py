"""Pure AIMD policy state transitions for proactive screen observation."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.contracts.live2d import ProactiveFeedbackSignal

MIN_EFFECTIVE_INTERVAL_SECONDS = 60
MAX_BACKOFF_INTERVAL_SECONDS = 4 * 3600
DEFAULT_DAILY_BUBBLE_BUDGET = 24
CHAT_ACTIVE_SUPPRESS_SECONDS = 180
_UTC_PLUS_8 = timezone(timedelta(hours=8))

_POSITIVE_SIGNALS = frozenset({"bubble_reply", "bubble_positive", "manual_observe"})
_NEGATIVE_SIGNALS = frozenset(
    {
        "bubble_ignored",
        "bubble_dismiss",
        "observation_paused",
        "app_blocked",
        "pet_hidden_after_bubble",
    }
)


def normalize_policy_state(
    raw: object,
    *,
    base_interval_seconds: int,
    now: datetime | None = None,
) -> dict[str, object]:
    """Normalize persisted JSONB policy state with safe defaults and daily budget rollover."""
    current = now or datetime.now(timezone.utc)
    today = current.astimezone(_UTC_PLUS_8).date().isoformat()
    safe_base = max(MIN_EFFECTIVE_INTERVAL_SECONDS, int(base_interval_seconds))
    source = dict(raw) if isinstance(raw, dict) else {}

    stored_day = str(source.get("budget_day") or "")
    daily_used = _safe_non_negative_int(source.get("daily_bubble_used"), 0)
    if stored_day != today:
        daily_used = 0

    effective_interval = _clamp_interval(
        _safe_non_negative_int(source.get("effective_interval_seconds"), safe_base),
        min_seconds=min(MIN_EFFECTIVE_INTERVAL_SECONDS, safe_base),
    )
    if effective_interval < safe_base and _safe_non_negative_int(source.get("consecutive_ignores"), 0) == 0:
        effective_interval = safe_base

    raw_affinity = source.get("topic_affinity")
    topic_affinity: dict[str, float] = {}
    if isinstance(raw_affinity, dict):
        for key, value in list(raw_affinity.items())[:32]:
            if isinstance(key, str) and key.strip() and isinstance(value, (int, float)):
                topic_affinity[key.strip()[:64]] = round(max(-1.0, min(1.0, float(value))), 3)

    return {
        "effective_interval_seconds": effective_interval,
        "consecutive_ignores": _safe_non_negative_int(source.get("consecutive_ignores"), 0),
        "topic_affinity": topic_affinity,
        "daily_bubble_budget": max(
            1,
            _safe_non_negative_int(source.get("daily_bubble_budget"), DEFAULT_DAILY_BUBBLE_BUDGET),
        ),
        "daily_bubble_used": daily_used,
        "budget_day": today,
        "last_screen_triggered_at": (
            source.get("last_screen_triggered_at")
            if isinstance(source.get("last_screen_triggered_at"), str)
            else None
        ),
        "last_text_triggered_at": (
            source.get("last_text_triggered_at")
            if isinstance(source.get("last_text_triggered_at"), str)
            else None
        ),
        "last_feedback_signal": (
            source.get("last_feedback_signal")
            if isinstance(source.get("last_feedback_signal"), str)
            else None
        ),
        "last_feedback_at": (
            source.get("last_feedback_at")
            if isinstance(source.get("last_feedback_at"), str)
            else None
        ),
    }


def apply_feedback_signal(
    raw_state: object,
    *,
    signal_type: ProactiveFeedbackSignal,
    base_interval_seconds: int,
    topic_tag: str | None = None,
    app_category: str | None = None,
    now: datetime | None = None,
) -> dict[str, object]:
    """Update AIMD interval backoff and topic affinity from explicit/implicit feedback."""
    current = now or datetime.now(timezone.utc)
    safe_base = max(MIN_EFFECTIVE_INTERVAL_SECONDS, int(base_interval_seconds))
    state = normalize_policy_state(raw_state, base_interval_seconds=safe_base, now=current)
    affinity = dict(state["topic_affinity"])  # type: ignore[arg-type]
    keys = _affinity_keys(topic_tag, app_category)

    if signal_type in _POSITIVE_SIGNALS:
        state["consecutive_ignores"] = 0
        state["effective_interval_seconds"] = safe_base
        for key in keys:
            affinity[key] = round(min(1.0, float(affinity.get(key, 0.0)) + 0.25), 3)
    elif signal_type in _NEGATIVE_SIGNALS:
        ignores = int(state["consecutive_ignores"]) + 1  # type: ignore[arg-type]
        state["consecutive_ignores"] = ignores
        # AIMD multiplicative backoff: 1x -> 2x -> 4x ... clamped to MAX_BACKOFF_INTERVAL_SECONDS
        backed_off = safe_base * (2 ** min(ignores, 6))
        state["effective_interval_seconds"] = _clamp_interval(backed_off)
        penalty = 0.35 if signal_type in {"bubble_dismiss", "app_blocked"} else 0.15
        for key in keys:
            affinity[key] = round(max(-1.0, float(affinity.get(key, 0.0)) - penalty), 3)

    state["topic_affinity"] = affinity
    state["last_feedback_signal"] = signal_type
    state["last_feedback_at"] = current.isoformat()
    return state


def record_screen_dispatch(
    raw_state: object,
    *,
    action: str,
    base_interval_seconds: int,
    now: datetime | None = None,
) -> dict[str, object]:
    """Record cooldown timestamp and deduct daily bubble budget strictly for bubble_comment."""
    current = now or datetime.now(timezone.utc)
    state = normalize_policy_state(
        raw_state,
        base_interval_seconds=base_interval_seconds,
        now=current,
    )
    if action == "bubble_comment":
        state["daily_bubble_used"] = int(state["daily_bubble_used"]) + 1  # type: ignore[arg-type]
        state["last_screen_triggered_at"] = current.isoformat()
    elif action == "react_only":
        # react_only does NOT deduct daily text bubble budget, but updates cooldown anchor lightly
        state["last_screen_triggered_at"] = current.isoformat()
    return state


def record_text_dispatch(
    raw_state: object,
    *,
    base_interval_seconds: int,
    now: datetime | None = None,
) -> dict[str, object]:
    """Record unified cooldown timestamp for timed text proactive messages."""
    current = now or datetime.now(timezone.utc)
    state = normalize_policy_state(
        raw_state,
        base_interval_seconds=base_interval_seconds,
        now=current,
    )
    state["last_text_triggered_at"] = current.isoformat()
    return state


def resolve_latest_proactive_timestamp(
    policy_state: dict[str, object] | None,
    *,
    memory_last_at: datetime | None = None,
) -> datetime | None:
    """Return the latest proactive trigger timestamp shared across text and screen triggers."""
    from app.live2d_proactive.domain.policies import as_aware_utc

    candidates: list[datetime] = []
    if isinstance(policy_state, dict):
        for key in ("last_screen_triggered_at", "last_text_triggered_at"):
            parsed = as_aware_utc(policy_state.get(key))
            if parsed is not None:
                candidates.append(parsed)
    if memory_last_at is not None:
        parsed_mem = as_aware_utc(memory_last_at)
        if parsed_mem is not None:
            candidates.append(parsed_mem)
    return max(candidates) if candidates else None


def is_daily_bubble_budget_exhausted(state: dict[str, object]) -> bool:
    used = _safe_non_negative_int(state.get("daily_bubble_used"), 0)
    budget = max(1, _safe_non_negative_int(state.get("daily_bubble_budget"), DEFAULT_DAILY_BUBBLE_BUDGET))
    return used >= budget


def _affinity_keys(topic_tag: str | None, app_category: str | None) -> tuple[str, ...]:
    keys: list[str] = []
    for raw in (topic_tag, app_category):
        if isinstance(raw, str) and raw.strip():
            normalized = raw.strip()[:64]
            if normalized not in keys:
                keys.append(normalized)
    return tuple(keys)


def _clamp_interval(seconds: int, *, min_seconds: int = MIN_EFFECTIVE_INTERVAL_SECONDS) -> int:
    return max(min_seconds, min(MAX_BACKOFF_INTERVAL_SECONDS, int(seconds)))


def _safe_non_negative_int(value: object, default: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        return default
    return max(0, value)


__all__ = [
    "CHAT_ACTIVE_SUPPRESS_SECONDS",
    "DEFAULT_DAILY_BUBBLE_BUDGET",
    "MAX_BACKOFF_INTERVAL_SECONDS",
    "MIN_EFFECTIVE_INTERVAL_SECONDS",
    "ProactiveFeedbackSignal",
    "apply_feedback_signal",
    "is_daily_bubble_budget_exhausted",
    "normalize_policy_state",
    "record_screen_dispatch",
    "record_text_dispatch",
    "resolve_latest_proactive_timestamp",
]
