from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass
from typing import cast

from pydantic import BaseModel, ValidationError as PydanticValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.character_runtime.context_planner import ContextPlanner
from app.character_runtime.intent_classifier import IntentClassifier
from app.character_runtime.state_resolver import RuntimeStateResolver
from app.contracts.message import PendingMessageBatch
from app.contracts.prompting import PromptAssemblyReport
from app.contracts.runtime import (
    CharacterReplyContext,
    ConversationHistoryItem,
    RuntimeJSON,
    RuntimeReplyResult,
)
from app.core.errors import ValidationError
from app.llm_gateway.contracts import (
    LLMCallContext,
    LLMClient,
    LLMMessage,
    StructuredLLMResponse,
)
from app.llm_gateway.public import LLMClientError
from app.llm_output.schemas import StructuredReply
from app.lorebook.matcher import LorebookMatcher
from app.memory.retriever import MemoryRetriever
from app.prompting.assembler import PromptAssembler

class CharacterRuntimeService:
    """串联角色状态解析、提示词组装、LLM 调用和严格输出校验。"""

    def __init__(
        self,
        *,
        llm_client: LLMClient,
        prompt_assembler: PromptAssembler | None = None,
        state_resolver: RuntimeStateResolver | None = None,
        intent_classifier: IntentClassifier | None = None,
        context_planner: ContextPlanner | None = None,
        memory_retriever: MemoryRetriever | None = None,
        lorebook_matcher: LorebookMatcher | None = None,
    ) -> None:
        """注入 LLM Client 和 runtime 所需的可替换业务组件。"""
        if not callable(getattr(llm_client, "complete_structured", None)):
            raise ValidationError(
                "Runtime LLM client must support structured output",
                code="STRUCTURED_LLM_CLIENT_REQUIRED",
            )
        self._llm_client = llm_client
        self._prompt_assembler = prompt_assembler or PromptAssembler()
        self._state_resolver = state_resolver or RuntimeStateResolver()
        self._intent_classifier = intent_classifier or IntentClassifier()
        self._context_planner = context_planner or ContextPlanner()
        self._memory_retriever = memory_retriever or MemoryRetriever()
        self._lorebook_matcher = lorebook_matcher or LorebookMatcher()

    async def reply(
        self,
        batch: PendingMessageBatch,
        *,
        character_context: CharacterReplyContext | None = None,
        history_messages: list[ConversationHistoryItem] | None = None,
        db: AsyncSession | None = None,
    ) -> RuntimeReplyResult:
        """把消息批次转换为角色回复结果，是聊天和主动消息共用的 runtime 主入口。"""
        runtime_state = self._state_resolver.resolve(
            batch=batch,
            character_context=character_context,
            history_messages=history_messages or [],
        )
        intent = self._intent_classifier.classify(runtime_state)
        if db is not None and intent.needs_memory:
            memory_result = await self._memory_retriever.retrieve(
                db,
                state=runtime_state,
                intent=intent,
            )
            runtime_state.retrieved_memories = memory_result.memories
            runtime_state.conversation_summary = memory_result.conversation_summary

        if db is not None and intent.needs_lorebook:
            runtime_state.triggered_lorebook_entries = await self._lorebook_matcher.match(
                db,
                state=runtime_state,
            )

        context_plan = self._context_planner.plan(state=runtime_state, intent=intent)
        prompt_assembly = self._prompt_assembler.assemble(context_plan=context_plan)
        structured_result = await self._invoke_structured_reply(
            messages=prompt_assembly.messages,
            batch=batch,
        )
        _apply_response_model_name(prompt_assembly.report, structured_result.response_metadata)
        return RuntimeReplyResult(
            raw_output_text=structured_result.raw_text,
            visible_text=structured_result.reply.visible_text,
            emotion=structured_result.reply.emotion,
            parsed_json=structured_result.payload,
            prompt_report=prompt_assembly.report,
            response_type=structured_result.response_type,
            response_metadata=structured_result.response_metadata,
            additional_kwargs=structured_result.additional_kwargs,
        )

    async def _invoke_structured_reply(
        self,
        *,
        messages: list[LLMMessage],
        batch: PendingMessageBatch,
    ) -> _StructuredRuntimeResult:
        """调用项目 LLM Client，并转换为角色运行时结果。"""
        try:
            structured_response = await self._llm_client.complete_structured(
                messages,
                schema=StructuredReply,
                context=LLMCallContext(purpose="character_runtime"),
            )
        except LLMClientError:
            raise
        except Exception as exc:
            raise ValidationError(
                "Structured runtime LLM invocation failed",
                code="STRUCTURED_LLM_INVOCATION_FAILED",
            ) from exc

        structured_reply = _structured_reply_from_payload(structured_response.parsed)
        payload = cast(dict[str, RuntimeJSON], structured_reply.model_dump(mode="json"))
        raw_text = _structured_raw_text(structured_response.raw_content)
        response_debug = _response_debug_info(structured_response)
        return _StructuredRuntimeResult(
            raw_text=raw_text,
            payload=payload,
            reply=structured_reply,
            response_type=response_debug.response_type,
            response_metadata=response_debug.response_metadata,
            additional_kwargs=response_debug.additional_kwargs,
        )


@dataclass(slots=True)
class _StructuredRuntimeResult:
    raw_text: str
    payload: dict[str, RuntimeJSON]
    reply: StructuredReply
    response_type: str | None
    response_metadata: dict[str, RuntimeJSON]
    additional_kwargs: dict[str, RuntimeJSON]


@dataclass(slots=True)
class _ResponseDebugInfo:
    response_type: str | None
    response_metadata: dict[str, RuntimeJSON]
    additional_kwargs: dict[str, RuntimeJSON]


def _structured_reply_from_payload(response: object | None) -> StructuredReply:
    """把模型 parsed payload 严格转换为 StructuredReply，并清理可见文本首尾空白。"""
    if response is None:
        raise ValidationError(
            "Structured runtime LLM payload is empty",
            code="STRUCTURED_LLM_PAYLOAD_INVALID",
        )

    try:
        if isinstance(response, StructuredReply):
            reply = response
        elif isinstance(response, BaseModel):
            reply = StructuredReply.model_validate(response.model_dump(mode="json"))
        elif isinstance(response, Mapping):
            reply = StructuredReply.model_validate(dict(response))
        else:
            raise ValidationError(
                "Structured runtime LLM payload must match StructuredReply",
                code="STRUCTURED_LLM_PAYLOAD_INVALID",
                details={"payload_type": type(response).__name__},
            )
    except PydanticValidationError as exc:
        raise ValidationError(
            "Structured runtime LLM payload must match StructuredReply",
            code="STRUCTURED_LLM_PAYLOAD_INVALID",
            details=exc.errors(include_url=False),
        ) from exc

    visible_text = reply.visible_text.strip()
    if not visible_text:
        raise ValidationError(
            "LLM visible_text cannot be empty",
            code="LLM_OUTPUT_EMPTY_VISIBLE_TEXT",
        )
    return reply.model_copy(update={"visible_text": visible_text})


def _structured_raw_text(raw_text: str) -> str:
    """校验 Gateway 返回的规范化原始文本。"""
    if not raw_text.strip():
        raise ValidationError(
            "Structured runtime LLM raw response content is empty",
            code="STRUCTURED_LLM_RAW_RESPONSE_EMPTY",
        )
    return raw_text


def _response_debug_info(
    response: StructuredLLMResponse[StructuredReply],
) -> _ResponseDebugInfo:
    """映射规范化响应到现有 LLM Debug 字段。"""
    metadata = _jsonable_mapping(response.metadata, "metadata")
    response_metadata = _jsonable_mapping(
        metadata.get("response_metadata"),
        "response_metadata",
    )
    additional_kwargs = _jsonable_mapping(
        metadata.get("additional_kwargs"),
        "additional_kwargs",
    )
    usage_metadata = _jsonable_mapping(
        metadata.get("usage_metadata"),
        "usage_metadata",
    )

    if response.model and "model_name" not in response_metadata:
        response_metadata["model_name"] = response.model
    if response.response_id and "response_id" not in response_metadata:
        response_metadata["response_id"] = response.response_id
    if response.finish_reason and "finish_reason" not in response_metadata:
        response_metadata["finish_reason"] = response.finish_reason
    if not usage_metadata and response.usage is not None:
        usage_metadata = {
            key: value
            for key, value in (
                ("input_tokens", response.usage.input_tokens),
                ("output_tokens", response.usage.output_tokens),
                ("total_tokens", response.usage.total_tokens),
                ("reasoning_tokens", response.usage.reasoning_tokens),
                ("prompt_cache_hit_tokens", response.usage.prompt_cache_hit_tokens),
                ("prompt_cache_miss_tokens", response.usage.prompt_cache_miss_tokens),
            )
            if value is not None
        }
    if response.reasoning_content and "reasoning_content" not in additional_kwargs:
        additional_kwargs["reasoning_content"] = response.reasoning_content

    if usage_metadata and "usage_metadata" not in response_metadata:
        response_metadata = {**response_metadata, "usage_metadata": usage_metadata}

    response_type_value = metadata.get("response_type")
    return _ResponseDebugInfo(
        response_type=(
            response_type_value
            if isinstance(response_type_value, str) and response_type_value.strip()
            else None
        ),
        response_metadata=response_metadata,
        additional_kwargs=additional_kwargs,
    )


def _apply_response_model_name(
    report: PromptAssemblyReport,
    response_metadata: dict[str, RuntimeJSON],
) -> None:
    """把响应元数据中的模型名回填到本轮提示词组装报告。"""
    model_name = _extract_model_name(response_metadata)
    if model_name:
        report.model_name = model_name


def _extract_model_name(response_metadata: dict[str, RuntimeJSON]) -> str | None:
    """从响应元数据中读取非空模型名。"""
    value = response_metadata.get("model_name")
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def _jsonable_mapping(value: object, field_name: str) -> dict[str, RuntimeJSON]:
    """把响应元数据 mapping 转成可 JSON 序列化的严格字典。"""
    if value is None:
        return {}
    if not isinstance(value, Mapping):
        raise ValidationError(
            f"LLM {field_name} must be a mapping",
            code="LLM_RESPONSE_METADATA_INVALID",
        )
    converted = _jsonable(value)
    return cast(dict[str, RuntimeJSON], converted)


def _jsonable(value: object) -> RuntimeJSON:
    """递归转换 LLM 响应元数据，拒绝不可 JSON 化或非有限数字。"""
    if value is None or isinstance(value, str | bool | int):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValidationError(
                "LLM response metadata numbers must be finite",
                code="LLM_RESPONSE_METADATA_INVALID",
            )
        return value
    if isinstance(value, BaseModel):
        return _jsonable(value.model_dump(mode="json"))
    if isinstance(value, Mapping):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_jsonable(item) for item in value]
    raise ValidationError(
        f"LLM response metadata contains unsupported value type: {type(value).__name__}",
        code="LLM_RESPONSE_METADATA_INVALID",
    )
