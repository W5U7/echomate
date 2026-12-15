"""屏幕图片 CPU/IO 工作的统一异步卸载与并发上限。"""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Callable
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import partial
from typing import ParamSpec, TypeVar


SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY = 2

_P = ParamSpec("_P")
_R = TypeVar("_R")
_IMAGE_TASK_EXECUTOR = ThreadPoolExecutor(
    max_workers=SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY,
    thread_name_prefix="screen-observation-image",
)


@dataclass(slots=True)
class _ImageTaskWaiter:
    loop: asyncio.AbstractEventLoop
    future: asyncio.Future[None]
    granted: bool = False
    cancelled: bool = False


class _ImageTaskLimiter:
    """跨事件循环的进程级许可器，许可随真实 worker 生命周期释放。"""

    def __init__(self, limit: int) -> None:
        self._limit = limit
        self._in_flight = 0
        self._lock = threading.Lock()
        self._waiters: deque[_ImageTaskWaiter] = deque()

    async def acquire(self) -> None:
        loop = asyncio.get_running_loop()
        with self._lock:
            if self._in_flight < self._limit:
                self._in_flight += 1
                return
            waiter = _ImageTaskWaiter(loop=loop, future=loop.create_future())
            self._waiters.append(waiter)

        try:
            await asyncio.shield(waiter.future)
        except asyncio.CancelledError:
            release_granted_permit = False
            with self._lock:
                waiter.cancelled = True
                if waiter.granted:
                    release_granted_permit = True
                else:
                    try:
                        self._waiters.remove(waiter)
                    except ValueError:
                        # release() 已经取出该 waiter，随后会通过 granted 分支归还。
                        release_granted_permit = waiter.granted
            if not waiter.future.done():
                waiter.future.cancel()
            if release_granted_permit:
                self.release()
            raise

    def release(self) -> None:
        selected: _ImageTaskWaiter | None = None
        with self._lock:
            while self._waiters:
                candidate = self._waiters.popleft()
                if (
                    candidate.cancelled
                    or candidate.future.cancelled()
                    or candidate.loop.is_closed()
                ):
                    continue
                candidate.granted = True
                selected = candidate
                break
            if selected is None:
                if self._in_flight <= 0:
                    raise RuntimeError("screen observation image task permit underflow")
                self._in_flight -= 1
                return

        try:
            selected.loop.call_soon_threadsafe(self._finish_waiter, selected)
        except RuntimeError:
            selected.cancelled = True
            self.release()

    @staticmethod
    def _finish_waiter(waiter: _ImageTaskWaiter) -> None:
        if not waiter.future.done():
            waiter.future.set_result(None)


_IMAGE_TASK_LIMITER = _ImageTaskLimiter(SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY)


async def run_screen_observation_image_task(
    function: Callable[_P, _R],
    /,
    *args: _P.args,
    **kwargs: _P.kwargs,
) -> _R:
    """把图片读取、解码或编码放入专用线程池，并限制实际并发峰值。

    专用执行器的 worker 上限不随调用协程取消而提前释放；已经开始的 Pillow
    解码会继续占用原 worker，避免取消风暴突破内存密集任务的并发限制。
    """

    await _IMAGE_TASK_LIMITER.acquire()
    try:
        worker = _IMAGE_TASK_EXECUTOR.submit(partial(function, *args, **kwargs))
    except BaseException:
        _IMAGE_TASK_LIMITER.release()
        raise
    worker.add_done_callback(lambda _: _IMAGE_TASK_LIMITER.release())
    wrapped = asyncio.wrap_future(worker)
    wrapped.add_done_callback(_consume_future_exception)
    try:
        return await asyncio.shield(wrapped)
    except asyncio.CancelledError:
        # Python 线程无法被安全终止；等待真实工作结束后再传播取消，保证调用方
        # 能在确认副作用已经停止后执行补偿，也避免留下脱离请求生命周期的任务。
        while not wrapped.done():
            try:
                await asyncio.shield(wrapped)
            except asyncio.CancelledError:
                continue
            except BaseException:
                break
        raise


def _consume_future_exception(future: asyncio.Future[object]) -> None:
    """调用方取消后仍取走 worker 异常，避免事件循环产生未观察异常告警。"""

    if future.cancelled():
        return
    future.exception()


__all__ = [
    "SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY",
    "run_screen_observation_image_task",
]
