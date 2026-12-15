"""主动回复投递前的重复内容抑制策略。"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable


NON_CONTENT_PATTERN = re.compile(r"[\s\W_]+", flags=re.UNICODE)


@dataclass(frozen=True, slots=True)
class ProactiveReplyGuardDecision:
    """重复内容抑制策略的不可变决策结果。"""

    suppressed: bool
    similarity: float = 0.0
    matched_merge_history_id: int | None = None
    reason: str | None = None


class ProactiveReplyGuard:
    """在投递前阻止与近期桌宠气泡高度相似的主动回复。"""

    def __init__(self, *, similarity_threshold: float = 0.95) -> None:
        self._similarity_threshold = max(0.0, min(1.0, float(similarity_threshold)))

    def evaluate(
        self,
        *,
        candidate_text: str,
        recent_replies: Iterable[tuple[int, str]],
    ) -> ProactiveReplyGuardDecision:
        normalized_candidate = self._normalize(candidate_text)
        if not normalized_candidate:
            return ProactiveReplyGuardDecision(suppressed=False)

        best_similarity = 0.0
        best_history_id: int | None = None
        for history_id, reply_text in recent_replies:
            normalized_history = self._normalize(reply_text)
            if not normalized_history:
                continue
            similarity = self._similarity(normalized_candidate, normalized_history)
            if similarity > best_similarity:
                best_similarity = similarity
                best_history_id = history_id

        suppressed = best_similarity >= self._similarity_threshold
        return ProactiveReplyGuardDecision(
            suppressed=suppressed,
            similarity=round(best_similarity, 4),
            matched_merge_history_id=best_history_id if suppressed else None,
            reason="duplicate_content" if suppressed else None,
        )

    @staticmethod
    def _normalize(value: str) -> str:
        return NON_CONTENT_PATTERN.sub("", value.casefold())

    @staticmethod
    def _similarity(left: str, right: str) -> float:
        if left == right:
            return 1.0
        left_grams = ProactiveReplyGuard._ngrams(left)
        right_grams = ProactiveReplyGuard._ngrams(right)
        if not left_grams or not right_grams:
            return 0.0
        union = left_grams | right_grams
        return len(left_grams & right_grams) / len(union) if union else 0.0

    @staticmethod
    def _ngrams(value: str) -> set[str]:
        width = 2 if len(value) < 12 else 3
        if len(value) <= width:
            return {value}
        return {value[index : index + width] for index in range(len(value) - width + 1)}
