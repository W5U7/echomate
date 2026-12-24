"""Pure AIMD policy state transitions for proactive screen observation."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Literal, TypeAlias

from app.contracts.live2d import ProactiveFeedbackSignal

MIN_EFFECTIVE_INTERVAL_SECONDS = 60
MAX_BACKOFF_INTERVAL_SECONDS = 4 * 3600
DEFAULT_DAILY_BUBBLE_BUDGET = 24
_BUILTIN_SPECIES_DAILY_BUDGETS = frozenset({18, 24, 28})
CHAT_ACTIVE_SUPPRESS_SECONDS = 180
DEFAULT_COMPANION_AFFINITY = 0.2
_UTC_PLUS_8 = timezone(timedelta(hours=8))

CompanionMoodStance: TypeAlias = Literal["neutral", "sulking", "playful", "soothed"]
_VALID_MOOD_STANCES = frozenset({"neutral", "sulking", "playful", "soothed"})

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


def normalize_companion_bond(
    raw: object,
    *,
    now: datetime | None = None,
) -> dict[str, object]:
    """Normalize persisted JSONB companion_bond snapshot with backward-compatible defaults."""
    source = dict(raw) if isinstance(raw, dict) else {}
    raw_affinity = source.get("pet_affinity")
    if isinstance(raw_affinity, bool) or not isinstance(raw_affinity, (int, float)):
        pet_affinity = DEFAULT_COMPANION_AFFINITY
    else:
        pet_affinity = round(max(0.0, min(1.0, float(raw_affinity))), 3)

    raw_stance = source.get("mood_stance")
    mood_stance = (
        raw_stance if isinstance(raw_stance, str) and raw_stance in _VALID_MOOD_STANCES else "neutral"
    )

    raw_cooldown = source.get("cool_down_until")
    cool_down_until = raw_cooldown.strip() if isinstance(raw_cooldown, str) and raw_cooldown.strip() else None

    if mood_stance == "sulking" and now is not None:
        from app.live2d_proactive.domain.policies import as_aware_utc

        cool_down_at = as_aware_utc(cool_down_until) if cool_down_until is not None else None
        current = as_aware_utc(now)
        if cool_down_at is None or (current is not None and cool_down_at <= current):
            mood_stance = "neutral"
            cool_down_until = None
    elif mood_stance != "sulking":
        cool_down_until = None

    raw_kind = source.get("last_interaction_kind")
    last_interaction_kind = (
        raw_kind.strip()[:48] if isinstance(raw_kind, str) and raw_kind.strip() else None
    )

    raw_at = source.get("last_interaction_at")
    last_interaction_at = raw_at.strip() if isinstance(raw_at, str) and raw_at.strip() else None

    return {
        "pet_affinity": pet_affinity,
        "play_count": _safe_non_negative_int(source.get("play_count"), 0),
        "bounce_count": _safe_non_negative_int(source.get("bounce_count"), 0),
        "mood_stance": mood_stance,
        "cool_down_until": cool_down_until,
        "last_interaction_kind": last_interaction_kind,
        "last_interaction_at": last_interaction_at,
    }


def is_companion_sulking(
    policy_state: dict[str, object] | None,
    *,
    now: datetime | None = None,
) -> bool:
    """Return True while companion_bond holds an active (unexpired) sulking cooldown lock."""
    if not isinstance(policy_state, dict):
        return False
    bond = normalize_companion_bond(policy_state.get("companion_bond"))
    if bond["mood_stance"] != "sulking":
        return False
    cool_down_raw = bond.get("cool_down_until")
    if not isinstance(cool_down_raw, str):
        return False
    from app.live2d_proactive.domain.policies import as_aware_utc

    cool_down_at = as_aware_utc(cool_down_raw)
    if cool_down_at is None:
        return False
    current = as_aware_utc(now or datetime.now(timezone.utc))
    assert current is not None
    return cool_down_at > current


def normalize_policy_state(
    raw: object,
    *,
    base_interval_seconds: int,
    default_daily_bubble_budget: int = DEFAULT_DAILY_BUBBLE_BUDGET,
    now: datetime | None = None,
) -> dict[str, object]:
    """Normalize persisted JSONB policy state with safe defaults and daily budget rollover."""
    current = now or datetime.now(timezone.utc)
    today = current.astimezone(_UTC_PLUS_8).date().isoformat()
    safe_base = max(MIN_EFFECTIVE_INTERVAL_SECONDS, int(base_interval_seconds))
    safe_default_budget = max(1, int(default_daily_bubble_budget))
    source = dict(raw) if isinstance(raw, dict) else {}

    stored_day = str(source.get("budget_day") or "")
    daily_used = _safe_non_negative_int(source.get("daily_bubble_used"), 0)
    if stored_day != today:
        daily_used = 0

    effective_interval = _clamp_interval(
        _safe_non_negative_int(source.get("effective_interval_seconds"), safe_base),
        min_seconds=min(MIN_EFFECTIVE_INTERVAL_SECONDS, safe_base),
    )
    if effective_interval < safe_base:
        effective_interval = safe_base

    raw_affinity = source.get("topic_affinity")
    topic_affinity: dict[str, float] = {}
    if isinstance(raw_affinity, dict):
        for key, value in list(raw_affinity.items())[:32]:
            if isinstance(key, str) and key.strip() and isinstance(value, (int, float)):
                topic_affinity[key.strip()[:64]] = round(max(-1.0, min(1.0, float(value))), 3)

    stored_budget = _safe_non_negative_int(source.get("daily_bubble_budget"), safe_default_budget)
    effective_budget = (
        safe_default_budget if stored_budget in _BUILTIN_SPECIES_DAILY_BUDGETS else max(1, stored_budget)
    )

    return {
        "effective_interval_seconds": effective_interval,
        "consecutive_ignores": _safe_non_negative_int(source.get("consecutive_ignores"), 0),
        "topic_affinity": topic_affinity,
        "daily_bubble_budget": effective_budget,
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
        "companion_bond": normalize_companion_bond(source.get("companion_bond"), now=current),
    }


def apply_feedback_signal(
    raw_state: object,
    *,
    signal_type: ProactiveFeedbackSignal,
    base_interval_seconds: int,
    default_daily_bubble_budget: int = DEFAULT_DAILY_BUBBLE_BUDGET,
    topic_tag: str | None = None,
    app_category: str | None = None,
    now: datetime | None = None,
) -> dict[str, object]:
    """Update AIMD interval backoff and topic affinity from explicit/implicit feedback."""
    current = now or datetime.now(timezone.utc)
    safe_base = max(MIN_EFFECTIVE_INTERVAL_SECONDS, int(base_interval_seconds))
    state = normalize_policy_state(
        raw_state,
        base_interval_seconds=safe_base,
        default_daily_bubble_budget=default_daily_bubble_budget,
        now=current,
    )
    affinity = dict(state["topic_affinity"])  # type: ignore[arg-type]
    keys = _affinity_keys(topic_tag, app_category)

    if signal_type in _POSITIVE_SIGNALS:
        state["consecutive_ignores"] = 0
        state["effective_interval_seconds"] = safe_base
        for key in keys:
            affinity[key] = round(min(1.0, float(affinity.get(key, 0.0)) + 0.25), 3)
        if signal_type == "bubble_positive":
            bond = normalize_companion_bond(state.get("companion_bond"))
            bond["pet_affinity"] = round(min(1.0, float(bond["pet_affinity"]) + 0.06), 3)  # type: ignore[arg-type]
            bond["last_interaction_kind"] = "bubble_positive"
            bond["last_interaction_at"] = current.isoformat()
            state["companion_bond"] = bond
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


def update_companion_bond(
    raw_state: object,
    *,
    base_interval_seconds: int,
    default_daily_bubble_budget: int = DEFAULT_DAILY_BUBBLE_BUDGET,
    pet_affinity: float | None = None,
    play_delta: int = 0,
    bounce_delta: int = 0,
    mood_stance: CompanionMoodStance | None = None,
    cool_down_seconds: int | None = None,
    clear_cooldown: bool = False,
    interaction_kind: str | None = None,
    now: datetime | None = None,
) -> dict[str, object]:
    """Update the companion_bond JSONB snapshot without clobbering AIMD policy state."""
    current = now or datetime.now(timezone.utc)
    state = normalize_policy_state(
        raw_state,
        base_interval_seconds=base_interval_seconds,
        default_daily_bubble_budget=default_daily_bubble_budget,
        now=current,
    )
    bond = normalize_companion_bond(state.get("companion_bond"))

    if pet_affinity is not None and not isinstance(pet_affinity, bool):
        bond["pet_affinity"] = round(max(0.0, min(1.0, float(pet_affinity))), 3)
    if play_delta > 0:
        bond["play_count"] = int(bond["play_count"]) + int(play_delta)  # type: ignore[arg-type]
    if bounce_delta > 0:
        bond["bounce_count"] = int(bond["bounce_count"]) + int(bounce_delta)  # type: ignore[arg-type]
    if mood_stance is not None and mood_stance in _VALID_MOOD_STANCES:
        bond["mood_stance"] = mood_stance
        if mood_stance != "sulking":
            bond["cool_down_until"] = None
    if clear_cooldown:
        bond["cool_down_until"] = None
        if bond["mood_stance"] == "sulking" and mood_stance is None:
            bond["mood_stance"] = "soothed"
    elif cool_down_seconds is not None and cool_down_seconds > 0 and bond["mood_stance"] == "sulking":
        bond["cool_down_until"] = (current + timedelta(seconds=int(cool_down_seconds))).isoformat()
    if isinstance(interaction_kind, str) and interaction_kind.strip():
        bond["last_interaction_kind"] = interaction_kind.strip()[:48]
        bond["last_interaction_at"] = current.isoformat()

    state["companion_bond"] = bond
    return state


def record_screen_dispatch(
    raw_state: object,
    *,
    action: str,
    base_interval_seconds: int,
    default_daily_bubble_budget: int = DEFAULT_DAILY_BUBBLE_BUDGET,
    now: datetime | None = None,
) -> dict[str, object]:
    """Record cooldown timestamp and deduct daily bubble budget strictly for bubble_comment."""
    current = now or datetime.now(timezone.utc)
    state = normalize_policy_state(
        raw_state,
        base_interval_seconds=base_interval_seconds,
        default_daily_bubble_budget=default_daily_bubble_budget,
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
    default_daily_bubble_budget: int = DEFAULT_DAILY_BUBBLE_BUDGET,
    now: datetime | None = None,
) -> dict[str, object]:
    """Record unified cooldown timestamp for timed text proactive messages."""
    current = now or datetime.now(timezone.utc)
    state = normalize_policy_state(
        raw_state,
        base_interval_seconds=base_interval_seconds,
        default_daily_bubble_budget=default_daily_bubble_budget,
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
    "CompanionMoodStance",
    "DEFAULT_COMPANION_AFFINITY",
    "DEFAULT_DAILY_BUBBLE_BUDGET",
    "MAX_BACKOFF_INTERVAL_SECONDS",
    "MIN_EFFECTIVE_INTERVAL_SECONDS",
    "ProactiveFeedbackSignal",
    "apply_feedback_signal",
    "is_companion_sulking",
    "is_daily_bubble_budget_exhausted",
    "normalize_companion_bond",
    "normalize_policy_state",
    "record_screen_dispatch",
    "record_text_dispatch",
    "resolve_latest_proactive_timestamp",
    "update_companion_bond",
]
