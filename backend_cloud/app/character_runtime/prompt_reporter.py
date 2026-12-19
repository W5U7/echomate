"""角色运行时结构化调试日志器。

PromptReporter 不参与回复生成，也不写入数据库调试表。仅在显式开启本地
`DEBUG_LLM_TRACE=true`（或测试中开启 `enabled=True`）时，以结构化 JSON 日志
输出本轮 Prompt 组装摘要与 LLM 原始响应，供开发期按 trace_id 排查。
"""

from __future__ import annotations

from dataclasses import asdict, is_dataclass
import json
import logging

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.runtime import RuntimeReplyResult
from app.core.config import settings
from app.prompting.token_counter import estimate_text_tokens


logger = logging.getLogger("echomate.llm_trace")


class PromptReporter:
    """按需将 Prompt 组装报告与 LLM 原始响应输出为结构化 JSON 日志。"""

    def __init__(self, *, enabled: bool | None = None) -> None:
        self._enabled = enabled

    def is_enabled(self) -> bool:
        if self._enabled is not None:
            return self._enabled
        return bool(settings.DEBUG_LLM_TRACE)

    async def save(
        self,
        *,
        db: AsyncSession | None = None,
        result: RuntimeReplyResult,
        input_message_id: int | None = None,
    ) -> None:
        """在启用本地 trace 开关时输出结构化 JSON 日志（0 DB 写入）。"""
        del db
        if not self.is_enabled():
            return
        report = result.prompt_report
        if report is None:
            return

        payload = {
            "event": "llm_prompt_trace",
            "trace_id": report.trace_id,
            "user_id": report.user_id,
            "character_id": report.character_id,
            "conversation_id": report.conversation_id,
            "input_message_id": input_message_id,
            "model_name": report.model_name,
            "total_input_tokens": report.total_input_tokens,
            "total_output_tokens": _resolve_output_tokens(result),
            "recent_history_count": report.recent_history_count,
            "included_blocks": _serialize_items(report.included_blocks),
            "included_memory_refs": _serialize_items(report.included_memory_refs),
            "included_lorebook_refs": _serialize_items(report.included_lorebook_refs),
            "prompt_messages": report.prompt_messages,
            "raw_output_text": result.raw_output_text,
            "parsed_json": result.parsed_json,
            "visible_text": result.visible_text,
            "response_type": result.response_type,
            "response_metadata": result.response_metadata,
        }
        try:
            logger.info("%s", json.dumps(payload, ensure_ascii=False, default=str))
        except Exception:
            logger.exception("prompt trace logging failed trace_id=%s", report.trace_id)


def _serialize_items(items: object) -> list[object]:
    if not isinstance(items, (list, tuple)):
        return []
    return [asdict(item) if is_dataclass(item) and not isinstance(item, type) else item for item in items]


def _resolve_output_tokens(result: RuntimeReplyResult) -> int:
    """优先使用服务商返回的实际输出 token 数，缺失时回退为本地估算。"""
    metadata = result.response_metadata
    if isinstance(metadata, dict):
        for container_key, token_keys in (
            ("usage_metadata", ("output_tokens", "completion_tokens")),
            ("token_usage", ("completion_tokens", "output_tokens")),
        ):
            container = metadata.get(container_key)
            if not isinstance(container, dict):
                continue
            for token_key in token_keys:
                value = container.get(token_key)
                if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
                    return value
    return estimate_text_tokens(result.raw_output_text)
