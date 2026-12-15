"""图片任务线程卸载与全局并发上限合同。"""

from __future__ import annotations

import asyncio
import threading

import pytest

from app.screen_observation.application.image_processing import (
    SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY,
    run_screen_observation_image_task,
)


@pytest.mark.asyncio
async def test_image_task_runs_outside_the_event_loop_thread() -> None:
    event_loop_thread_id = threading.get_ident()

    worker_thread_id = await run_screen_observation_image_task(threading.get_ident)

    assert worker_thread_id != event_loop_thread_id


@pytest.mark.asyncio
async def test_image_tasks_never_exceed_the_global_concurrency_limit() -> None:
    assert SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY == 2
    release_workers = threading.Event()
    two_workers_started = threading.Event()
    state_lock = threading.Lock()
    active_workers = 0
    peak_workers = 0

    def blocking_image_task(index: int) -> int:
        nonlocal active_workers, peak_workers
        with state_lock:
            active_workers += 1
            peak_workers = max(peak_workers, active_workers)
            if active_workers == SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY:
                two_workers_started.set()
        try:
            assert release_workers.wait(timeout=5), "test did not release image workers"
            return index
        finally:
            with state_lock:
                active_workers -= 1

    tasks = [
        asyncio.create_task(run_screen_observation_image_task(blocking_image_task, index))
        for index in range(6)
    ]
    try:
        async def wait_until_two_workers_start() -> None:
            while not two_workers_started.is_set():
                await asyncio.sleep(0.005)

        await asyncio.wait_for(wait_until_two_workers_start(), timeout=2)
        await asyncio.sleep(0.05)
        assert peak_workers == SCREEN_OBSERVATION_IMAGE_TASK_CONCURRENCY
    finally:
        release_workers.set()

    assert await asyncio.gather(*tasks) == list(range(6))
    assert peak_workers <= 2
    assert active_workers == 0


@pytest.mark.asyncio
async def test_cancelling_callers_does_not_release_running_worker_permits() -> None:
    release_first_workers = threading.Event()
    first_workers_started = threading.Event()
    replacement_started = threading.Event()
    state_lock = threading.Lock()
    active_workers = 0
    peak_workers = 0

    def blocking_image_task(kind: str) -> str:
        nonlocal active_workers, peak_workers
        with state_lock:
            active_workers += 1
            peak_workers = max(peak_workers, active_workers)
            if kind == "first" and active_workers == 2:
                first_workers_started.set()
            if kind == "replacement":
                replacement_started.set()
        try:
            if kind == "first":
                assert release_first_workers.wait(timeout=5)
            return kind
        finally:
            with state_lock:
                active_workers -= 1

    first = [
        asyncio.create_task(run_screen_observation_image_task(blocking_image_task, "first"))
        for _ in range(2)
    ]

    async def wait_for_thread_event(event: threading.Event) -> None:
        while not event.is_set():
            await asyncio.sleep(0.005)

    await asyncio.wait_for(wait_for_thread_event(first_workers_started), timeout=2)
    for task in first:
        task.cancel()

    replacements = [
        asyncio.create_task(
            run_screen_observation_image_task(blocking_image_task, "replacement")
        )
        for _ in range(2)
    ]
    await asyncio.sleep(0.05)
    assert replacement_started.is_set() is False
    assert peak_workers == 2

    release_first_workers.set()
    cancelled_results = await asyncio.gather(*first, return_exceptions=True)
    assert all(isinstance(result, asyncio.CancelledError) for result in cancelled_results)
    assert await asyncio.gather(*replacements) == ["replacement", "replacement"]
    assert peak_workers == 2
    assert active_workers == 0
