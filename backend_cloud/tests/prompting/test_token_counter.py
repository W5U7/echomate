from __future__ import annotations

from app.prompting.token_counter import estimate_text_tokens, trim_text_to_estimated_tokens


def test_estimate_text_tokens_counts_cjk_and_latin_runs() -> None:
    assert estimate_text_tokens("你好") == 2
    assert estimate_text_tokens("hello") == 2
    assert estimate_text_tokens("你好 hello") == 4


def test_trim_text_to_estimated_tokens_keeps_within_budget() -> None:
    result = trim_text_to_estimated_tokens("你好世界 hello", 3)

    assert estimate_text_tokens(result) <= 3
    assert result
