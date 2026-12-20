from __future__ import annotations

import asyncio
from collections.abc import Callable
from contextlib import suppress
import logging
import signal

from app.character_runtime.service import CharacterRuntimeService
from app.core.config import settings
from app.db.database import engine
from app.db.migrations import prepare_database
from app.llm_gateway.public import build_llm_runtime
from app.llm_settings.routing import build_user_llm_route_hooks
from app.memory.capture_dispatcher import MemoryCaptureDispatcher
from app.memory.capture_service import MemoryCaptureService
from app.memory.llm_extractor import MemoryLLMExtractor
from app.message.processor.history_summary import SummaryRunner
from app.message.processor.history_compressor import ConversationHistoryCompressor
from app.message.processor.processor import MessageProcessor
from app.message.worker.window_worker import MessageWindowWorker


logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


def _install_shutdown_signal_handlers(
    loop: asyncio.AbstractEventLoop,
    on_signal: Callable[[], None],
) -> Callable[[], None]:
    """注册 SIGTERM / SIGINT 信号处理，兼容 Linux 容器与 Windows 本地运行。"""
    signals = [signal.SIGINT]
    if hasattr(signal, "SIGTERM"):
        signals.append(signal.SIGTERM)

    registered_loop_signals: list[int] = []
    previous_handlers: list[tuple[int, object]] = []
    for sig in signals:
        try:
            loop.add_signal_handler(sig, on_signal)
            registered_loop_signals.append(sig)
        except (NotImplementedError, RuntimeError, ValueError):
            try:
                previous = signal.getsignal(sig)
                signal.signal(sig, lambda _signum, _frame: loop.call_soon_threadsafe(on_signal))
                previous_handlers.append((sig, previous))
            except (OSError, RuntimeError, ValueError):
                pass

    def _cleanup() -> None:
        for sig in registered_loop_signals:
            with suppress(NotImplementedError, RuntimeError, ValueError):
                loop.remove_signal_handler(sig)
        for sig, previous in previous_handlers:
            with suppress(OSError, RuntimeError, ValueError):
                signal.signal(sig, previous)  # type: ignore[arg-type]

    return _cleanup


async def main() -> None:
    await prepare_database(auto_upgrade=settings.ENV == "development")
    llm_runtime = build_llm_runtime()
    if hasattr(llm_runtime, "set_user_hooks"):
        llm_runtime.set_user_hooks(build_user_llm_route_hooks())
    worker = MessageWindowWorker(
        processor=MessageProcessor(
            runtime_service=CharacterRuntimeService(llm_client=llm_runtime.client)
        ),
        memory_capture_dispatcher=MemoryCaptureDispatcher(
            capture_service=MemoryCaptureService(
                llm_extractor=MemoryLLMExtractor(llm_client=llm_runtime.client)
            )
        ),
        history_compressor=ConversationHistoryCompressor(
            summary_runner=SummaryRunner(llm=llm_runtime.client)
        ),
    )
    await llm_runtime.startup()
    run_task = asyncio.create_task(worker.run_forever(), name="message-window-worker")

    def _request_shutdown() -> None:
        if not run_task.done():
            logger.info("received shutdown signal; stopping message worker gracefully")
            run_task.cancel()

    cleanup_signals = _install_shutdown_signal_handlers(
        asyncio.get_running_loop(),
        _request_shutdown,
    )
    try:
        try:
            await run_task
        except asyncio.CancelledError:
            if not run_task.cancelled():
                raise
    finally:
        cleanup_signals()
        try:
            await worker.shutdown()
        finally:
            try:
                await llm_runtime.shutdown()
            finally:
                await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
