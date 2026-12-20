from __future__ import annotations

from app.message.chunking.reply_chunker import ReplyChunker
from app.contracts.message import ChunkTimingConfig, ProcessedReplyResult


def make_processed(text: str) -> ProcessedReplyResult:
    return ProcessedReplyResult(
        user_id=1,
        character_id=10,
        conversation_id=100,
        merged_user_content="hello",
        full_reply_text=text,
        sanitized_reply_text=text,
        emotion="calm",
        request_ids=["req-1"],
        trace_id="trace-chunk",
    )


def make_timing() -> ChunkTimingConfig:
    return ChunkTimingConfig(
        seconds_per_char=0,
        min_delay_seconds=0,
        max_delay_seconds=0,
    )


def test_reply_chunker_splits_by_sentence_punctuation() -> None:
    plan = ReplyChunker().build_plan(
        make_processed("诶？你没听说过鼓浪屿呀！就是厦门岛边上的一个小岛。有空来玩呀，我带你逛～"),
        timing=make_timing(),
    )

    assert plan.chunk_list == [
        "诶？",
        "你没听说过鼓浪屿呀！",
        "就是厦门岛边上的一个小岛。",
        "有空来玩呀，我带你逛～",
    ]
    assert plan.chunk_count == 4
    assert plan.chunk_strategy == "fixed_list"


def test_reply_chunker_keeps_line_breaks_as_chunk_boundaries() -> None:
    plan = ReplyChunker().build_plan(
        make_processed("第一句。\n第二句！\n第三句"),
        timing=make_timing(),
    )

    assert plan.chunk_list == ["第一句。", "第二句！", "第三句"]


def test_reply_chunker_splits_by_english_period() -> None:
    plan = ReplyChunker().build_plan(
        make_processed("First sentence. Second sentence."),
        timing=make_timing(),
    )

    assert plan.chunk_list == ["First sentence.", "Second sentence."]


def test_reply_chunker_ignores_empty_chunks() -> None:
    plan = ReplyChunker().build_plan(
        make_processed("\n\n  \n"),
        timing=make_timing(),
    )

    assert plan.chunk_list == []
    assert plan.chunk_count == 0


def test_reply_chunker_preserves_fenced_code_blocks_links_urls_decimals_and_numbered_lists() -> None:
    text = (
        "请参考 [官方文档](https://example.com/a.b/docs) 或访问 https://api.example.com/v1.2。\n"
        "版本是 3.14，调用 `foo.bar()` 即可。\n"
        "1. 第一步看日志\n"
        "```python\n"
        "def greet():\n"
        "    print('hi. world')\n"
        "```\n"
        "好了！"
    )
    plan = ReplyChunker().build_plan(make_processed(text), timing=make_timing())

    assert plan.chunk_list == [
        "请参考 [官方文档](https://example.com/a.b/docs) 或访问 https://api.example.com/v1.2。",
        "版本是 3.14，调用 `foo.bar()` 即可。",
        "1. 第一步看日志",
        "```python\ndef greet():\n    print('hi. world')\n```",
        "好了！",
    ]


def test_reply_chunker_splits_cleanly_after_bare_urls_and_single_line_inline_triple_backticks() -> None:
    text = (
        "先看看这个文档https://example.com/guide?a=1&b=2。然后再试试运行！\n"
        "Visit https://example.com/docs. Then reload the page.\n"
        "```inline_code``` 是一段行内代码。\n"
        "第二句正常回复！"
    )
    plan = ReplyChunker().build_plan(make_processed(text), timing=make_timing())

    assert plan.chunk_list == [
        "先看看这个文档https://example.com/guide?a=1&b=2。",
        "然后再试试运行！",
        "Visit https://example.com/docs.",
        "Then reload the page.",
        "```inline_code``` 是一段行内代码。",
        "第二句正常回复！",
    ]
