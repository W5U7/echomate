"""Live2D 主动消息调试面板的只读应用查询。"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.live2d_proactive.infrastructure.task_repository import (
    get_latest_live2d_frequency_task as _get_latest_live2d_frequency_task,
    get_live2d_proactive_task_by_task_id as _get_live2d_proactive_task_by_task_id,
    list_live2d_proactive_tasks as _list_live2d_proactive_tasks,
)
from app.models.live2d_proactive_task import Live2DProactiveTask


async def get_live2d_proactive_debug_task(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    task_id: str,
) -> Live2DProactiveTask | None:
    """按 task_id 查询调试面板中的一条主动任务。"""
    return await _get_live2d_proactive_task_by_task_id(
        db,
        user_id=user_id,
        character_id=character_id,
        task_id=task_id,
    )


async def list_live2d_proactive_debug_tasks(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    limit: int = 20,
) -> list[Live2DProactiveTask]:
    """查询调试面板所需的角色最近主动任务。"""
    return await _list_live2d_proactive_tasks(
        db,
        user_id=user_id,
        character_id=character_id,
        limit=limit,
    )


async def get_latest_live2d_frequency_task(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
) -> Live2DProactiveTask | None:
    """查询角色最近一条参与频率冷却计算的自动主动任务。"""
    return await _get_latest_live2d_frequency_task(
        db,
        user_id=user_id,
        character_id=character_id,
    )


__all__ = (
    "get_latest_live2d_frequency_task",
    "get_live2d_proactive_debug_task",
    "list_live2d_proactive_debug_tasks",
)
