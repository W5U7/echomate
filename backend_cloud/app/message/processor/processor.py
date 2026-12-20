from __future__ import annotations

from typing import TYPE_CHECKING

from sqlalchemy.ext.asyncio import AsyncSession

from app.character_runtime.prompt_reporter import PromptReporter
from app.character_runtime.service import CharacterRuntimeService
from app.contracts.runtime import RuntimeReplyResult
from app.contracts.message import PendingMessageBatch, ProcessedReplyResult
from app.llm_gateway.public import LLMResponseShapeError
from app.message.processor.context_resolver import CharacterContextResolver
from app.message.processor.history_resolver import ConversationHistoryResolver
from app.message.processor.reply_sanitizer import ReplySanitizer

if TYPE_CHECKING:
    from app.prompting.assembler import PromptAssemblyResult


class MessageProcessor:
    """把到期的消息 batch 转换成可发送的 AI 回复结果。

    worker 只负责调度，这个 processor 负责准备角色上下文、最近历史、调用
    CharacterRuntimeService，并把模型可见文本做一次发送前清洗。它不会写 assistant
    消息，真正落库和 SSE 推送交给 MessageSender。
    """

    def __init__(
        self,
        *,
        runtime_service: CharacterRuntimeService,
        prompt_reporter: PromptReporter | None = None,
        reply_sanitizer: ReplySanitizer | None = None,
        context_resolver: CharacterContextResolver | None = None,
        history_resolver: ConversationHistoryResolver | None = None,
    ) -> None:
        """注入消息处理所需的上下文读取、runtime、清理和调试记录组件。"""
        self._runtime_service = runtime_service
        self._prompt_reporter = prompt_reporter or PromptReporter()
        self._reply_sanitizer = reply_sanitizer or ReplySanitizer()
        self._context_resolver = context_resolver or CharacterContextResolver()
        self._history_resolver = history_resolver or ConversationHistoryResolver()

    async def prepare_turn(
        self,
        batch: PendingMessageBatch,
        *,
        db: AsyncSession,
    ) -> PromptAssemblyResult:
        """短事务读取阶段：读取角色配置/历史并组装 Prompt（允许调用方在 LLM 前释放 DB 连接）。"""
        character_context = await self._context_resolver.resolve(
            db=db,
            user_id=batch.user_id,
            character_id=batch.character_id,
        )
        history_messages = await self._history_resolver.resolve(
            db=db,
            conversation_id=batch.conversation_id,
        )
        prepare_kwargs: dict[str, object] = {
            "character_context": character_context,
            "history_messages": history_messages,
            "db": db,
        }
        if isinstance(self._runtime_service, CharacterRuntimeService):
            is_enabled = getattr(self._prompt_reporter, "is_enabled", None)
            prepare_kwargs["build_report"] = bool(is_enabled()) if callable(is_enabled) else True
        return await self._runtime_service.prepare_prompt(
            batch,
            **prepare_kwargs,  # type: ignore[arg-type]
        )

    async def generate_turn(
        self,
        batch: PendingMessageBatch,
        *,
        prompt_assembly: PromptAssemblyResult,
    ) -> ProcessedReplyResult:
        """纯异步 LLM 生成与可见文本洗净阶段（不持有数据库连接）。"""
        runtime_result = await self._runtime_service.complete_prepared_prompt(
            batch,
            prompt_assembly=prompt_assembly,
        )
        return self._build_processed_result(batch=batch, runtime_result=runtime_result)

    async def save_prompt_report(
        self,
        batch: PendingMessageBatch,
        *,
        processed: ProcessedReplyResult,
    ) -> None:
        """按需输出调试用 prompt report 日志（生产默认关闭，零 DB 依赖）。"""
        if processed.runtime_result is None:
            return
        await self._prompt_reporter.save(
            result=processed.runtime_result,
            input_message_id=self._first_source_user_message_id(batch),
        )

    def _build_processed_result(
        self,
        *,
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> ProcessedReplyResult:
        visible_reply_text = self._reply_sanitizer.sanitize(runtime_result.visible_text)
        if not visible_reply_text.strip():
            raise LLMResponseShapeError("LLM visible reply is empty after sanitization")
        return ProcessedReplyResult(
            user_id=batch.user_id,
            character_id=batch.character_id,
            conversation_id=batch.conversation_id,
            merged_user_content=batch.merged_text,
            full_reply_text=runtime_result.raw_output_text,
            sanitized_reply_text=visible_reply_text,
            emotion=runtime_result.emotion,
            request_ids=batch.request_ids,
            trace_id=batch.trace_id,
            runtime_result=runtime_result,
            source=batch.source,
            display_target=batch.display_target,
            trigger_type=batch.trigger_type,
            observation_id=batch.observation_id,
            companion_mode=batch.companion_mode,
            turn_kind=batch.turn_kind,
        )

    @staticmethod
    def _first_source_user_message_id(batch: PendingMessageBatch) -> int | None:
        """找到本次 batch 中第一条已落库的用户消息 ID，用于关联 prompt report。"""
        for message in batch.messages:
            if message.user_message_id is not None:
                return message.user_message_id
        return None
