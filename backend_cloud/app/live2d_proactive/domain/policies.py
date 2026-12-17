"""Live2D 主动消息的无持久化策略与时间规则。"""

from __future__ import annotations

import math
import random
from datetime import datetime, timedelta, timezone
from typing import Final

from app.contracts.live2d import (
    DEFAULT_CUSTOM_INTERVAL_MINUTES,
    DEFAULT_CUSTOM_PROBABILITY,
    DEFAULT_FREQUENCY_MODE,
    DEFAULT_LIVE2D_MODEL_ID,
    Live2DProactiveSource,
    Live2DProactiveTriggerType,
    PRESET_LIVE2D_PROACTIVE_FREQUENCY,
    default_live2d_proactive_frequency_for_persist,
    default_live2d_proactive_quiet_hours_for_persist,
    default_live2d_proactive_screen_observation_for_persist,
)
from app.live2d_proactive.contracts import (
    DecisionView,
    FrequencyConfigView,
    Live2DProactiveDecision,
    Live2DProactiveFrequencyConfig,
    ScreenObservationDecisionView,
)


SCREEN_OBSERVATION_SOURCES: Final[frozenset[Live2DProactiveSource]] = frozenset(
    {"proactive_screen_observation"}
)
PRESET_FREQUENCY_CONFIGS = PRESET_LIVE2D_PROACTIVE_FREQUENCY


def normalize_task_id(value: str | None) -> str:
    return value.strip()[:64] if isinstance(value, str) else ""


def normalize_optional_text(value: str | None, limit: int) -> str | None:
    if not isinstance(value, str):
        return None
    normalized = value.strip()
    return normalized[:limit] if normalized else None


def as_aware_utc(value: object) -> datetime | None:
    """把 datetime 或 ISO 字符串规范为带 UTC 时区的 datetime。"""
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            value = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return None
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def resolve_next_check_after_seconds(
    *,
    decision: DecisionView,
    frequency_config: FrequencyConfigView | None,
    trigger_type: Live2DProactiveTriggerType,
    source: Live2DProactiveSource,
) -> int | None:
    if decision.retry_after_seconds is not None:
        return max(1, int(decision.retry_after_seconds))
    if frequency_config is None or not frequency_config.enabled:
        return None
    is_periodic_frequency_attempt = trigger_type == "schedule" and source == "system_nudge"
    is_preflight_followup = trigger_type == "screen" and source == "proactive_screen_observation"
    if decision.should_enqueue and (is_periodic_frequency_attempt or is_preflight_followup):
        return frequency_config.interval_seconds
    if decision.reason == "probability_missed":
        return frequency_config.interval_seconds
    return None


class Live2DProactiveDecider:
    """用户频率、概率与屏幕观察完整性的纯策略。"""

    def decide(
        self,
        *,
        trigger_type: Live2DProactiveTriggerType,
        source: Live2DProactiveSource,
        observation_id: str | None,
        screen_observation: ScreenObservationDecisionView | None,
        expected_character_id: int | None = None,
        frequency_config: Live2DProactiveFrequencyConfig | None = None,
        last_frequency_attempt_at: datetime | None = None,
        now: datetime | None = None,
    ) -> Live2DProactiveDecision:
        checked_at = as_aware_utc(now or datetime.now(timezone.utc))
        assert checked_at is not None
        if trigger_type == "manual" and source != "proactive_screen_observation":
            return Live2DProactiveDecision(should_enqueue=True)

        quiet_decision = self._decide_quiet_hours_gate(
            trigger_type=trigger_type,
            frequency_config=frequency_config,
            checked_at=checked_at,
        )
        if not quiet_decision.should_enqueue:
            return quiet_decision

        screen_decision = self._decide_screen_gate(
            trigger_type=trigger_type,
            source=source,
            observation_id=observation_id,
            screen_observation=screen_observation,
            expected_character_id=expected_character_id,
        )
        if not screen_decision.should_enqueue:
            return screen_decision

        frequency_decision = self._decide_frequency_gate(
            trigger_type=trigger_type,
            source=source,
            frequency_config=frequency_config,
            last_frequency_attempt_at=last_frequency_attempt_at,
            checked_at=checked_at,
        )
        if not frequency_decision.should_enqueue:
            return frequency_decision

        return Live2DProactiveDecision(should_enqueue=True)

    def _decide_screen_gate(
        self,
        *,
        trigger_type: Live2DProactiveTriggerType,
        source: Live2DProactiveSource,
        observation_id: str | None,
        screen_observation: ScreenObservationDecisionView | None,
        expected_character_id: int | None,
    ) -> Live2DProactiveDecision:
        is_screen_trigger = trigger_type == "screen" or source in SCREEN_OBSERVATION_SOURCES
        if not is_screen_trigger:
            return Live2DProactiveDecision(should_enqueue=True)
        if trigger_type == "screen" and source not in SCREEN_OBSERVATION_SOURCES:
            return Live2DProactiveDecision(False, reason="screen_source_mismatch")
        if source in SCREEN_OBSERVATION_SOURCES and not observation_id:
            return Live2DProactiveDecision(False, reason="missing_observation_id")
        if screen_observation is None:
            return Live2DProactiveDecision(False, reason="screen_observation_not_found")
        if expected_character_id is not None and screen_observation.character_id != expected_character_id:
            return Live2DProactiveDecision(False, reason="screen_observation_character_mismatch")
        if screen_observation.status != "success":
            return Live2DProactiveDecision(False, reason="screen_observation_not_success")
        if source == "proactive_screen_observation":
            if screen_observation.should_comment is False:
                return Live2DProactiveDecision(False, reason="screen_change_not_actionable")
            if screen_observation.should_comment is not True:
                return Live2DProactiveDecision(False, reason="screen_observation_decision_missing")
        summary = screen_observation.summary.strip() if isinstance(screen_observation.summary, str) else ""
        activity = screen_observation.activity.strip() if isinstance(screen_observation.activity, str) else ""
        if not summary and not activity:
            return Live2DProactiveDecision(False, reason="screen_observation_context_empty")
        return Live2DProactiveDecision(True)

    def _decide_frequency_gate(
        self,
        *,
        trigger_type: Live2DProactiveTriggerType,
        source: Live2DProactiveSource,
        frequency_config: Live2DProactiveFrequencyConfig | None,
        last_frequency_attempt_at: datetime | None,
        checked_at: datetime,
    ) -> Live2DProactiveDecision:
        if trigger_type != "schedule" or source != "system_nudge" or frequency_config is None:
            return Live2DProactiveDecision(True)
        if not frequency_config.enabled:
            return Live2DProactiveDecision(False, reason="proactive_silent")
        retry_after = self.remaining_cooldown(
            last_frequency_attempt_at,
            checked_at,
            frequency_config.interval_seconds,
        )
        if retry_after is not None:
            return Live2DProactiveDecision(
                False,
                reason="frequency_cooldown",
                retry_after_seconds=retry_after,
            )
        roll = self._random_percent()
        if roll >= frequency_config.probability:
            return Live2DProactiveDecision(False, reason="probability_missed")
        return Live2DProactiveDecision(True)

    def _decide_quiet_hours_gate(
        self,
        *,
        trigger_type: Live2DProactiveTriggerType,
        frequency_config: Live2DProactiveFrequencyConfig | None,
        checked_at: datetime,
    ) -> Live2DProactiveDecision:
        if trigger_type == "manual" or frequency_config is None:
            return Live2DProactiveDecision(True)
        if not frequency_config.quiet_hours_enabled:
            return Live2DProactiveDecision(True)
        retry_after = self.remaining_quiet_hours_seconds(
            now=checked_at,
            start_hour=frequency_config.quiet_hours_start_hour,
            end_hour=frequency_config.quiet_hours_end_hour,
            timezone_offset_minutes=frequency_config.quiet_hours_timezone_offset_minutes,
        )
        if retry_after is not None:
            return Live2DProactiveDecision(
                False,
                reason="quiet_hours",
                retry_after_seconds=retry_after,
            )
        return Live2DProactiveDecision(True)

    @staticmethod
    def remaining_quiet_hours_seconds(
        *,
        now: datetime,
        start_hour: int,
        end_hour: int,
        timezone_offset_minutes: int = 480,
    ) -> int | None:
        """若当前时间落在安静时段内，返回距离安静时段结束的剩余秒数；否则返回 None。"""
        if start_hour == end_hour:
            return None
        normalized_now = as_aware_utc(now)
        assert normalized_now is not None
        local_tz = timezone(timedelta(minutes=timezone_offset_minutes))
        local_now = normalized_now.astimezone(local_tz)
        hour = local_now.hour

        if start_hour < end_hour:
            in_quiet = start_hour <= hour < end_hour
            if not in_quiet:
                return None
            end_local = local_now.replace(hour=end_hour, minute=0, second=0, microsecond=0)
        else:
            in_quiet = hour >= start_hour or hour < end_hour
            if not in_quiet:
                return None
            end_local = local_now.replace(hour=end_hour, minute=0, second=0, microsecond=0)
            if hour >= start_hour:
                end_local += timedelta(days=1)

        remaining = math.ceil((end_local - local_now).total_seconds())
        return max(1, int(remaining))

    @staticmethod
    def _random_percent() -> float:
        return round(random.random() * 100, 4)

    @staticmethod
    def remaining_cooldown(
        last_at: datetime | None,
        now: datetime,
        cooldown_seconds: int,
    ) -> int | None:
        if last_at is None or cooldown_seconds <= 0:
            return None
        normalized_last_at = as_aware_utc(last_at)
        normalized_now = as_aware_utc(now)
        assert normalized_last_at is not None and normalized_now is not None
        elapsed_seconds = int((normalized_now - normalized_last_at).total_seconds())
        if elapsed_seconds < 0:
            elapsed_seconds = 0
        if elapsed_seconds >= cooldown_seconds:
            return None
        return cooldown_seconds - elapsed_seconds


__all__ = [
    "DEFAULT_CUSTOM_INTERVAL_MINUTES",
    "DEFAULT_CUSTOM_PROBABILITY",
    "DEFAULT_FREQUENCY_MODE",
    "DEFAULT_LIVE2D_MODEL_ID",
    "Live2DProactiveDecider",
    "PRESET_FREQUENCY_CONFIGS",
    "SCREEN_OBSERVATION_SOURCES",
    "as_aware_utc",
    "default_live2d_proactive_frequency_for_persist",
    "default_live2d_proactive_quiet_hours_for_persist",
    "default_live2d_proactive_screen_observation_for_persist",
    "normalize_optional_text",
    "normalize_task_id",
    "resolve_next_check_after_seconds",
]
