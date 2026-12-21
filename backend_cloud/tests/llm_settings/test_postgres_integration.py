"""Live PostgreSQL integration tests for Module A/B repositories and FastAPI endpoints."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

import asyncpg
import httpx
import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.dependencies import get_current_user
from app.api.v1 import api_router
from app.core.config import settings
from app.db.database import get_async_db, import_models
from app.llm_gateway.contracts import LLMUsage
from app.llm_settings.probe import LLMProbeResult
from app.llm_settings import service as llm_settings_service_module
from app.llm_settings.usage_ledger import UsageLedgerRecorder
from app.models.auth import User


BACKEND_ROOT = Path(__file__).resolve().parents[2]
ALEMBIC_INI = BACKEND_ROOT / "alembic.ini"
POSTGRES_ADMIN_URL_ENV = "POSTGRES_ADMIN_URL"


@pytest.mark.asyncio
async def test_llm_settings_and_usage_endpoints_end_to_end_on_postgresql(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    if not pytestconfig.getoption("--require-postgres"):
        pytest.skip("use --require-postgres to run live PostgreSQL integration test")

    admin_url_value = os.getenv(POSTGRES_ADMIN_URL_ENV)
    if not admin_url_value:
        pytest.fail(f"{POSTGRES_ADMIN_URL_ENV} is required when --require-postgres is enabled")

    admin_url = make_url(admin_url_value)
    db_name = f"echomate_llm_int_{uuid4().hex[:16]}"
    target_url = admin_url.set(database=db_name)

    admin_conn = await asyncpg.connect(
        admin_url.set(drivername="postgresql").render_as_string(hide_password=False)
    )
    try:
        await admin_conn.execute(f'CREATE DATABASE "{db_name}"')

        child_env = dict(os.environ)
        child_env["DATABASE_URL"] = target_url.render_as_string(hide_password=False)
        child_env["ENV"] = "test"
        child_env["SECRET_KEY"] = settings.SECRET_KEY

        res = subprocess.run(
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "upgrade", "head"],
            cwd=BACKEND_ROOT,
            env=child_env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=60,
            check=False,
        )
        assert res.returncode == 0, f"alembic upgrade head failed:\n{res.stderr}"

        import_models()
        engine = create_async_engine(target_url.render_as_string(hide_password=False))
        session_factory = async_sessionmaker(engine, expire_on_commit=False)
        try:
            async with session_factory() as db:
                user = User(
                    account="pg_llm_user",
                    password_hash="hashed-pw",
                    password_reset_question="pet?",
                    password_reset_answer_hash="hashed-ans",
                )
                db.add(user)
                await db.commit()
                await db.refresh(user)
                test_user = user

            test_app = FastAPI()
            test_app.add_middleware(
                CORSMiddleware,
                allow_origins=["http://localhost:5173"],
                allow_credentials=True,
                allow_methods=["*"],
                allow_headers=["*"],
            )
            test_app.include_router(api_router, prefix="/api")

            async def _override_db():
                async with session_factory() as session:
                    yield session

            test_app.dependency_overrides[get_async_db] = _override_db
            test_app.dependency_overrides[get_current_user] = lambda: test_user

            sample_secret = "sk-" + "pg-e2e-secret-4321"
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=test_app),
                base_url="http://testserver",
            ) as client:
                # 1. GET overview
                r_get = await client.get("/api/settings/llm")
                assert r_get.status_code == 200
                body = r_get.json()
                assert body["success"] is True
                assert len(body["data"]["slots"]) == 2

                # 2. PUT create slot (verify reveal-never masking)
                r_put = await client.put(
                    "/api/settings/llm/slots/text_primary",
                    json={
                        "enabled": True,
                        "provider_preset": "deepseek",
                        "base_url": "https://api.deepseek.com/v1",
                        "model": "deepseek-v4-flash",
                        "api_key": sample_secret,
                        "compat_send_thinking": True,
                        "compat_json_object": True,
                    },
                )
                assert r_put.status_code == 200
                assert sample_secret not in r_put.text
                assert r_put.json()["data"]["masked_key"] == "sk-••••••4321"
                assert r_put.json()["data"]["verification_status"] == "unverified"

                # 2b. POST test on saved slot (empty retest -> verified, then failure -> failed)
                # Guards against SQLAlchemy async MissingGreenlet on UserLLMSlotConfig.updated_at
                async def _fake_probe_ok(**_kwargs: object) -> LLMProbeResult:
                    return LLMProbeResult(
                        ok=True,
                        latency_ms=88,
                        error_code=None,
                        message="连接正常 · 延迟 88ms",
                    )

                monkeypatch.setattr(llm_settings_service_module, "probe_llm_endpoint", _fake_probe_ok)
                r_test_ok = await client.post("/api/settings/llm/slots/text_primary/test")
                assert r_test_ok.status_code == 200, r_test_ok.text
                test_ok_data = r_test_ok.json()["data"]
                assert test_ok_data["ok"] is True
                assert test_ok_data["slot_config"]["verification_status"] == "verified"
                assert test_ok_data["slot_config"]["last_latency_ms"] == 88
                assert test_ok_data["slot_config"]["updated_at"] is not None

                async def _fake_probe_fail(**_kwargs: object) -> LLMProbeResult:
                    return LLMProbeResult(
                        ok=False,
                        latency_ms=42,
                        error_code="AUTH_FAILED",
                        message="API Key 无效",
                    )

                monkeypatch.setattr(llm_settings_service_module, "probe_llm_endpoint", _fake_probe_fail)
                r_test_fail = await client.post("/api/settings/llm/slots/text_primary/test")
                assert r_test_fail.status_code == 200, r_test_fail.text
                test_fail_data = r_test_fail.json()["data"]
                assert test_fail_data["ok"] is False
                assert test_fail_data["slot_config"]["verification_status"] == "failed"
                assert test_fail_data["slot_config"]["last_error_code"] == "AUTH_FAILED"

                # 3. PUT atomic edit without key preserves masked key
                r_edit = await client.put(
                    "/api/settings/llm/slots/text_primary",
                    json={
                        "enabled": False,
                        "provider_preset": "openai_compat",
                        "base_url": "https://api.openai.com/v1",
                        "model": "gpt-4o-mini",
                        "api_key": None,
                        "compat_send_thinking": False,
                        "compat_json_object": True,
                    },
                )
                assert r_edit.status_code == 200
                assert r_edit.json()["data"]["masked_key"] == "sk-••••••4321"
                assert r_edit.json()["data"]["enabled"] is False
                assert r_edit.json()["data"]["compat_send_thinking"] is False

                # 4. Record usage via UsageLedgerRecorder (real PostgreSQL INSERT)
                recorder = UsageLedgerRecorder(session_factory=session_factory)
                await recorder.record(
                    user_id=int(test_user.id),
                    usage=LLMUsage(
                        input_tokens=2000,
                        output_tokens=500,
                        total_tokens=2500,
                        reasoning_tokens=120,
                        prompt_cache_hit_tokens=800,
                        prompt_cache_miss_tokens=1200,
                    ),
                )
                await recorder.record(
                    user_id=int(test_user.id),
                    usage=None,
                )

                # 5. GET lightweight usage summary (real PostgreSQL conditional aggregation)
                r_usage = await client.get(
                    "/api/usage/summary",
                    params={"tz": "Asia/Shanghai"},
                )
                assert r_usage.status_code == 200
                usage_data = r_usage.json()["data"]
                assert usage_data["timezone"] == "Asia/Shanghai"
                assert usage_data["today"]["total_tokens"] == 2500
                assert usage_data["today"]["request_count"] == 2
                assert usage_data["month"]["total_tokens"] == 2500
                assert usage_data["month"]["request_count"] == 2
                assert usage_data["all_time"]["total_tokens"] == 2500
                assert usage_data["all_time"]["request_count"] == 2

                # 6. DELETE slot
                r_del = await client.delete("/api/settings/llm/slots/text_primary")
                assert r_del.status_code == 200
                assert r_del.json()["data"]["cleared"] is True
                assert r_del.json()["data"]["slot_config"]["has_custom_key"] is False

            # 7. Populated llm_usage_ledger round-trip: downgrade 030 -> 029 -> upgrade head
            await engine.dispose()
            for args in (["downgrade", "029"], ["upgrade", "head"]):
                res_rt = subprocess.run(
                    [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), *args],
                    cwd=BACKEND_ROOT,
                    env=child_env,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    timeout=60,
                    check=False,
                )
                assert res_rt.returncode == 0, f"populated alembic {args} failed:\n{res_rt.stderr}"

            conn_rt = await asyncpg.connect(
                target_url.set(drivername="postgresql").render_as_string(hide_password=False)
            )
            try:
                totals = await conn_rt.fetchrow(
                    "SELECT COUNT(*) AS cnt, COALESCE(SUM(total_tokens), 0) AS sum_tokens FROM llm_usage_ledger WHERE user_id = $1",
                    int(test_user.id),
                )
                assert totals is not None
                assert totals["cnt"] == 2
                assert totals["sum_tokens"] == 2500
                cols = {
                    row["column_name"]
                    for row in await conn_rt.fetch(
                        "SELECT column_name FROM information_schema.columns WHERE table_name = 'llm_usage_ledger'"
                    )
                }
                assert cols == {"id", "user_id", "total_tokens", "created_at"}
            finally:
                await conn_rt.close()
        finally:
            await engine.dispose()
    finally:
        await admin_conn.execute(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')
        await admin_conn.close()
