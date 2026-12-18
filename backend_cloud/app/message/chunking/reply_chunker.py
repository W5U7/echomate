from __future__ import annotations

import re

from app.contracts.message import ChunkTimingConfig, ProcessedReplyResult, ReplyChunkPlan


SENTENCE_END_PATTERN = re.compile(r"(?<=[。！？!?；;～~.])\s*")
_FENCE_LINE_PATTERN = re.compile(r"^\s*(`{3,}|~{3,})")
_PROTECTED_SPAN_PATTERN = re.compile(
    r"(?P<code_span>(?P<ticks>`+)[^`\n]+?(?P=ticks))"
    r"|(?P<md_link>\[[^\]\n]+\]\((?:[^()\n]+|\([^()\n]*\))+\))"
    r"|(?P<url>https?://[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+)",
    re.IGNORECASE,
)
_URL_TRAILING_PUNCTUATION = frozenset(".,!?;:")
_HARD_SENTENCE_END_CHARS = frozenset("。！？!?；;～~")


class ReplyChunker:
    """把清洗后的完整回复切成前端可逐段展示的分片。"""

    def build_plan(
        self,
        processed: ProcessedReplyResult,
        *,
        timing: ChunkTimingConfig,
    ) -> ReplyChunkPlan:
        """根据角色发送节奏配置生成分片发送计划。"""
        chunks = self._split_into_chunks(processed.sanitized_reply_text)
        if not chunks and processed.sanitized_reply_text.strip():
            chunks = [processed.sanitized_reply_text.strip()]

        return ReplyChunkPlan(
            user_id=processed.user_id,
            character_id=processed.character_id,
            conversation_id=processed.conversation_id,
            merged_user_content=processed.merged_user_content,
            full_reply_text=processed.full_reply_text,
            sanitized_reply_text=processed.sanitized_reply_text,
            emotion=processed.emotion,
            chunk_list=chunks,
            chunk_count=len(chunks),
            chunk_strategy="fixed_list",
            timing=timing,
            request_ids=processed.request_ids,
            trace_id=processed.trace_id,
            source=processed.source,
            display_target=processed.display_target,
            trigger_type=processed.trigger_type,
            observation_id=processed.observation_id,
            companion_mode=processed.companion_mode,
            turn_kind=processed.turn_kind,
        )

    @classmethod
    def _split_into_chunks(cls, text: str) -> list[str]:
        """按换行和句末符号拆分回复文本，同时完整保留围栏代码块、Markdown 链接、URL 与小数。"""
        chunks: list[str] = []
        in_fence = False
        fence_char = ""
        fence_len = 0
        fence_lines: list[str] = []

        for raw_line in text.splitlines():
            fence_match = _FENCE_LINE_PATTERN.match(raw_line)
            if not in_fence:
                if fence_match is not None:
                    marker = fence_match.group(1)
                    rest_of_line = raw_line[fence_match.end() :]
                    is_valid_opening_fence = not (
                        (marker[0] == "`" and "`" in rest_of_line)
                        or (marker[0] == "~" and marker in rest_of_line)
                    )
                    if is_valid_opening_fence:
                        in_fence = True
                        fence_char = marker[0]
                        fence_len = len(marker)
                        fence_lines = [raw_line.rstrip()]
                        continue
                stripped = raw_line.strip()
                if not stripped:
                    continue
                chunks.extend(cls._split_line(stripped))
            else:
                fence_lines.append(raw_line.rstrip())
                if (
                    fence_match is not None
                    and fence_match.group(1)[0] == fence_char
                    and len(fence_match.group(1)) >= fence_len
                    and raw_line.strip() == fence_match.group(1)
                ):
                    block = "\n".join(fence_lines).strip()
                    if block:
                        chunks.append(block)
                    in_fence = False
                    fence_char = ""
                    fence_len = 0
                    fence_lines = []

        if fence_lines:
            block = "\n".join(fence_lines).strip()
            if block:
                chunks.append(block)

        return chunks

    @staticmethod
    def _split_line(line: str) -> list[str]:
        """在保护行内代码、Markdown 链接和 URL 的前提下按句末标点切分单行。"""
        protected_ranges: list[tuple[int, int]] = []
        for match in _PROTECTED_SPAN_PATTERN.finditer(line):
            span_start, span_end = match.start(), match.end()
            if match.lastgroup == "url":
                while span_end > span_start:
                    tail_ch = line[span_end - 1]
                    if tail_ch in _URL_TRAILING_PUNCTUATION:
                        span_end -= 1
                    elif tail_ch == ")" and line[span_start:span_end].count(")") > line[span_start:span_end].count("("):
                        span_end -= 1
                    elif tail_ch == "]" and line[span_start:span_end].count("]") > line[span_start:span_end].count("["):
                        span_end -= 1
                    else:
                        break
            if span_end > span_start:
                protected_ranges.append((span_start, span_end))

        def _is_protected(index: int) -> bool:
            return any(start <= index < end for start, end in protected_ranges)

        parts: list[str] = []
        start = 0
        length = len(line)
        i = 0
        while i < length:
            ch = line[i]
            if not _is_protected(i):
                should_split = False
                if ch in _HARD_SENTENCE_END_CHARS:
                    should_split = True
                elif ch == ".":
                    prev_ch = line[i - 1] if i > 0 else ""
                    next_ch = line[i + 1] if i + 1 < length else ""
                    at_end_or_space = next_ch == "" or next_ch.isspace()
                    is_numbered_prefix = prev_ch.isdigit() and line[start:i].strip().isdigit()
                    is_ellipsis = prev_ch == "." or next_ch == "."
                    if at_end_or_space and not is_numbered_prefix and not is_ellipsis:
                        should_split = True
                if should_split:
                    segment = line[start : i + 1].strip()
                    if segment:
                        parts.append(segment)
                    i += 1
                    while i < length and line[i].isspace():
                        i += 1
                    start = i
                    continue
            i += 1

        tail = line[start:].strip()
        if tail:
            parts.append(tail)
        return parts
