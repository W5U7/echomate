"""角色运行时调试数据落库器。

PromptReporter 不参与回复生成，也不会改变模型输出。它只把本轮实际送进 LLM 的 prompt
组装报告和模型原始输出保存下来，方便后续通过 trace_id 排查“为什么模型这样回答”。
"""

from __future__ import annotations

import logging

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.runtime import RuntimeReplyResult
from app.core.config import settings
from app.prompting.token_counter import estimate_text_tokens
from app.runtime_observability.public import create_llm_raw_output, create_prompt_assembly_report


logger = logging.getLogger(__name__)


class PromptReporter:
    """保存 prompt 组装报告和 LLM 原始输出。

    MessageProcessor 在拿到 RuntimeReplyResult 后调用这里。保存的数据主要进入
    prompt_assembly_reports 和 llm_raw_outputs 两张表，用于调试输入快照、上下文命中、
    结构化结果以及模型返回元数据。
    """

    def __init__(self, *, persist_in_production: bool = False) -> None:
        self._persist_in_production = persist_in_production

    async def save(
        self,
        *,
        db: AsyncSession,
        result: RuntimeReplyResult,
        input_message_id: int | None = None,
    ) -> None:
        """把本轮 prompt report 与 raw output 写入调试表（生产环境默认关闭，避免磁盘无限膨胀）。"""
        if settings.ENV == "production" and not self._persist_in_production:
            return
        report = result.prompt_report
        if report is None:
            return

        try:
            async with db.begin_nested():
                # 记录“发给模型的输入”：prompt messages、上下文 blocks、记忆和世界书命中等。
                await create_prompt_assembly_report(
                    db,
                    report=report,
                    input_message_id=input_message_id,
                    total_output_tokens=_resolve_output_tokens(result),
                )
                # 记录“模型返回的输出”：原始文本、解析出的 JSON、最终可见文本和响应元数据。
                await create_llm_raw_output(
                    db,
                    trace_id=report.trace_id,
                    user_id=report.user_id,
                    character_id=report.character_id,
                    conversation_id=report.conversation_id,
                    raw_text=result.raw_output_text,
                    parsed_json=result.parsed_json,
                    visible_text=result.visible_text,
                    response_type=result.response_type,
                    response_metadata=result.response_metadata,
                    additional_kwargs=result.additional_kwargs,
                )
        except Exception:
            logger.exception("prompt observability write failed trace_id=%s", report.trace_id)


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
