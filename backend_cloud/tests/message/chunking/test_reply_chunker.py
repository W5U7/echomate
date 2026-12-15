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
