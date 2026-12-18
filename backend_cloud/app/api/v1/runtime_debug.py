"""Prompt assembly and LLM output Debug API endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import TypeAdapter
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.api.v1._debug_access import _ensure_debug_enabled
from app.api.v1._debug_serialization import _isoformat, _normalize_mapping
from app.core.errors import NotFoundError
from app.crud.character import assert_character_owned
from app.db.database import get_async_db
from app.models.auth import User
from app.models.debug import LLMRawOutput, PromptAssemblyReportRecord
from app.models.enums import ConversationChannel
from app.runtime_observability.public import (
    get_llm_raw_output_by_trace_id,
    get_prompt_assembly_report_by_trace_id,
    list_prompt_assembly_reports,
)
from app.schemas.common import ApiSuccessResponse
from app.schemas.debug_model import (
    IncludedLorebookRefResponse,
    IncludedMemoryRefResponse,
    IncludedPromptBlockResponse,
    LLMRawOutputResponse,
    LLMTokenUsageResponse,
    PromptAssemblyReportResponse,
    PromptMessageResponse,
)


router = APIRouter()

_PROMPT_MESSAGES_ADAPTER = TypeAdapter(list[PromptMessageResponse])
_PROMPT_BLOCKS_ADAPTER = TypeAdapter(list[IncludedPromptBlockResponse])
_MEMORY_REFS_ADAPTER = TypeAdapter(list[IncludedMemoryRefResponse])
_LOREBOOK_REFS_ADAPTER = TypeAdapter(list[IncludedLorebookRefResponse])


@router.get(
    "/characters/{character_id}/prompt-reports",
    response_model=ApiSuccessResponse[list[PromptAssemblyReportResponse]],
    summary="查询角色最近 Prompt 调试报告",
)
async def list_character_prompt_reports(
    character_id: int,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    channel: ConversationChannel = ConversationChannel.CHAT,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """查询指定角色最近的 Prompt 组装调试报告。"""
    _ensure_debug_enabled()
    await assert_character_owned(db=db, user_id=current_user.id, character_id=character_id)
    reports = await list_prompt_assembly_reports(
        db,
        user_id=current_user.id,
        character_id=character_id,
        limit=limit,
        channel=channel,
    )
    return success_response(
        [_serialize_prompt_report(report).model_dump(mode="json") for report in reports]
    )


@router.get(
    "/prompts/{trace_id}",
    response_model=ApiSuccessResponse[PromptAssemblyReportResponse],
    summary="按 trace_id 查询 Prompt 组装报告",
)
async def get_prompt_report(
    trace_id: str,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """按 trace_id 查询单次 Prompt 组装调试报告。"""
    _ensure_debug_enabled()
    report = await get_prompt_assembly_report_by_trace_id(
        db,
        trace_id=trace_id,
        user_id=current_user.id,
    )
    if report is None:
        raise NotFoundError("Prompt report not found", code="PROMPT_REPORT_NOT_FOUND")
    return success_response(_serialize_prompt_report(report).model_dump(mode="json"))


@router.get(
    "/llm-outputs/{trace_id}",
    response_model=ApiSuccessResponse[LLMRawOutputResponse],
    summary="按 trace_id 查询 LLM 原始输出",
)
async def get_llm_output(
    trace_id: str,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """按 trace_id 查询单次 LLM 原始输出记录。"""
    _ensure_debug_enabled()
    output = await get_llm_raw_output_by_trace_id(
        db,
        trace_id=trace_id,
        user_id=current_user.id,
    )
    if output is None:
        raise NotFoundError("LLM output not found", code="LLM_OUTPUT_NOT_FOUND")
    return success_response(_serialize_llm_output(output).model_dump(mode="json"))


def _serialize_prompt_report(
    report: PromptAssemblyReportRecord,
) -> PromptAssemblyReportResponse:
    """序列化 Prompt 组装调试报告。"""
    return PromptAssemblyReportResponse.model_validate(
        {
            "id": report.id,
            "trace_id": report.trace_id,
            "user_id": report.user_id,
            "character_id": report.character_id,
            "conversation_id": report.conversation_id,
            "input_message_id": report.input_message_id,
            "model_name": report.model_name,
            "total_input_tokens": report.total_input_tokens,
            "total_output_tokens": report.total_output_tokens,
            "prompt_messages": _PROMPT_MESSAGES_ADAPTER.validate_python(
                report.prompt_messages,
                strict=True,
            ),
            "included_blocks": _PROMPT_BLOCKS_ADAPTER.validate_python(
                report.included_blocks,
                strict=True,
            ),
            "included_memory_refs": _MEMORY_REFS_ADAPTER.validate_python(
                report.included_memory_ids,
                strict=True,
            ),
            "included_lorebook_refs": _LOREBOOK_REFS_ADAPTER.validate_python(
                report.included_lorebook_refs,
                strict=True,
            ),
            "recent_history_count": report.recent_history_count,
            "created_at": _isoformat(report.created_at),
        }
    )


def _serialize_llm_output(output: LLMRawOutput) -> LLMRawOutputResponse:
    """序列化 LLM 原始输出和 token 用量信息。"""
    raw_response_metadata = _normalize_mapping(output.response_metadata)
    response_metadata = _without_keys(
        raw_response_metadata,
        {"token_usage", "usage_metadata"},
    )
    usage_metadata = _normalize_mapping(raw_response_metadata.get("usage_metadata"))
    additional_kwargs = _normalize_mapping(output.additional_kwargs)
    token_usage = _normalize_token_usage(raw_response_metadata)
    reasoning_content = _extract_reasoning_content(additional_kwargs)
    return LLMRawOutputResponse.model_validate(
        {
            "id": output.id,
            "trace_id": output.trace_id,
            "user_id": output.user_id,
            "character_id": output.character_id,
            "conversation_id": output.conversation_id,
            "raw_text": output.raw_text,
            "parsed_json": output.parsed_json,
            "visible_text": output.visible_text,
            "response_type": output.response_type,
            "response_metadata": response_metadata,
            "additional_kwargs": additional_kwargs,
            "usage_metadata": usage_metadata,
            "token_usage": token_usage,
            "reasoning_content": reasoning_content,
            "created_at": _isoformat(output.created_at),
        }
    )


def _without_keys(
    value: dict[str, object],
    keys: set[str],
) -> dict[str, object]:
    """返回移除指定键后的字典副本。"""
    return {key: item for key, item in value.items() if key not in keys}


def _normalize_token_usage(
    response_metadata: dict[str, object],
) -> LLMTokenUsageResponse | None:
    """从模型响应 metadata 中提取 token 用量（兼容 token_usage 与 usage_metadata）。"""
    raw = response_metadata.get("token_usage")
    if not isinstance(raw, dict) or not raw:
        raw = response_metadata.get("usage_metadata")
    if not isinstance(raw, dict) or not raw:
        return None

    completion_details = raw.get("completion_tokens_details")
    input_tokens = _read_first_int(raw, ("prompt_tokens", "input_tokens"))
    output_tokens = _read_first_int(raw, ("completion_tokens", "output_tokens"))
    total_tokens = _read_first_int(raw, ("total_tokens",))
    reasoning_tokens = _read_int(completion_details, "reasoning_tokens")
    if reasoning_tokens is None:
        reasoning_tokens = _read_int(raw, "reasoning_tokens")

    return LLMTokenUsageResponse(
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        total_tokens=total_tokens,
        reasoning_tokens=reasoning_tokens,
        raw=dict(raw),
    )


def _read_first_int(value: dict[str, object], keys: tuple[str, ...]) -> int | None:
    for key in keys:
        parsed = _read_int(value, key)
        if parsed is not None:
            return parsed
    return None


def _read_int(value: object, key: str) -> int | None:
    """从字典字段中读取整数值。"""
    if not isinstance(value, dict):
        return None
    raw = value.get(key)
    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return raw
    if isinstance(raw, float):
        return int(raw)
    if isinstance(raw, str) and raw.strip().isdigit():
        return int(raw.strip())
    return None


def _extract_reasoning_content(
    additional_kwargs: dict[str, object],
) -> str | None:
    """读取模型附加字段中的推理内容。"""
    value = additional_kwargs.get("reasoning_content")
    return value.strip() if isinstance(value, str) and value.strip() else None
