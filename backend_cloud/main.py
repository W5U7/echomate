from contextlib import AsyncExitStack, asynccontextmanager
import logging

import uvicorn
from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from redis.asyncio import from_url as redis_from_url
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException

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
from app.db.database import engine
from app.db.migrations import prepare_database
from app.llm_gateway.public import build_llm_runtime
from app.llm_settings.routing import build_user_llm_route_hooks
from app.live2d_proactive.public import live2d_proactive_executor
from app.memory.capture_dispatcher import MemoryCaptureDispatcher
from app.memory.capture_service import MemoryCaptureService
from app.memory.llm_extractor import MemoryLLMExtractor
from app.message.public import (
    ConversationHistoryCompressor,
    MessageProcessor,
    MessageSender,
    SSEEventPublisher,
    SummaryRunner,
)
from app.services.chat_flow_service import chat_flow_service
from app.services.screen_proactive_observe_service import proactive_observe_executor


logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app: FastAPI):
    llm_runtime = build_llm_runtime()
    if hasattr(llm_runtime, "set_user_hooks"):
        llm_runtime.set_user_hooks(build_user_llm_route_hooks())
    runtime_service = CharacterRuntimeService(llm_client=llm_runtime.client)
    processor = MessageProcessor(runtime_service=runtime_service)
    memory_capture_dispatcher = MemoryCaptureDispatcher(
        capture_service=MemoryCaptureService(
            llm_extractor=MemoryLLMExtractor(llm_client=llm_runtime.client)
        )
    )
    observe_redis_client = redis_from_url(settings.REDIS_URL, decode_responses=True)
    observe_publisher = SSEEventPublisher(redis_client=observe_redis_client)
    shared_proactive_sender = MessageSender(observe_publisher)
    live2d_history_compressor = ConversationHistoryCompressor(
        summary_runner=SummaryRunner(llm=llm_runtime.client)
    )
    live2d_proactive_executor.configure(
        processor=processor,
        message_sender=shared_proactive_sender,
        history_compressor=live2d_history_compressor,
    )
    proactive_observe_executor.configure(
        runtime_service=runtime_service,
        message_sender=shared_proactive_sender,
        history_compressor=live2d_history_compressor,
        memory_capture_dispatcher=memory_capture_dispatcher,
        redis_client=observe_redis_client,
    )
    get_upload_root().mkdir(parents=True, exist_ok=True)
    await prepare_database(auto_upgrade=settings.ENV == "development")
    async with AsyncExitStack() as stack:
        stack.push_async_callback(engine.dispose)
        await llm_runtime.startup()
        stack.push_async_callback(llm_runtime.shutdown)
        await chat_flow_service.startup()
        stack.push_async_callback(chat_flow_service.shutdown)
        stack.push_async_callback(observe_redis_client.aclose)
        stack.push_async_callback(observe_publisher.shutdown)
        stack.push_async_callback(memory_capture_dispatcher.shutdown)
        await proactive_observe_executor.startup()
        stack.push_async_callback(proactive_observe_executor.shutdown)
        stack.push_async_callback(live2d_proactive_executor.shutdown)
        yield


def _api_docs_kwargs(env: str) -> dict[str, str | None]:
    if env == "production":
        return {"docs_url": None, "redoc_url": None, "openapi_url": None}
    return {"docs_url": "/docs", "redoc_url": "/redoc", "openapi_url": "/openapi.json"}


app = FastAPI(title="Chat", lifespan=lifespan, **_api_docs_kwargs(settings.ENV))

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


@app.exception_handler(RequestValidationError)
async def handle_request_validation_error(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    trace_id = getattr(request.state, "trace_id", None) or normalize_trace_id(None)
    errors = jsonable_encoder(
        exc.errors(),
        custom_encoder={
            BaseException: str,
            bytes: lambda value: value.decode("utf-8", errors="replace"),
            UploadFile: lambda value: value.filename or "<upload>",
        },
    )
    message = "请求参数格式不正确"
    if errors:
        first_msg = errors[0].get("msg")
        if isinstance(first_msg, str) and first_msg.strip():
            message = first_msg.strip()
    return JSONResponse(
        status_code=422,
        content=error_response(
            message,
            code="VALIDATION_ERROR",
            details=errors,
            trace_id=trace_id,
        ),
    )


@app.exception_handler(StarletteHTTPException)
async def handle_http_exception(
    request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    trace_id = getattr(request.state, "trace_id", None) or normalize_trace_id(None)
    detail = exc.detail if isinstance(exc.detail, str) and exc.detail.strip() else "请求失败"
    return JSONResponse(
        status_code=exc.status_code,
        content=error_response(
            detail,
            code=f"HTTP_{exc.status_code}",
            details=None if isinstance(exc.detail, str) else exc.detail,
            trace_id=trace_id,
        ),
        headers=exc.headers,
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
