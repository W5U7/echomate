from __future__ import annotations

import re

from app.contracts.message import ChunkTimingConfig, ProcessedReplyResult, ReplyChunkPlan


SENTENCE_END_PATTERN = re.compile(r"(?<=[。！？!?；;～~.])\s*")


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

    @staticmethod
    def _split_into_chunks(text: str) -> list[str]:
        """按换行和常见中英文句末符号拆分回复文本。"""
        chunks: list[str] = []
        for line in text.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            chunks.extend(
                item.strip()
                for item in SENTENCE_END_PATTERN.split(stripped)
                if item.strip()
            )
        return chunks
