from __future__ import annotations

import logging

import httpx
import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

import main as backend_main
from app.api.middleware.unhandled_exception import UnhandledHttpExceptionMiddleware
from app.core.config import Settings


CLIENT_ORIGIN = "http://desktop-renderer.test"
UPLOAD_PATH = "/api/aichat/conversations/by-character/3/live2d/proactive-observe"


@pytest.mark.asyncio
async def test_cross_origin_unhandled_upload_error_remains_readable_and_private(
    caplog: pytest.LogCaptureFixture,
) -> None:
    test_app = FastAPI()
    test_app.add_middleware(UnhandledHttpExceptionMiddleware)
    test_app.add_middleware(
        CORSMiddleware,
        allow_origins=[],
        allow_origin_regex=r".*",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @test_app.post(UPLOAD_PATH)
    async def fail_upload() -> None:
        raise RuntimeError("private-window-title C:/private/capture.png")

    caplog.set_level(
        logging.ERROR,
        logger="app.api.middleware.unhandled_exception",
    )
    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://backend.test") as client:
        response = await client.post(
            UPLOAD_PATH,
            headers={
                "Origin": CLIENT_ORIGIN,
                "X-Trace-Id": "trace-cors-500",
            },
        )

    assert response.status_code == 500
    assert response.headers["access-control-allow-origin"] == CLIENT_ORIGIN
    assert response.headers["access-control-allow-credentials"] == "true"
    assert response.headers["x-trace-id"] == "trace-cors-500"
    assert response.json() == {
        "success": False,
        "message": "Internal server error",
        "error": {"code": "INTERNAL_SERVER_ERROR", "details": None},
        "meta": {"trace_id": "trace-cors-500"},
    }

    messages = [record.getMessage() for record in caplog.records]
    assert messages == [
        "screen_observation_upload_http_failed "
        "trace_id=trace-cors-500 stage=request_dispatch exception_type=RuntimeError"
    ]
    assert all(record.exc_info is None for record in caplog.records)
    assert "private-window-title" not in caplog.text
    assert "C:/private/capture.png" not in caplog.text


def test_main_installs_cors_outside_the_unhandled_exception_boundary() -> None:
    middleware = backend_main.app.user_middleware
    cors_index = next(index for index, item in enumerate(middleware) if item.cls is CORSMiddleware)
    boundary_index = next(
        index
        for index, item in enumerate(middleware)
        if item.cls is UnhandledHttpExceptionMiddleware
    )

    assert cors_index < boundary_index
    assert middleware[cors_index].kwargs["allow_origin_regex"] == r".*"
    assert middleware[cors_index].kwargs["allow_credentials"] is True


@pytest.mark.asyncio
async def test_production_unconfigured_cors_denies_cross_origin_headers() -> None:
    prod_settings = Settings(
        _env_file=None,
        ENV="production",
        SECRET_KEY="p" * 32,
        DATABASE_URL="postgresql+asyncpg://localhost/prod",
    )
    prod_app = FastAPI()
    prod_app.add_middleware(UnhandledHttpExceptionMiddleware)
    prod_app.add_middleware(CORSMiddleware, **prod_settings.cors_middleware_kwargs())

    @prod_app.get("/ping")
    async def ping() -> dict[str, bool]:
        return {"ok": True}

    transport = httpx.ASGITransport(app=prod_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://backend.test") as client:
        response = await client.get("/ping", headers={"Origin": "https://evil.example"})
        preflight = await client.options(
            "/ping",
            headers={
                "Origin": "https://evil.example",
                "Access-Control-Request-Method": "GET",
            },
        )

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers
    assert "access-control-allow-credentials" not in response.headers
    assert preflight.status_code == 400
    assert "access-control-allow-origin" not in preflight.headers


@pytest.mark.asyncio
async def test_production_explicit_cors_allowlist_only_allows_configured_origins() -> None:
    prod_settings = Settings(
        _env_file=None,
        ENV="production",
        SECRET_KEY="p" * 32,
        DATABASE_URL="postgresql+asyncpg://localhost/prod",
        CORS_ALLOW_ORIGINS=["https://app.example.com"],
    )
    prod_app = FastAPI()
    prod_app.add_middleware(UnhandledHttpExceptionMiddleware)
    prod_app.add_middleware(CORSMiddleware, **prod_settings.cors_middleware_kwargs())

    @prod_app.get("/ping")
    async def ping() -> dict[str, bool]:
        return {"ok": True}

    transport = httpx.ASGITransport(app=prod_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://backend.test") as client:
        allowed = await client.get("/ping", headers={"Origin": "https://app.example.com"})
        denied = await client.get("/ping", headers={"Origin": "https://evil.example"})
        denied_preflight = await client.options(
            "/ping",
            headers={
                "Origin": "https://evil.example",
                "Access-Control-Request-Method": "GET",
            },
        )

    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == "https://app.example.com"
    assert allowed.headers["access-control-allow-credentials"] == "true"

    assert denied.status_code == 200
    assert "access-control-allow-origin" not in denied.headers
    assert denied_preflight.status_code == 400
    assert "access-control-allow-origin" not in denied_preflight.headers
