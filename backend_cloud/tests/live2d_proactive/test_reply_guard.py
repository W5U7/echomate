from __future__ import annotations

import pytest

from app.live2d_proactive.public import ProactiveReplyGuard


def test_proactive_reply_guard_suppresses_exact_duplicate() -> None:
    decision = ProactiveReplyGuard().evaluate(
        candidate_text="还在忙吗？记得休息一下。",
        recent_replies=[(7, "还在忙吗，记得休息一下！")],
    )

    assert decision.suppressed is True
    assert decision.reason == "duplicate_content"
    assert decision.similarity == 1.0
    assert decision.matched_merge_history_id == 7


def test_proactive_reply_guard_suppresses_highly_similar_duplicate() -> None:
    decision = ProactiveReplyGuard(similarity_threshold=0.7).evaluate(
        candidate_text="代码写得差不多了吗？需要稍微休息一下吗？",
        recent_replies=[(8, "代码写得差不多了吗，需要稍微休息一下吗")],
    )

    assert decision.suppressed is True
    assert decision.similarity >= 0.7


def test_proactive_reply_guard_default_threshold_allows_similarity_below_95_percent() -> None:
    decision = ProactiveReplyGuard().evaluate(
        candidate_text="今天写代码也要记得起来活动一下身体呀",
        recent_replies=[(9, "今天写代码也要记得起来活动一下身体")],
    )

    assert 0.82 <= decision.similarity < 0.95
    assert decision.suppressed is False
    assert decision.reason is None
    assert decision.matched_merge_history_id is None


def test_proactive_reply_guard_allows_distinct_content() -> None:
    decision = ProactiveReplyGuard().evaluate(
        candidate_text="这个报错看起来像是参数类型不一致。",
        recent_replies=[(9, "午后的阳光很舒服呢。")],
    )

    assert decision.suppressed is False
    assert decision.reason is None
    assert decision.matched_merge_history_id is None


def test_proactive_reply_guard_allows_blank_candidate_without_reading_histories() -> None:
    def unexpected_histories():
        raise AssertionError("blank candidate must short-circuit before reading histories")
        yield (1, "不会被读取")

    decision = ProactiveReplyGuard().evaluate(
        candidate_text=" \n？！__ ",
        recent_replies=unexpected_histories(),
    )

    assert decision.suppressed is False
    assert decision.similarity == 0.0
    assert decision.reason is None
    assert decision.matched_merge_history_id is None


def test_proactive_reply_guard_threshold_is_inclusive() -> None:
    decision = ProactiveReplyGuard(similarity_threshold=4 / 6).evaluate(
        candidate_text="abcdef",
        recent_replies=[(10, "abcdeg")],
    )

    assert decision.suppressed is True
    assert decision.similarity == 0.6667
    assert decision.matched_merge_history_id == 10


@pytest.mark.parametrize(
    ("configured_threshold", "expected_suppressed"),
    [
        (-1.0, True),
        (2.0, False),
    ],
)
def test_proactive_reply_guard_clamps_threshold_to_unit_interval(
    configured_threshold: float,
    expected_suppressed: bool,
) -> None:
    decision = ProactiveReplyGuard(similarity_threshold=configured_threshold).evaluate(
        candidate_text="abcdef",
        recent_replies=[(11, "abcdeg")],
    )

    assert decision.suppressed is expected_suppressed
    assert decision.similarity == 0.6667
    assert decision.matched_merge_history_id == (11 if expected_suppressed else None)
