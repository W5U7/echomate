"""屏幕图片 CPU 工作的轻量异步卸载与并发限制。"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import threading
from typing import ParamSpec, TypeVar
from weakref import WeakKeyDictionary


SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY = 2

_P = ParamSpec("_P")
_R = TypeVar("_R")
_LOOP_SEMAPHORES: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = (
    WeakKeyDictionary()
)


def _get_semaphore(loop: asyncio.AbstractEventLoop) -> asyncio.Semaphore:
    semaphore = _LOOP_SEMAPHORES.get(loop)
    if semaphore is None:
        semaphore = asyncio.Semaphore(SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY)
        _LOOP_SEMAPHORES[loop] = semaphore
    return semaphore


async def run_screen_observation_image_task(
    function: Callable[_P, _R],
    /,
    *args: _P.args,
    **kwargs: _P.kwargs,
) -> _R:
    """使用 asyncio.Semaphore + asyncio.to_thread 限制并发图片编解码。"""
    loop = asyncio.get_running_loop()
    semaphore = _get_semaphore(loop)
    await semaphore.acquire()
    state_lock = threading.Lock()
    state = "pending"

    def _run_in_thread() -> _R:
        nonlocal state
        with state_lock:
            if state == "cancelled":
                raise asyncio.CancelledError
            state = "running"
        try:
            return function(*args, **kwargs)
        finally:
            try:
                loop.call_soon_threadsafe(semaphore.release)
            except RuntimeError:
                pass

    try:
        return await asyncio.to_thread(_run_in_thread)
    except asyncio.CancelledError:
        with state_lock:
            if state == "pending":
                state = "cancelled"
                semaphore.release()
        raise
    except BaseException:
        with state_lock:
            if state == "pending":
                state = "cancelled"
                semaphore.release()
        raise


__all__ = [
    "SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY",
    "run_screen_observation_image_task",
]
