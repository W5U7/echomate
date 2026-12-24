from __future__ import annotations

from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
import re
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.message import PendingMessageBatch
from app.memory.repository import MemoryRepository
from app.memory.types import MemoryExtractionCandidate

DAILY_SCREEN_CAPTURE_KEY_PREFIX = "relationship_event:daily_screen:"
SLIME_STRESS_RELIEF_CAPTURE_KEY_PREFIX = "companion_bond:slime_stress_relief:"
SLIME_STRESS_RELIEF_DEDUP_SECONDS = 60
SLIME_STRESS_RELIEF_MEMORY_CONTENT = (
    "CONTACT_USER 感到压力或想放松时，喜欢通过揉捏、拍扁和抛掷桌面史莱姆来解压。"
)
SCREEN_OBSERVATION_MAX_CONFIDENCE = 75
SCREEN_OBSERVATION_MAX_SALIENCE = 55
SCREEN_OBSERVATION_FEEDBACK_SALIENCE_BOOST = 15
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
    """将视觉摘要/草稿规范化为以 CONTACT_USER 为主语的确定性陈述句。"""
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
    """同一用户、角色、自然日共用一个屏幕纪要幂等键。"""
    return f"{DAILY_SCREEN_CAPTURE_KEY_PREFIX}{int(user_id)}:{int(character_id)}:{day.isoformat()}"


def prepare_screen_observation_candidates(
    candidates: list[MemoryExtractionCandidate],
) -> list[MemoryExtractionCandidate]:
    """屏幕观察只保留一条事件纪要，规范化陈述句并限制单次显著性。"""
    prepared: list[MemoryExtractionCandidate] = []
    for candidate in candidates:
        if candidate.category != "event":
            continue
        normalized_content = normalize_screen_observation_statement(candidate.content)
        if not normalized_content:
            continue
        prepared.append(
            replace(
                candidate,
                content=normalized_content,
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
    user_id: int,
    character_id: int,
    now: datetime | None = None,
) -> Any | None:
    """用户点击气泡续聊或点赞时，适度提升当日屏幕纪要的重要性权重。"""
    day = screen_observation_digest_day(now or datetime.now(timezone.utc))
    capture_key = build_daily_screen_digest_capture_key(
        user_id=user_id,
        character_id=character_id,
        day=day,
    )
    if isinstance(repository, MemoryRepository):
        record = await repository.get_character_memory_by_capture_key(
            db,
            capture_key=capture_key,
            for_update=True,
        )
    else:
        record = await repository.get_character_memory_by_capture_key(
            db,
            capture_key=capture_key,
        )
    if record is None or bool(getattr(record, "locked_by_user", False)):
        return None
    raw_salience = getattr(record, "salience", None)
    current_salience = (
        SCREEN_OBSERVATION_MAX_SALIENCE if raw_salience is None else int(raw_salience)
    )
    boosted_salience = min(
        80,
        current_salience + SCREEN_OBSERVATION_FEEDBACK_SALIENCE_BOOST,
    )
    next_salience = max(current_salience, boosted_salience)
    return await repository.update_character_memory(
        db,
        memory=record,
        salience=next_salience,
    )


async def upsert_slime_stress_relief_memory(
    *,
    db: AsyncSession,
    repository: Any,
    user_id: int,
    character_id: int,
    now: datetime | None = None,
) -> Any | None:
    """史莱姆高频揉捏解压事件触发时，并发安全地幂等沉淀/强化长期习惯记忆（尊重用户锁定与去重窗口）。"""
    if isinstance(repository, MemoryRepository) and not hasattr(db, "execute"):
        return None
    current = now or datetime.now(timezone.utc)
    capture_key = f"{SLIME_STRESS_RELIEF_CAPTURE_KEY_PREFIX}{int(user_id)}:{int(character_id)}"

    async def _fetch_existing() -> Any | None:
        if isinstance(repository, MemoryRepository):
            return await repository.get_character_memory_by_capture_key(
                db,
                capture_key=capture_key,
                for_update=True,
            )
        return await repository.get_character_memory_by_capture_key(
            db,
            capture_key=capture_key,
        )

    existing = await _fetch_existing()
    if existing is None:
        if hasattr(repository, "insert_character_memory_on_conflict_do_nothing"):
            inserted = await repository.insert_character_memory_on_conflict_do_nothing(
                db,
                user_id=user_id,
                character_id=character_id,
                category="profile",
                content=SLIME_STRESS_RELIEF_MEMORY_CONTENT,
                capture_key=capture_key,
                pinned=False,
                locked_by_user=False,
                salience=62,
            )
            if inserted is not None:
                return inserted
            existing = await _fetch_existing()
            if existing is None:
                return None
        else:
            return await repository.create_character_memory(
                db,
                user_id=user_id,
                character_id=character_id,
                category="profile",
                content=SLIME_STRESS_RELIEF_MEMORY_CONTENT,
                pinned=False,
                locked_by_user=False,
                salience=62,
                capture_key=capture_key,
            )

    if bool(getattr(existing, "locked_by_user", False)):
        return existing

    updated_at = getattr(existing, "updated_at", None)
    if isinstance(updated_at, datetime):
        updated_utc = (
            updated_at.replace(tzinfo=timezone.utc)
            if updated_at.tzinfo is None
            else updated_at.astimezone(timezone.utc)
        )
        if 0 <= (current - updated_utc).total_seconds() < SLIME_STRESS_RELIEF_DEDUP_SECONDS:
            return existing

    raw_salience = getattr(existing, "salience", None)
    current_salience = 62 if raw_salience is None else int(raw_salience)
    next_salience = min(75, max(current_salience, current_salience + 3))
    return await repository.update_character_memory(
        db,
        memory=existing,
        salience=next_salience,
    )


def _normalized_text(value: str | None) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.split()).strip()
