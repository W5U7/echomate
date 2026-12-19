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
from app.character_config.public import default_reply_strategy_for_persist
from app.core.config import settings
from app.db.database import get_async_db, import_models
from app.live2d_proactive.application.proactive_trigger import Live2DProactiveTriggerExecutor
from app.llm_gateway.contracts import LLMUsage
from app.llm_settings.probe import LLMProbeResult
from app.llm_settings import service as llm_settings_service_module
from app.llm_settings.usage_ledger import UsageLedgerRecorder
from app.message.public import MessageSender
from app.models.auth import User
from app.models.character import Character, CharacterProfile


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

        for args in (["upgrade", "head"], ["downgrade", "026"], ["downgrade", "025"], ["upgrade", "head"]):
            res = subprocess.run(
                [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), *args],
                cwd=BACKEND_ROOT,
                env=child_env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=60,
                check=False,
            )
            assert res.returncode == 0, f"alembic {args} failed:\n{res.stderr}"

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
                assert "fallback_to_platform_enabled" not in body["data"]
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
                    purpose="character_runtime",
                    provider_name="user_deepseek",
                    model="deepseek-v4-flash",
                    usage=LLMUsage(
                        input_tokens=2000,
                        output_tokens=500,
                        total_tokens=2500,
                        reasoning_tokens=120,
                        prompt_cache_hit_tokens=800,
                        prompt_cache_miss_tokens=1200,
                    ),
                    trace_id="pg-trace-1",
                    latency_ms=310,
                )
                await recorder.record(
                    user_id=int(test_user.id),
                    purpose="screen_proactive_runtime",
                    provider_name="user_dashscope",
                    model="qwen3-vl-flash",
                    usage=None,
                    trace_id="pg-trace-2",
                    latency_ms=190,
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
        finally:
            await engine.dispose()
    finally:
        await admin_conn.execute(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')
        await admin_conn.close()


@pytest.mark.asyncio
async def test_populated_027_to_029_migration_memory_crud_and_proactive_trigger_on_postgresql(
    pytestconfig: pytest.Config,
) -> None:
    """Live PostgreSQL verification of populated 027->029 data migration, memory HTTP CRUD,
    and detached proactive trigger on a brand-new character without a pre-existing live2d conversation.
    """
    if not pytestconfig.getoption("--require-postgres"):
        pytest.skip("use --require-postgres to run live PostgreSQL integration test")

    admin_url_value = os.getenv(POSTGRES_ADMIN_URL_ENV)
    if not admin_url_value:
        pytest.fail(f"{POSTGRES_ADMIN_URL_ENV} is required when --require-postgres is enabled")

    admin_url = make_url(admin_url_value)
    db_name = f"echomate_p2_int_{uuid4().hex[:16]}"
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

        # 1. Upgrade disposable DB to 027 (pre-P1/P2 schema)
        res_027 = subprocess.run(
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "upgrade", "027"],
            cwd=BACKEND_ROOT,
            env=child_env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=60,
            check=False,
        )
        assert res_027.returncode == 0, f"alembic upgrade 027 failed:\n{res_027.stderr}"

        # 2. Seed realistic 027 legacy rows across all dropped/migrated tables
        conn = await asyncpg.connect(
            target_url.set(drivername="postgresql").render_as_string(hide_password=False)
        )
        try:
            uid = await conn.fetchval(
                """
                INSERT INTO users (account, password_hash, password_reset_question, password_reset_answer_hash, role_type)
                VALUES ('pg_mig_user', 'pw', 'q', 'a', 'user') RETURNING id
                """
            )
            await conn.execute(
                """
                INSERT INTO user_sessions (user_id, session_id, refresh_jti, refresh_token_hash, expires_at, user_agent, ip_address, last_used_at)
                VALUES ($1, 'sess1', 'jti1', 'hash1', now() + interval '7 days', 'UA', '127.0.0.1', now())
                """,
                uid,
            )
            cid = await conn.fetchval(
                "INSERT INTO characters (user_id, name, short_description) VALUES ($1, 'Mika', 'desc') RETURNING id",
                uid,
            )
            await conn.execute(
                "INSERT INTO character_profiles (character_id, system_prompt, reply_strategy) VALUES ($1, 'sys', '{}'::jsonb)",
                cid,
            )
            conv_chat = await conn.fetchval(
                "INSERT INTO conversations (user_id, character_id, channel) VALUES ($1, $2, 'chat') RETURNING id",
                uid,
                cid,
            )
            conv_live2d = await conn.fetchval(
                "INSERT INTO conversations (user_id, character_id, channel) VALUES ($1, $2, 'live2d') RETURNING id",
                uid,
                cid,
            )
            mh_id = await conn.fetchval(
                """
                INSERT INTO merge_history (conversation_id, character_id, turn_index, status, source, request_ids, source_user_message_ids, merged_user_content, assistant_content, trace_id, turn_kind)
                VALUES ($1, $2, 1, 'completed', 'user_message', '["r1"]'::jsonb, '[1]'::jsonb, 'hi', 'hello', 'tr1', 'user') RETURNING id
                """,
                conv_chat,
                cid,
            )
            await conn.execute(
                """
                INSERT INTO messages (conversation_id, sender_type, content, turn_sequence, message_group_type, merge_history_id)
                VALUES ($1, 'user', 'hi', 1, 'default', $2)
                """,
                conv_chat,
                mh_id,
            )
            await conn.execute(
                """
                INSERT INTO message_dead_letters (user_id, character_id, conversation_id, request_ids, source_user_message_ids, merged_text, error_message, status)
                VALUES ($1, $2, $3, '["r2"]'::jsonb, '[2]'::jsonb, 'boom', 'err', 'pending')
                """,
                uid,
                cid,
                conv_chat,
            )
            await conn.execute(
                """
                INSERT INTO prompt_assembly_reports (user_id, character_id, conversation_id, total_input_tokens, prompt_messages, included_blocks, included_memory_ids, included_lorebook_refs, recent_history_count)
                VALUES ($1, $2, $3, 100, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, 1)
                """,
                uid,
                cid,
                conv_chat,
            )
            await conn.execute(
                """
                INSERT INTO llm_raw_outputs (user_id, character_id, conversation_id, raw_text, visible_text, response_metadata, additional_kwargs)
                VALUES ($1, $2, $3, 'raw', 'vis', '{}'::jsonb, '{}'::jsonb)
                """,
                uid,
                cid,
                conv_chat,
            )
            await conn.execute(
                """
                INSERT INTO screen_observation_debug_records (observation_id, user_id, character_id, conversation_id, content_type, size, captured_at, model_name, base_url, request_json, response_json, raw_text, status)
                VALUES ('obs1', $1, $2, $3, 'image/webp', 1234, now(), 'qwen', 'https://x', '{}'::jsonb, '{}'::jsonb, '{}', 'ok')
                """,
                uid,
                cid,
                conv_live2d,
            )
            await conn.execute(
                """
                INSERT INTO live2d_proactive_tasks (task_id, candidate_id, user_id, character_id, conversation_id, status, source, trigger_type)
                VALUES ('t1', 'c1', $1, $2, $3, 'completed', 'system_nudge', 'schedule')
                """,
                uid,
                cid,
                conv_live2d,
            )
            await conn.execute(
                """
                INSERT INTO llm_usage_ledger (user_id, slot, purpose, provider_name, model, input_tokens, output_tokens, reasoning_tokens, cache_hit_tokens, cache_miss_tokens, total_tokens, estimated_cost_usd, usage_reported, trace_id, latency_ms)
                VALUES ($1, 'text_primary', 'character_runtime', 'deepseek', 'deepseek-chat', 100, 50, 0, 10, 90, 150, 0.001, true, 'tr1', 250)
                """,
                uid,
            )
            await conn.execute(
                """
                INSERT INTO conversation_summaries (conversation_id, user_id, character_id, summary_text, summary_json, covered_message_ids, token_estimate)
                VALUES ($1, $2, $3, 'retained summary', '{}'::jsonb, '[1,2]'::jsonb, 42)
                """,
                conv_chat,
                uid,
                cid,
            )
            await conn.execute(
                """
                INSERT INTO user_profile_facts (user_id, character_id, fact_type, capture_key, content, source_message_ids, confidence, salience, status)
                VALUES
                    ($1, $2, 'preference', 'user_profile_fact:k1', '喜欢冰美式', '[1]'::jsonb, 90, 80, 'active'),
                    ($1, $2, 'preference', 'user_profile_fact:k2', '候选画像不迁入', '[2]'::jsonb, 60, 50, 'candidate')
                """,
                uid,
                cid,
            )
            await conn.execute(
                """
                INSERT INTO relationship_events (user_id, character_id, conversation_id, event_type, capture_key, content, source_message_ids, confidence, salience, locked_by_user, status)
                VALUES
                    ($1, $2, $3, 'milestone', 'relationship_event:e1', '一起修完了线上故障', '[1]'::jsonb, 90, 85, true, 'active'),
                    ($1, $2, $3, 'milestone', 'relationship_event:e2', '已归档事件不迁入', '[2]'::jsonb, 70, 50, false, 'archived')
                """,
                uid,
                cid,
                conv_chat,
            )
            await conn.execute(
                """
                INSERT INTO explicit_notes (user_id, character_id, conversation_id, content, note_type, capture_key, status)
                VALUES
                    ($1, $2, $3, '每周五晚上健身', 'reminder', 'explicit_note:n1', 'active'),
                    ($1, $2, $3, '矛盾备忘不迁入', 'reminder', 'explicit_note:n2', 'contradicted')
                """,
                uid,
                cid,
                conv_chat,
            )
        finally:
            await conn.close()

        # 3. Run 027 -> 028 -> 029 upgrade on populated DB
        res_head = subprocess.run(
            [sys.executable, "-m", "alembic", "-c", str(ALEMBIC_INI), "upgrade", "head"],
            cwd=BACKEND_ROOT,
            env=child_env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=60,
            check=False,
        )
        assert res_head.returncode == 0, f"alembic upgrade 027->head failed:\n{res_head.stderr}"

        import_models()
        engine = create_async_engine(target_url.render_as_string(hide_password=False))
        session_factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
        try:
            async with session_factory() as db:
                test_user = await db.get(User, uid)
                assert test_user is not None

            test_app = FastAPI()
            test_app.include_router(api_router, prefix="/api")

            async def _override_db():
                async with session_factory() as session:
                    yield session

            test_app.dependency_overrides[get_async_db] = _override_db
            test_app.dependency_overrides[get_current_user] = lambda: test_user

            # 4. Verify migrated data & full HTTP Memory CRUD on live PostgreSQL (guards against MissingGreenlet)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=test_app),
                base_url="http://testserver",
            ) as client:
                r_snap = await client.get(f"/api/memory/characters/{cid}")
                assert r_snap.status_code == 200, r_snap.text
                snap = r_snap.json()["data"]
                assert snap["conversation_summary"]["summary_text"] == "retained summary"
                migrated_pairs = {(m["category"], m["content"]) for m in snap["memories"]}
                assert migrated_pairs == {
                    ("profile", "喜欢冰美式"),
                    ("event", "一起修完了线上故障"),
                    ("note", "每周五晚上健身"),
                }

                r_create = await client.post(
                    f"/api/memory/characters/{cid}",
                    json={"category": "note", "content": "手动新增的长期记忆", "pinned": True},
                )
                assert r_create.status_code == 200, r_create.text
                created_mem = r_create.json()["data"]["memory"]
                assert created_mem["pinned"] is True
                assert created_mem["updated_at"] is not None
                mem_id = created_mem["id"]

                r_patch = await client.patch(
                    f"/api/memory/{mem_id}",
                    json={"content": "编辑后的长期记忆", "pinned": False},
                )
                assert r_patch.status_code == 200, r_patch.text
                patched_mem = r_patch.json()["data"]["memory"]
                assert patched_mem["content"] == "编辑后的长期记忆"
                assert patched_mem["pinned"] is False
                assert patched_mem["updated_at"] is not None

                r_null = await client.patch(
                    f"/api/memory/{mem_id}",
                    json={"content": None},
                )
                assert r_null.status_code == 422

                r_del = await client.delete(f"/api/memory/{mem_id}")
                assert r_del.status_code == 200
                assert r_del.json()["data"]["result"] == "deleted"

            # 5. Verify Live2DProactiveTriggerExecutor commits newly created live2d conversation
            #    for a brand-new character even when the HTTP request session closes without commit.
            from types import SimpleNamespace

            async with session_factory() as db:
                fresh_char = Character(user_id=uid, name="FreshPet")
                db.add(fresh_char)
                await db.flush()
                db.add(
                    CharacterProfile(
                        character_id=fresh_char.id,
                        system_prompt="sys",
                        reply_strategy=default_reply_strategy_for_persist(),
                    )
                )
                await db.commit()
                fresh_cid = int(fresh_char.id)

            class _FakeProcessor:
                async def prepare_turn(self, batch: object, *, db: object) -> object:
                    _ = batch, db
                    return {"ready": True}

                async def generate_turn(self, batch: object, *, prompt_assembly: object) -> object:
                    _ = prompt_assembly
                    return SimpleNamespace(
                        user_id=batch.user_id,  # type: ignore[attr-defined]
                        character_id=batch.character_id,  # type: ignore[attr-defined]
                        conversation_id=batch.conversation_id,  # type: ignore[attr-defined]
                        merged_user_content=batch.merged_text,  # type: ignore[attr-defined]
                        full_reply_text="早安，喝杯水吧！",
                        sanitized_reply_text="早安，喝杯水吧！",
                        emotion="happy",
                        request_ids=batch.request_ids,  # type: ignore[attr-defined]
                        trace_id=batch.trace_id,  # type: ignore[attr-defined]
                        source=batch.source,  # type: ignore[attr-defined]
                        display_target=batch.display_target,  # type: ignore[attr-defined]
                        trigger_type=batch.trigger_type,  # type: ignore[attr-defined]
                        observation_id=None,
                        companion_mode=True,
                        turn_kind="proactive",
                    )

                async def save_prompt_report(self, batch: object, *, processed: object, db: object) -> None:
                    _ = batch, processed, db

            published_events: list[str] = []

            class _FakePublisher:
                async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
                    _ = user_id, data
                    published_events.append(event)

            executor = Live2DProactiveTriggerExecutor(
                session_factory=session_factory,
                processor=_FakeProcessor(),  # type: ignore[arg-type]
                message_sender=MessageSender(_FakePublisher()),  # type: ignore[arg-type]
            )
            executor._decider._random_percent = staticmethod(lambda: 0.0)  # type: ignore[method-assign]

            async with session_factory() as req_db:
                attempt = await executor.trigger(
                    db=req_db,
                    user_id=uid,
                    character_id=fresh_cid,
                    candidate_id="pg-fresh-char-1",
                    trigger_type="schedule",
                    source="system_nudge",
                )
            assert attempt.status == "queued"

            await executor.wait_for_idle(timeout_seconds=10.0)
            assert published_events == ["processing", "reply_chunk", "reply_done"]

            async with session_factory() as verify_db:
                fresh_profile = await verify_db.get(CharacterProfile, fresh_cid)
                assert fresh_profile is not None
                assert isinstance(
                    (fresh_profile.proactive_policy_state or {}).get("last_text_triggered_at"),
                    str,
                )
        finally:
            await engine.dispose()
    finally:
        await admin_conn.execute(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')
        await admin_conn.close()
