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


class MemoryRetriever:
    """为角色回复检索长期记忆和会话摘要。

    目前使用轻量关键词、重要性和时间衰减打分，适合先把记忆链路跑通；后续可以在这里替换
    为 embedding 检索或混合召回，而不影响 runtime 其他模块。
    """

    def __init__(
        self,
        *,
        repository: MemoryRepository | None = None,
        max_user_facts: int = 20,
        max_relationship_events: int = 20,
        max_explicit_notes: int = 20,
        top_k: int = 8,
    ) -> None:
        """初始化记忆召回器的仓储依赖和召回数量上限。"""
        self._repository = repository or MemoryRepository()
        self._max_user_facts = max(1, int(max_user_facts))
        self._max_relationship_events = max(1, int(max_relationship_events))
        self._max_explicit_notes = max(1, int(max_explicit_notes))
        self._top_k = max(1, int(top_k))

    async def retrieve(
        self,
        db: AsyncSession,
        *,
        state: CharacterRuntimeState,
        intent: RuntimeIntent,
        include_summary: bool = True,
    ) -> MemoryRetrievalResult:
        """按本轮意图决定是否召回记忆，并返回 top_k 相关结果。"""
        if not intent.needs_memory:
            return MemoryRetrievalResult(memories=[])

        facts = await self._repository.list_active_user_profile_facts(
            db,
            user_id=state.user_id,
            character_id=state.character_id,
            limit=self._max_user_facts,
        )
        events = await self._repository.list_active_relationship_events(
            db,
            user_id=state.user_id,
            character_id=state.character_id,
            limit=self._max_relationship_events,
        )
        notes = await self._repository.list_active_explicit_notes(
            db,
            user_id=state.user_id,
            character_id=state.character_id,
            limit=self._max_explicit_notes,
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
        for fact in facts:
            memories.append(
                self._score_memory(
                    memory_type="user_profile_fact",
                    memory_id=int(fact.id or 0),
                    content=fact.content,
                    salience=int(fact.salience or 0),
                    updated_at=getattr(fact, "updated_at", None),
                    state=state,
                    source=fact,
                )
            )
        for event in events:
            memories.append(
                self._score_memory(
                    memory_type="relationship_event",
                    memory_id=int(event.id or 0),
                    content=event.content,
                    salience=int(event.salience or 0),
                    updated_at=getattr(event, "event_date", None),
                    state=state,
                    source=event,
                )
            )
        for note in notes:
            memories.append(
                self._score_memory(
                    memory_type="explicit_note",
                    memory_id=int(note.id or 0),
                    content=note.content,
                    salience=70,
                    updated_at=getattr(note, "updated_at", None),
                    state=state,
                    source=note,
                )
            )

        memories = [
            item
            for item in memories
            if (item.keyword_score or 0.0) > 0.0 or item.score >= 0.25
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
        return MemoryRetrievalResult(memories=memories[: self._top_k], conversation_summary=retrieved_summary)

    def _score_memory(
        self,
        *,
        memory_type: str,
        memory_id: int,
        content: str,
        salience: int,
        updated_at: object,
        state: CharacterRuntimeState,
        source: object,
    ) -> RetrievedMemory:
        """计算单条记忆的相关性分数。"""
        keyword_score, matched_terms = self._keyword_match(state.retrieval_query or state.current_user_message, content)
        salience_score = max(0.0, min(1.0, salience / 100))
        recency_score = self._recency_score(updated_at)
        score = keyword_score * 0.45 + salience_score * 0.35 + recency_score * 0.20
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
            ),
        )

    @staticmethod
    def _keyword_match(query: str, content: str) -> tuple[float, list[str]]:
        """返回关键词重叠分与命中的词/字，供召回排序和调试展示共用。"""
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
        """按更新时间计算 30 天半衰趋势的时间新鲜度。"""
        if not isinstance(value, datetime):
            return 0.0
        now = datetime.now(timezone.utc)
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        days = max(0.0, (now - value.astimezone(timezone.utc)).total_seconds() / 86400)
        return math.exp(-days / 30)

    @staticmethod
    def _build_reason(*, matched_terms: list[str], salience: int, recency_score: float) -> str:
        """为 Prompt Debug 生成简短、可读的召回原因。"""
        parts: list[str] = []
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
    """基于英文词与中文双字 bigram 分词，过滤内部占位符与高频停用词。"""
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
