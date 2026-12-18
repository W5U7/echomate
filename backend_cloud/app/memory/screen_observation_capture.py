from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
import re
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.message import PendingMessageBatch
from app.memory.types import MemoryCandidateKind, MemoryExtractionCandidate
from app.models.enums import MemoryRecordStatus

SCREEN_OBSERVATION_EVENT_TYPE = "screen_observation"
SCREEN_OBSERVATION_MAX_CONFIDENCE = 75
SCREEN_OBSERVATION_CONSOLIDATION_MERGE_COUNT = 3
SCREEN_OBSERVATION_MAX_SALIENCE = 55
SCREEN_OBSERVATION_POSITIVE_FEEDBACK_CONFIDENCE_BOOST = 20
SCREEN_OBSERVATION_DIGEST_TIMEZONE = timezone(timedelta(hours=8))

_STATEMENT_REWRITES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(为什么|为啥)"), "原因与"),
    (re.compile(r"(怎么|怎样|如何)"), "方式与"),
    (re.compile(r"(是不是|是否|有没有|能不能|可不可以|会不会|要不要)"), ""),
    (re.compile(r"(不确定|不知道|可能|也许|大概|好像|似乎|应该|估计)"), ""),
    (re.compile(r"(哪里|哪儿|什么|啥)"), "相关"),
    (re.compile(r"(哪个|哪些|哪位|谁的|是谁|多少|几个|几点|几岁|几次)"), ""),
    (re.compile(r"[?？]+"), ""),
)
_TRAILING_PARTICLES_RE = re.compile(r"(?:[吗嘛么呢?？\s]+|(?<![贴酒网清氧水餐书])吧)+$")


def normalize_screen_observation_statement(text: str) -> str:
    """将视觉摘要/草稿规范化为以 CONTACT_USER 为主语的确定性陈述句，兼容记忆审核护栏。"""
    cleaned = " ".join(str(text).split()).strip()
    if not cleaned:
        return ""
    for pattern, replacement in _STATEMENT_REWRITES:
        cleaned = pattern.sub(replacement, cleaned)
    cleaned = cleaned.strip("，,、。.;； ")
    cleaned = _TRAILING_PARTICLES_RE.sub("", cleaned).strip()
    cleaned = " ".join(cleaned.split()).strip("，,、。.;； ")
    if not cleaned:
        return ""
    if "CONTACT_USER" not in cleaned:
        cleaned = f"CONTACT_USER {cleaned}"
    return cleaned


def build_screen_observation_capture_text(batch: PendingMessageBatch) -> str | None:
    """把屏幕观察事实整理成抽取输入，不使用系统任务文案。"""
    context = batch.proactive_context
    if context is None:
        return None
    lines: list[str] = []
    summary = _normalized_text(context.screen_summary)
    activity = _normalized_text(context.screen_activity)
    change_summary = _normalized_text(context.screen_change_summary)
    if summary:
        lines.append(f"画面摘要：{summary}")
    if activity:
        lines.append(f"当前活动：{activity}")
    if change_summary:
        lines.append(f"变化摘要：{change_summary}")
    if not lines:
        return None
    return "屏幕观察事实（视觉分析结果，不是用户亲口说的话）：\n" + "\n".join(lines)


def screen_observation_digest_day(at: datetime) -> date:
    """按 UTC+8 把观察时间折成日期，用于一天一份纪要。"""
    return at.astimezone(SCREEN_OBSERVATION_DIGEST_TIMEZONE).date()


def build_daily_screen_digest_capture_key(
    *,
    user_id: int,
    character_id: int,
    day: date,
) -> str:
    """同一用户、角色、自然日共用一个关系事件幂等键。"""
    return f"relationship_event:daily_screen:{int(user_id)}:{int(character_id)}:{day.isoformat()}"


def build_daily_screen_digest_title(day: date) -> str:
    """记忆审核里展示的每日纪要标题。"""
    return f"{day.isoformat()} 屏幕纪要"


def digest_event_datetime(day: date) -> datetime:
    """把纪要日期写成当天开始时刻，便于审核列表按天排序。"""
    return datetime.combine(day, datetime.min.time(), tzinfo=SCREEN_OBSERVATION_DIGEST_TIMEZONE)


def prepare_screen_observation_candidates(
    candidates: list[MemoryExtractionCandidate],
) -> list[MemoryExtractionCandidate]:
    """屏幕观察只保留一条关系事件纪要，规范化陈述句并限制单次置信度与显著性。"""
    prepared: list[MemoryExtractionCandidate] = []
    for candidate in candidates:
        if candidate.kind != MemoryCandidateKind.RELATIONSHIP_EVENT:
            continue
        normalized_content = normalize_screen_observation_statement(candidate.content)
        if not normalized_content:
            continue
        prepared.append(
            replace(
                candidate,
                content=normalized_content,
                event_type=SCREEN_OBSERVATION_EVENT_TYPE,
                confidence=min(int(candidate.confidence), SCREEN_OBSERVATION_MAX_CONFIDENCE),
                salience=min(int(candidate.salience), SCREEN_OBSERVATION_MAX_SALIENCE),
            )
        )
        break
    return prepared


async def promote_daily_screen_observation_on_feedback(
    *,
    db: AsyncSession,
    repository: Any,
    review_service: Any,
    user_id: int,
    character_id: int,
    now: datetime | None = None,
) -> Any | None:
    """用户点击气泡续聊或点赞时，将当日候选屏幕纪要置信度 +20 并立即触发审核晋升。"""
    day = screen_observation_digest_day(now or datetime.now(timezone.utc))
    base_key = build_daily_screen_digest_capture_key(
        user_id=user_id,
        character_id=character_id,
        day=day,
    )
    for key in (f"{base_key}:auto_ext", base_key):
        event = await repository.get_relationship_event_by_capture_key(
            db,
            capture_key=key,
        )
        if event is None or event.status != MemoryRecordStatus.CANDIDATE:
            continue
        if bool(getattr(event, "locked_by_user", False)):
            continue
        boosted_confidence = min(
            100,
            max(
                85,
                int(getattr(event, "confidence", 75) or 75)
                + SCREEN_OBSERVATION_POSITIVE_FEEDBACK_CONFIDENCE_BOOST,
            ),
        )
        event.confidence = boosted_confidence
        await db.flush()
        candidate = MemoryExtractionCandidate(
            kind=MemoryCandidateKind.RELATIONSHIP_EVENT,
            content=event.content,
            confidence=boosted_confidence,
            salience=min(
                int(
                    getattr(event, "salience", SCREEN_OBSERVATION_MAX_SALIENCE)
                    or SCREEN_OBSERVATION_MAX_SALIENCE
                ),
                SCREEN_OBSERVATION_MAX_SALIENCE,
            ),
            reason="positive_proactive_feedback",
            event_type=SCREEN_OBSERVATION_EVENT_TYPE,
        )
        await review_service.review_created_records(
            db=db,
            candidates=[candidate],
            records=[event],
        )
        return event
    return None


def _normalized_text(value: str | None) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.split()).strip()
