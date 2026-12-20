from __future__ import annotations

import math
import re
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.runtime import (
    CharacterRuntimeState,
    MemoryRetrievalResult,
    RetrievedConversationSummary,
    RetrievedMemory,
    RuntimeIntent,
)
from app.memory.repository import MemoryRepository
from app.memory.screen_observation_capture import DAILY_SCREEN_CAPTURE_KEY_PREFIX


_CATEGORY_TO_MEMORY_TYPE = {
    "profile": "user_profile_fact",
    "event": "relationship_event",
    "note": "explicit_note",
}


class MemoryRetriever:
    """为角色回复检索统一长期记忆表（character_memories）和会话滚动摘要。"""

    def __init__(
        self,
        *,
        repository: MemoryRepository | None = None,
        max_memories: int = 60,
        top_k: int = 8,
    ) -> None:
        self._repository = repository or MemoryRepository()
        self._max_memories = max(1, int(max_memories))
        self._top_k = max(1, int(top_k))

    async def retrieve(
        self,
        db: AsyncSession,
        *,
        state: CharacterRuntimeState,
        intent: RuntimeIntent,
        include_summary: bool = True,
    ) -> MemoryRetrievalResult:
        """按本轮意图决定是否召回记忆，并返回 top_k 相关结果（置顶记忆优先保留）。"""
        if not intent.needs_memory:
            return MemoryRetrievalResult(memories=[])

        rows = await self._repository.list_character_memories(
            db,
            user_id=state.user_id,
            character_id=state.character_id,
            limit=self._max_memories,
        )
        summary = (
            await self._repository.get_conversation_summary(
                db,
                conversation_id=state.conversation_id,
            )
            if include_summary
            else None
        )

        memories: list[RetrievedMemory] = []
        for row in rows:
            capture_key = getattr(row, "capture_key", None) or ""
            if isinstance(capture_key, str) and capture_key.startswith(DAILY_SCREEN_CAPTURE_KEY_PREFIX):
                memory_type = "screen_digest"
            else:
                memory_type = _CATEGORY_TO_MEMORY_TYPE.get(getattr(row, "category", "profile"), "user_profile_fact")
            memories.append(
                self._score_memory(
                    memory_type=memory_type,
                    memory_id=int(row.id or 0),
                    content=row.content,
                    salience=int(getattr(row, "salience", 60) or 60),
                    pinned=bool(getattr(row, "pinned", False)),
                    updated_at=getattr(row, "updated_at", None),
                    state=state,
                    source=row,
                )
            )

        memories = [
            item
            for item in memories
            if bool(getattr(item.source, "pinned", False))
            or (item.keyword_score or 0.0) > 0.0
            or item.score >= 0.25
        ]
        memories.sort(key=lambda item: item.score, reverse=True)
        retrieved_summary = None
        if summary is not None and summary.summary_text.strip():
            retrieved_summary = RetrievedConversationSummary(
                summary_id=int(summary.id or 0),
                summary_text=summary.summary_text.strip(),
                token_estimate=int(summary.token_estimate or 0),
                source=summary,
            )
        return MemoryRetrievalResult(
            memories=memories[: self._top_k],
            conversation_summary=retrieved_summary,
        )

    def _score_memory(
        self,
        *,
        memory_type: str,
        memory_id: int,
        content: str,
        salience: int,
        pinned: bool,
        updated_at: object,
        state: CharacterRuntimeState,
        source: object,
    ) -> RetrievedMemory:
        """计算单条记忆的相关性分数（置顶记忆获得优先加权）。"""
        keyword_score, matched_terms = self._keyword_match(
            state.retrieval_query or state.current_user_message,
            content,
        )
        salience_score = max(0.0, min(1.0, salience / 100))
        recency_score = self._recency_score(updated_at)
        base_score = keyword_score * 0.45 + salience_score * 0.35 + recency_score * 0.20
        score = min(1.0, base_score + (0.35 if pinned else 0.0))
        return RetrievedMemory(
            memory_type=memory_type,
            memory_id=memory_id,
            content=content,
            score=score,
            salience=salience,
            source=source,
            keyword_score=keyword_score,
            salience_score=salience_score,
            recency_score=recency_score,
            matched_terms=matched_terms,
            reason=self._build_reason(
                matched_terms=matched_terms,
                salience=salience,
                recency_score=recency_score,
                pinned=pinned,
            ),
        )

    @staticmethod
    def _keyword_match(query: str, content: str) -> tuple[float, list[str]]:
        query_terms = _tokenize(query)
        content_terms = _tokenize(content)
        if not query_terms or not content_terms:
            return 0.0, []
        overlap = query_terms & content_terms
        if not overlap:
            return 0.0, []
        score = min(1.0, len(overlap) / max(1, min(len(query_terms), len(content_terms))))
        matched_terms = sorted(overlap, key=lambda item: (-len(item), item))[:12]
        return score, matched_terms

    @staticmethod
    def _recency_score(value: object) -> float:
        if not isinstance(value, datetime):
            return 0.0
        now = datetime.now(timezone.utc)
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        days = max(0.0, (now - value.astimezone(timezone.utc)).total_seconds() / 86400)
        return math.exp(-days / 30)

    @staticmethod
    def _build_reason(
        *,
        matched_terms: list[str],
        salience: int,
        recency_score: float,
        pinned: bool,
    ) -> str:
        parts: list[str] = []
        if pinned:
            parts.append("用户已置顶")
        if matched_terms:
            parts.append(f"命中词：{', '.join(matched_terms[:8])}")
        else:
            parts.append("未命中当前消息关键词")
        parts.append(f"重要性：{salience}")
        parts.append(f"新鲜度：{recency_score:.2f}")
        return "；".join(parts)


_RETRIEVAL_STOP_TOKENS = frozenset(
    {
        "contact_user",
        "self_bot",
        "用户",
        "角色",
        "今天",
        "昨天",
        "什么",
        "可以",
        "没有",
        "不是",
        "一个",
        "这个",
        "那个",
        "因为",
        "所以",
    }
)
_CJK_RUN_RE = re.compile(r"[\u4e00-\u9fff]+")


def _tokenize(text: str) -> set[str]:
    lowered = text.lower()
    latin_terms = {
        term for term in re.findall(r"[a-z0-9_]{2,}", lowered) if term not in _RETRIEVAL_STOP_TOKENS
    }
    cjk_terms: set[str] = set()
    for run in _CJK_RUN_RE.findall(lowered):
        if len(run) == 1:
            continue
        if run not in _RETRIEVAL_STOP_TOKENS:
            cjk_terms.add(run)
        if len(run) > 2:
            for idx in range(len(run) - 1):
                bigram = run[idx : idx + 2]
                if bigram not in _RETRIEVAL_STOP_TOKENS:
                    cjk_terms.add(bigram)
    return latin_terms | cjk_terms
