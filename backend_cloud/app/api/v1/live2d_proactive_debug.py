"""Read-only Debug API for durable Live2D proactive tasks and direct screen observations."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.api.v1._debug_access import _ensure_debug_enabled
from app.api.v1._debug_serialization import _isoformat
from app.api.v1.runtime_debug import _serialize_llm_output, _serialize_prompt_report
from app.api.v1.screen_observation_debug import _serialize_screen_observation_debug_async
from app.core.errors import NotFoundError
from app.crud.character import get_owned_character
from app.db.database import get_async_db
from app.live2d_proactive.public import (
    get_live2d_proactive_debug_task,
    list_live2d_proactive_debug_tasks,
)
from app.models.auth import User
from app.models.debug import LLMRawOutput, PromptAssemblyReportRecord
from app.models.live2d_proactive_task import Live2DProactiveTask
from app.models.screen_observation_debug import ScreenObservationDebugRecord
from app.runtime_observability.public import (
    get_llm_raw_output_by_trace_id,
    get_prompt_assembly_report_by_trace_id,
)
from app.schemas.common import ApiSuccessResponse
from app.schemas.debug_model import (
    Live2DProactiveTaskDebugResponse,
    Live2DProactiveTaskSummaryResponse,
    ScreenObservationDebugResponse,
)
from app.screen_observation.public import (
    get_screen_observation_analysis,
    list_screen_observation_analyses,
)


router = APIRouter()
_DIRECT_OBSERVATION_TASK_PREFIX = "obs_"


@router.get(
    "/characters/{character_id}/live2d-proactive-tasks",
    response_model=ApiSuccessResponse[list[Live2DProactiveTaskSummaryResponse]],
    summary="查询角色最近 Live2D 主动任务",
)
async def list_character_live2d_proactive_tasks(
    character_id: int,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    _ensure_debug_enabled()
    await get_owned_character(db=db, user_id=current_user.id, character_id=character_id)
    tasks = await list_live2d_proactive_debug_tasks(
        db,
        user_id=current_user.id,
        character_id=character_id,
        limit=limit,
    )
    observations = await list_screen_observation_analyses(
        db,
        user_id=current_user.id,
        character_id=character_id,
        limit=limit,
    )
    linked_observation_ids = {
        task.observation_id for task in tasks if getattr(task, "observation_id", None)
    }
    summaries: list[Live2DProactiveTaskSummaryResponse] = [
        _serialize_task_summary(task) for task in tasks
    ]
    for record in observations:
        if record.observation_id in linked_observation_ids:
            continue
        summaries.append(_serialize_direct_observation_summary(record))
    summaries.sort(
        key=lambda item: (item.created_at or "", item.id),
        reverse=True,
    )
    return success_response(
        [item.model_dump(mode="json") for item in summaries[:limit]]
    )


@router.get(
    "/characters/{character_id}/live2d-proactive-tasks/{task_id}",
    response_model=ApiSuccessResponse[Live2DProactiveTaskDebugResponse],
    summary="查询单个 Live2D 主动任务",
)
async def get_character_live2d_proactive_task(
    character_id: int,
    task_id: str,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    _ensure_debug_enabled()
    await get_owned_character(db=db, user_id=current_user.id, character_id=character_id)
    task = await get_live2d_proactive_debug_task(
        db,
        user_id=current_user.id,
        character_id=character_id,
        task_id=task_id,
    )
    if task is None:
        if task_id.startswith(_DIRECT_OBSERVATION_TASK_PREFIX):
            obs_id = task_id[len(_DIRECT_OBSERVATION_TASK_PREFIX) :]
            record = await get_screen_observation_analysis(
                db,
                user_id=current_user.id,
                observation_id=obs_id,
            )
            if record is not None and int(record.character_id) == int(character_id):
                prompt_report = None
                llm_output = None
                if record.trace_id:
                    prompt_report = await get_prompt_assembly_report_by_trace_id(
                        db,
                        trace_id=record.trace_id,
                        user_id=current_user.id,
                    )
                    llm_output = await get_llm_raw_output_by_trace_id(
                        db,
                        trace_id=record.trace_id,
                        user_id=current_user.id,
                    )
                serialized_observation = await _serialize_screen_observation_debug_async(record)
                payload = _serialize_direct_observation_detail(
                    task_id=task_id,
                    record=record,
                    serialized_screen_observation=serialized_observation,
                    prompt_report=prompt_report,
                    llm_output=llm_output,
                )
                return success_response(payload.model_dump(mode="json"))
        raise NotFoundError(
            "Live2D proactive task not found",
            code="LIVE2D_PROACTIVE_TASK_NOT_FOUND",
        )

    screen_observation = (
        await get_screen_observation_analysis(
            db,
            user_id=current_user.id,
            observation_id=task.observation_id,
        )
        if task.observation_id
        else None
    )
    prompt_report = None
    llm_output = None
    if task.trace_id:
        prompt_report = await get_prompt_assembly_report_by_trace_id(
            db,
            trace_id=task.trace_id,
            user_id=current_user.id,
        )
        llm_output = await get_llm_raw_output_by_trace_id(
            db,
            trace_id=task.trace_id,
            user_id=current_user.id,
        )
    serialized_observation = (
        await _serialize_screen_observation_debug_async(screen_observation)
        if screen_observation is not None
        else None
    )
    payload = _serialize_task_detail(
        task=task,
        screen_observation=screen_observation,
        serialized_screen_observation=serialized_observation,
        prompt_report=prompt_report,
        llm_output=llm_output,
    )
    return success_response(payload.model_dump(mode="json"))


def _map_direct_observation_status(status: str) -> str:
    if status == "analyzed":
        return "completed"
    if status == "analyzing":
        return "processing"
    if status == "superseded":
        return "cancelled"
    return status


def _serialize_direct_observation_summary(
    record: ScreenObservationDebugRecord,
) -> Live2DProactiveTaskSummaryResponse:
    mapped_status = _map_direct_observation_status(record.status)
    return Live2DProactiveTaskSummaryResponse.model_validate(
        {
            "id": record.id,
            "task_id": f"{_DIRECT_OBSERVATION_TASK_PREFIX}{record.observation_id}",
            "candidate_id": record.capture_session_id or record.observation_id,
            "user_id": record.user_id,
            "character_id": record.character_id,
            "conversation_id": record.conversation_id,
            "status": mapped_status,
            "source": "proactive_screen_observation",
            "trigger_type": "screen",
            "observation_id": record.observation_id,
            "trace_id": record.trace_id,
            "merge_history_id": None,
            "last_error_type": record.error_code,
            "last_error_message": record.error_message,
            "processing_started_at": _isoformat(record.created_at),
            "completed_at": _isoformat(record.updated_at) if mapped_status == "completed" else None,
            "failed_at": _isoformat(record.updated_at) if mapped_status == "failed" else None,
            "created_at": _isoformat(record.created_at),
            "updated_at": _isoformat(record.updated_at),
        }
    )


def _serialize_direct_observation_detail(
    *,
    task_id: str,
    record: ScreenObservationDebugRecord,
    serialized_screen_observation: ScreenObservationDebugResponse,
    prompt_report: PromptAssemblyReportRecord | None,
    llm_output: LLMRawOutput | None,
) -> Live2DProactiveTaskDebugResponse:
    mapped_status = _map_direct_observation_status(record.status)
    return Live2DProactiveTaskDebugResponse(
        task_id=task_id,
        status=mapped_status,
        updated_at=_isoformat(record.updated_at),
        failed_at=_isoformat(record.updated_at) if mapped_status == "failed" else None,
        last_error_type=record.error_code,
        last_error_message=record.error_message,
        has_screen_observation=True,
        screen_observation=serialized_screen_observation,
        prompt_report=_serialize_prompt_report(prompt_report) if prompt_report else None,
        llm_output=_serialize_llm_output(llm_output) if llm_output else None,
    )


def _serialize_task_summary(
    task: Live2DProactiveTask,
) -> Live2DProactiveTaskSummaryResponse:
    return Live2DProactiveTaskSummaryResponse.model_validate(
        {
            "id": task.id,
            "task_id": task.task_id,
            "candidate_id": task.candidate_id,
            "user_id": task.user_id,
            "character_id": task.character_id,
            "conversation_id": task.conversation_id,
            "status": task.status,
            "source": task.source,
            "trigger_type": task.trigger_type,
            "observation_id": task.observation_id,
            "trace_id": task.trace_id,
            "merge_history_id": task.merge_history_id,
            "last_error_type": task.last_error_type,
            "last_error_message": task.last_error_message,
            "skip_reason": getattr(task, "skip_reason", None),
            "skip_similarity": getattr(task, "skip_similarity", None),
            "skip_matched_merge_history_id": getattr(task, "skip_matched_merge_history_id", None),
            "processing_started_at": _isoformat(task.processing_started_at),
            "completed_at": _isoformat(task.completed_at),
            "failed_at": _isoformat(task.failed_at),
            "created_at": _isoformat(task.created_at),
            "updated_at": _isoformat(task.updated_at),
        }
    )


def _serialize_task_detail(
    *,
    task: Live2DProactiveTask,
    screen_observation: ScreenObservationDebugRecord | None,
    serialized_screen_observation: ScreenObservationDebugResponse | None,
    prompt_report: PromptAssemblyReportRecord | None,
    llm_output: LLMRawOutput | None,
) -> Live2DProactiveTaskDebugResponse:
    return Live2DProactiveTaskDebugResponse(
        task_id=task.task_id,
        status=task.status,
        updated_at=_isoformat(task.updated_at),
        failed_at=_isoformat(task.failed_at),
        last_error_type=task.last_error_type,
        last_error_message=task.last_error_message,
        skip_reason=getattr(task, "skip_reason", None),
        skip_similarity=getattr(task, "skip_similarity", None),
        skip_matched_merge_history_id=getattr(task, "skip_matched_merge_history_id", None),
        has_screen_observation=screen_observation is not None or bool(task.observation_id),
        screen_observation=serialized_screen_observation,
        prompt_report=_serialize_prompt_report(prompt_report) if prompt_report else None,
        llm_output=_serialize_llm_output(llm_output) if llm_output else None,
    )


__all__ = [
    "get_character_live2d_proactive_task",
    "list_character_live2d_proactive_tasks",
    "router",
]
