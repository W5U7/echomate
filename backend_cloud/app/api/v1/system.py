from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from redis.asyncio import from_url as redis_from_url
from sqlalchemy import text

from app.api.response import error_response, success_response
from app.core.config import settings
from app.db.database import engine
from app.schemas.common import ApiSuccessResponse
from app.schemas.system_model import (
    DependencyHealthStatus,
    SystemReadyChecks,
    SystemReadyResponse,
)


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/system")

READY_PROBE_TIMEOUT_SECONDS = 2.0


async def _check_postgres_ready() -> None:
    async with engine.connect() as connection:
        await connection.execute(text("SELECT 1"))


async def _check_redis_ready() -> None:
    client = redis_from_url(
        settings.REDIS_URL,
        decode_responses=True,
        socket_connect_timeout=READY_PROBE_TIMEOUT_SECONDS,
        socket_timeout=READY_PROBE_TIMEOUT_SECONDS,
    )
    try:
        pong = await client.ping()
        if not pong:
            raise RuntimeError("Redis ping returned falsy response")
    finally:
        await client.aclose()


async def _probe_dependency(name: str, check) -> DependencyHealthStatus:
    try:
        await asyncio.wait_for(check(), timeout=READY_PROBE_TIMEOUT_SECONDS)
        return "ok"
    except Exception as exc:
        logger.warning("Readiness probe failed for %s: %s", name, type(exc).__name__)
        return "error"


@router.get("/ready", response_model=ApiSuccessResponse[SystemReadyResponse], summary="后端启动探活")
async def read_system_ready():
    postgres_status, redis_status = await asyncio.gather(
        _probe_dependency("postgres", _check_postgres_ready),
        _probe_dependency("redis", _check_redis_ready),
    )
    checks = SystemReadyChecks(postgres=postgres_status, redis=redis_status)

    if postgres_status != "ok" or redis_status != "ok":
        return JSONResponse(
            status_code=503,
            content=error_response(
                "后端依赖服务尚未就绪，请检查 PostgreSQL 与 Redis 连接状态",
                code="SERVICE_NOT_READY",
                details={
                    "service": "backend_cloud",
                    "checks": checks.model_dump(),
                },
            ),
        )

    return success_response(
        SystemReadyResponse(
            status="ready",
            service="backend_cloud",
            debug_enabled=settings.ENV != "production",
            checks=checks,
        ).model_dump()
    )
