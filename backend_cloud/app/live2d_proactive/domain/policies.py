"""Live2D 主动消息的无持久化策略与时间规则。"""

from __future__ import annotations

import math
import random
import re
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from app.contracts.live2d import (
    Live2DProactiveSource,
    Live2DProactiveTriggerType,
)
from app.contracts.species import resolve_species_circadian_probability_multiplier
from app.core.errors import ValidationError
from app.live2d_proactive.contracts import (
    Live2DProactiveDecision,
    Live2DProactiveFrequencyConfig,
)


def normalize_candidate_id(candidate_id: str | None) -> str:
    """规范化候选 ID；缺失时生成服务端 ID，拒绝不安全的字符。"""
    value = candidate_id.strip() if isinstance(candidate_id, str) else ""
    if not value:
        return uuid4().hex
    if len(value) > 64 or re.fullmatch(r"[A-Za-z0-9_-]+", value) is None:
        raise ValidationError(
            "Live2D proactive candidate_id is invalid",
            code="LIVE2D_CANDIDATE_ID_INVALID",
        )
    return value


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
    decision: Live2DProactiveDecision,
    frequency_config: Live2DProactiveFrequencyConfig | None,
    trigger_type: Live2DProactiveTriggerType,
    source: Live2DProactiveSource,
    effective_interval_seconds: int | None = None,
) -> int | None:
    if decision.retry_after_seconds is not None:
        return max(1, int(decision.retry_after_seconds))
    if frequency_config is None or not frequency_config.enabled:
        return None
    resolved_interval_seconds = (
        max(1, int(effective_interval_seconds))
        if effective_interval_seconds is not None
        else frequency_config.interval_seconds
    )
    is_periodic_frequency_attempt = trigger_type == "schedule" and source == "system_nudge"
    if decision.should_enqueue and is_periodic_frequency_attempt:
        return resolved_interval_seconds
    if decision.reason == "probability_missed":
        return resolved_interval_seconds
    return None


class Live2DProactiveDecider:
    """用户频率、冷却与安静时段的纯策略。"""

    def decide(
        self,
        *,
        trigger_type: Live2DProactiveTriggerType,
        source: Live2DProactiveSource,
        frequency_config: Live2DProactiveFrequencyConfig | None = None,
        last_frequency_attempt_at: datetime | None = None,
        effective_interval_seconds: int | None = None,
        now: datetime | None = None,
    ) -> Live2DProactiveDecision:
        checked_at = as_aware_utc(now or datetime.now(timezone.utc))
        assert checked_at is not None
        if trigger_type == "manual":
            return Live2DProactiveDecision(should_enqueue=True)

        quiet_decision = self._decide_quiet_hours_gate(
            trigger_type=trigger_type,
            frequency_config=frequency_config,
            checked_at=checked_at,
        )
        if not quiet_decision.should_enqueue:
            return quiet_decision

        frequency_decision = self._decide_frequency_gate(
            trigger_type=trigger_type,
            source=source,
            frequency_config=frequency_config,
            last_frequency_attempt_at=last_frequency_attempt_at,
            effective_interval_seconds=effective_interval_seconds,
            checked_at=checked_at,
        )
        if not frequency_decision.should_enqueue:
            return frequency_decision

        return Live2DProactiveDecision(should_enqueue=True)

    def _decide_frequency_gate(
        self,
        *,
        trigger_type: Live2DProactiveTriggerType,
        source: Live2DProactiveSource,
        frequency_config: Live2DProactiveFrequencyConfig | None,
        last_frequency_attempt_at: datetime | None,
        effective_interval_seconds: int | None,
        checked_at: datetime,
    ) -> Live2DProactiveDecision:
        if trigger_type != "schedule" or source != "system_nudge" or frequency_config is None:
            return Live2DProactiveDecision(True)
        if not frequency_config.enabled:
            return Live2DProactiveDecision(False, reason="proactive_silent")
        cooldown_seconds = (
            max(1, int(effective_interval_seconds))
            if effective_interval_seconds is not None
            else frequency_config.interval_seconds
        )
        retry_after = self.remaining_cooldown(
            last_frequency_attempt_at,
            checked_at,
            cooldown_seconds,
        )
        if retry_after is not None:
            return Live2DProactiveDecision(
                False,
                reason="frequency_cooldown",
                retry_after_seconds=retry_after,
            )
        effective_probability = self.resolve_effective_probability(
            frequency_config=frequency_config,
            checked_at=checked_at,
        )
        roll = self._random_percent()
        if roll >= effective_probability:
            return Live2DProactiveDecision(False, reason="probability_missed")
        return Live2DProactiveDecision(True)

    @staticmethod
    def resolve_effective_probability(
        *,
        frequency_config: Live2DProactiveFrequencyConfig,
        checked_at: datetime,
    ) -> float:
        """按物种昼夜节律动态调制主动触发概率（default/slime 恒定 1.0；显式 100% 保持确定性触发）。"""
        if frequency_config.probability >= 100:
            return 100.0
        local_tz = timezone(timedelta(minutes=frequency_config.quiet_hours_timezone_offset_minutes))
        local_hour = checked_at.astimezone(local_tz).hour
        multiplier = resolve_species_circadian_probability_multiplier(
            frequency_config.model_id,
            local_hour,
        )
        return round(min(100.0, max(0.0, frequency_config.probability * multiplier)), 4)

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
    "Live2DProactiveDecider",
    "as_aware_utc",
    "resolve_next_check_after_seconds",
]
