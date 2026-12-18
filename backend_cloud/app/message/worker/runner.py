from __future__ import annotations

import asyncio
import logging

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
    try:
        await worker.run_forever()
    finally:
        try:
            await worker.shutdown()
        finally:
            try:
                await llm_runtime.shutdown()
            finally:
                await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
