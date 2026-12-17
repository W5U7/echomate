from contextlib import asynccontextmanager
import logging

import uvicorn
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.middleware.screen_observation_upload_limit import (
    ScreenObservationUploadBodyLimitMiddleware,
)
from app.api.middleware.unhandled_exception import UnhandledHttpExceptionMiddleware
from app.api.response import error_response, reset_response_trace_id, set_response_trace_id
from app.api.v1 import api_router
from app.character_runtime.service import CharacterRuntimeService
from app.core.config import settings
from app.core.errors import AppError
from app.core.storage_paths import get_upload_root
from app.core.trace_ids import normalize_trace_id
from app.db.migrations import prepare_database
from app.llm_gateway.public import build_llm_runtime
from app.live2d_proactive.worker.proactive_worker import ProactiveWorker
from app.memory.capture_dispatcher import MemoryCaptureDispatcher
from app.memory.capture_service import MemoryCaptureService
from app.memory.llm_extractor import MemoryLLMExtractor
from app.message.public import MessageProcessor, MessageSender, SSEEventPublisher
from app.services.chat_flow_service import chat_flow_service
from app.services.screen_proactive_observe_service import proactive_observe_executor


logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app: FastAPI):
    llm_runtime = build_llm_runtime()
    runtime_service = CharacterRuntimeService(llm_client=llm_runtime.client)
    processor = MessageProcessor(runtime_service=runtime_service)
    memory_capture_dispatcher = MemoryCaptureDispatcher(
        capture_service=MemoryCaptureService(
            llm_extractor=MemoryLLMExtractor(llm_client=llm_runtime.client)
        )
    )
    proactive_worker = ProactiveWorker(
        processor=processor,
        memory_capture_dispatcher=memory_capture_dispatcher,
    )
    observe_publisher = SSEEventPublisher()
    proactive_observe_executor.configure(
        runtime_service=runtime_service,
        message_sender=MessageSender(observe_publisher),
        memory_capture_dispatcher=memory_capture_dispatcher,
    )
    get_upload_root().mkdir(parents=True, exist_ok=True)
    await prepare_database(auto_upgrade=settings.ENV == "development")
    await llm_runtime.startup()
    try:
        await chat_flow_service.startup()
        await proactive_observe_executor.startup()
        await proactive_worker.startup()
        yield
    finally:
        try:
            await proactive_worker.shutdown()
        finally:
            try:
                await proactive_observe_executor.shutdown()
            finally:
                try:
                    await observe_publisher.shutdown()
                finally:
                    try:
                        await chat_flow_service.shutdown()
                    finally:
                        await llm_runtime.shutdown()


app = FastAPI(title="Chat", lifespan=lifespan)

app.add_middleware(ScreenObservationUploadBodyLimitMiddleware)
app.add_middleware(UnhandledHttpExceptionMiddleware)
app.add_middleware(
    CORSMiddleware,
    **settings.cors_middleware_kwargs(),
)


app.include_router(api_router, prefix="/api")
app.mount("/uploads", StaticFiles(directory=str(get_upload_root()), check_dir=False), name="uploads")


@app.middleware("http")
async def attach_trace_id(request: Request, call_next):
    trace_id = _request_trace_id(request)
    request.state.trace_id = trace_id
    token = set_response_trace_id(trace_id)
    try:
        response = await call_next(request)
    finally:
        reset_response_trace_id(token)
    response.headers["X-Trace-Id"] = trace_id
    return response


def _request_trace_id(request: Request) -> str:
    return normalize_trace_id(request.headers.get("X-Trace-Id"))


@app.exception_handler(AppError)
async def handle_app_error(request: Request, exc: AppError) -> JSONResponse:
    trace_id = getattr(request.state, "trace_id", None) or normalize_trace_id(None)
    return JSONResponse(
        status_code=exc.status_code,
        content=error_response(
            exc.message,
            code=exc.code,
            details=exc.details,
            trace_id=trace_id,
        ),
    )


@app.exception_handler(Exception)
async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    trace_id = getattr(request.state, "trace_id", None) or normalize_trace_id(None)
    logger.exception("Unhandled error [%s] %s %s", trace_id, request.method, request.url.path, exc_info=exc)
    return JSONResponse(
        status_code=500,
        content=error_response(
            "Internal server error",
            code="INTERNAL_SERVER_ERROR",
            trace_id=trace_id,
        ),
    )

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
