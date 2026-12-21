"""Live PostgreSQL concurrency & transaction tests for proactive SAVEPOINT and memory FOR UPDATE."""

from __future__ import annotations

import asyncio
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import asyncpg
import pytest
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.character_config.public import default_reply_strategy_for_persist
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
    ReplyChunkPlan,
)
from app.contracts.runtime import RuntimeReplyResult
from app.core.config import settings
from app.crud.character import get_profile_by_character_id
from app.crud.conversation import lock_conversation_for_update
from app.db.database import import_models
from app.live2d_proactive.public import record_screen_dispatch
from app.memory.capture_service import MemoryCaptureService
from app.memory.repository import MemoryRepository
from app.memory.screen_observation_capture import (
    build_daily_screen_digest_capture_key,
    promote_daily_screen_observation_on_feedback,
    screen_observation_digest_day,
)
from app.memory.types import MemoryExtractionCandidate
from app.message.public import MessageSender
from app.message.sender import message_sender as message_sender_module
from app.models.auth import User
from app.models.character import Character, CharacterProfile
from app.models.chat import Conversation, MergeHistory, Message


BACKEND_ROOT = Path(__file__).resolve().parents[2]
ALEMBIC_INI = BACKEND_ROOT / "alembic.ini"
POSTGRES_ADMIN_URL_ENV = "POSTGRES_ADMIN_URL"


@pytest.mark.asyncio
async def test_atomic_proactive_savepoint_and_concurrent_salience_on_postgresql(
    pytestconfig: pytest.Config,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Live PostgreSQL verification of FOR UPDATE salience preservation, single atomic commit,
    SAVEPOINT IntegrityError retry, and full rollback on failure.
    """
    if not pytestconfig.getoption("--require-postgres"):
        pytest.skip("use --require-postgres to run live PostgreSQL integration test")

    admin_url_value = os.getenv(POSTGRES_ADMIN_URL_ENV)
    if not admin_url_value:
        pytest.fail(f"{POSTGRES_ADMIN_URL_ENV} is required when --require-postgres is enabled")

    admin_url = make_url(admin_url_value)
    db_name = f"echomate_pg_tx_{uuid4().hex[:16]}"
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
        assert res_head.returncode == 0, f"alembic upgrade head failed:\n{res_head.stderr}"

        import_models()
        engine = create_async_engine(target_url.render_as_string(hide_password=False))
        session_factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
        try:
            async with session_factory() as db:
                user = User(
                    account="pg_tx_user",
                    password_hash="pw",
                    password_reset_question="q",
                    password_reset_answer_hash="a",
                )
                db.add(user)
                await db.flush()
                char = Character(user_id=user.id, name="Star")
                db.add(char)
                await db.flush()
                strategy = default_reply_strategy_for_persist()
                strategy["live2d"] = {
                    **dict(strategy["live2d"]),  # type: ignore[arg-type]
                    "proactive_screen_observation": {"enabled": True},
                }
                profile = CharacterProfile(
                    character_id=char.id,
                    system_prompt="sys",
                    reply_strategy=strategy,
                    proactive_policy_state={"daily_bubble_used": 0},
                )
                db.add(profile)
                conv = Conversation(user_id=user.id, character_id=char.id, channel="live2d")
                db.add(conv)
                await db.flush()
                db.add(
                    MergeHistory(
                        conversation_id=conv.id,
                        character_id=char.id,
                        turn_index=1,
                        idempotency_key="seed_turn_1",
                        source_user_message_ids=[],
                        merged_user_content="seed",
                        assistant_content="seed",
                        turn_kind="proactive",
                    )
                )
                await db.commit()
                uid, cid, convid = int(user.id), int(char.id), int(conv.id)

            class _NoopPublisher:
                async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
                    _ = user_id, event, data

            sender = MessageSender(_NoopPublisher())  # type: ignore[arg-type]
            orig_next_turn = message_sender_module.get_next_turn_index
            turn_calls = [0]

            async def rigged_next_turn(db, *, conversation_id):  # type: ignore[no-untyped-def]
                turn_calls[0] += 1
                if turn_calls[0] == 1:
                    return 1  # Collide with uk_merge_history_conversation_turn inside SAVEPOINT!
                return await orig_next_turn(db=db, conversation_id=conversation_id)

            monkeypatch.setattr(message_sender_module, "get_next_turn_index", rigged_next_turn)

            def _make_plan(text: str, obs_id: str) -> ReplyChunkPlan:
                return ReplyChunkPlan(
                    user_id=uid,
                    character_id=cid,
                    conversation_id=convid,
                    merged_user_content="screen",
                    full_reply_text=text,
                    sanitized_reply_text=text,
                    emotion="happy",
                    chunk_list=[text],
                    chunk_count=1,
                    chunk_strategy="single",
                    timing=None,
                    request_ids=[obs_id],
                    trace_id=f"tr_{obs_id}",
                    source="proactive_screen_observation",
                    display_target="live2d",
                    trigger_type="screen",
                    observation_id=obs_id,
                    companion_mode=True,
                    turn_kind="proactive",
                )

            # 1. SAVEPOINT recovers from real PostgreSQL IntegrityError & commits reply + policy atomically
            async with session_factory() as write_db:
                locked_conv = await lock_conversation_for_update(db=write_db, conversation_id=convid)
                assert locked_conv is not None
                prof_locked = await get_profile_by_character_id(
                    db=write_db,
                    character_id=cid,
                    for_update=True,
                )
                assert prof_locked is not None
                mh_id, msgs = await sender.persist_reply_plan(
                    db=write_db,
                    conversation=locked_conv,
                    plan=_make_plan("原子提交成功！", "obs_ok"),
                    source_user_message_ids=[],
                    idempotency_key="pg_savepoint_retry_ok",
                    commit=False,
                )
                assert mh_id > 0 and len(msgs) == 1
                assert turn_calls[0] == 2
                prof_locked.proactive_policy_state = record_screen_dispatch(
                    prof_locked.proactive_policy_state,
                    action="bubble_comment",
                    base_interval_seconds=600,
                    now=datetime.now(timezone.utc),
                )
                await write_db.commit()

            # 2. Failure after persist_reply_plan(commit=False) rolls back BOTH message rows & policy state
            monkeypatch.setattr(message_sender_module, "get_next_turn_index", orig_next_turn)
            with pytest.raises(RuntimeError, match="boom_after_persist"):
                async with session_factory() as write_db:
                    try:
                        locked_conv = await lock_conversation_for_update(
                            db=write_db,
                            conversation_id=convid,
                        )
                        assert locked_conv is not None
                        prof_locked = await get_profile_by_character_id(
                            db=write_db,
                            character_id=cid,
                            for_update=True,
                        )
                        assert prof_locked is not None
                        await sender.persist_reply_plan(
                            db=write_db,
                            conversation=locked_conv,
                            plan=_make_plan("这条必须回滚", "obs_fail"),
                            source_user_message_ids=[],
                            idempotency_key="pg_atomic_rollback",
                            commit=False,
                        )
                        prof_locked.proactive_policy_state = record_screen_dispatch(
                            prof_locked.proactive_policy_state,
                            action="bubble_comment",
                            base_interval_seconds=600,
                            now=datetime.now(timezone.utc),
                        )
                        raise RuntimeError("boom_after_persist")
                    except Exception:
                        await write_db.rollback()
                        raise

            async with session_factory() as verify_db:
                prof_after = await verify_db.get(CharacterProfile, cid)
                assert prof_after is not None
                assert (prof_after.proactive_policy_state or {}).get("daily_bubble_used") == 1
                msg_contents = list(
                    (
                        await verify_db.execute(
                            select(Message.content).where(Message.conversation_id == convid)
                        )
                    )
                    .scalars()
                    .all()
                )
                assert msg_contents == ["原子提交成功！"]

            # 3. Concurrent FOR UPDATE: feedback boost (+15) and digest update do not lose salience
            repo = MemoryRepository()
            now = datetime(2026, 6, 15, 10, 0, tzinfo=timezone.utc)
            ckey = build_daily_screen_digest_capture_key(
                user_id=uid,
                character_id=cid,
                day=screen_observation_digest_day(now),
            )
            async with session_factory() as seed_db:
                await repo.insert_character_memory_on_conflict_do_nothing(
                    seed_db,
                    user_id=uid,
                    character_id=cid,
                    conversation_id=convid,
                    category="event",
                    content="CONTACT_USER 初始屏幕纪要",
                    capture_key=ckey,
                    salience=50,
                )
                await seed_db.commit()

            tx1_locked = asyncio.Event()
            tx1_release = asyncio.Event()
            orig_get_by_key = repo.get_character_memory_by_capture_key

            async def _delayed_promote_tx() -> None:
                async with session_factory() as db1:
                    orig_update = repo.update_character_memory
                    row = await orig_get_by_key(db1, capture_key=ckey, for_update=True)
                    assert row is not None
                    tx1_locked.set()
                    await tx1_release.wait()
                    await orig_update(db1, memory=row, salience=min(80, row.salience + 15))
                    await db1.commit()

            class _FixedExtractor:
                async def extract_screen_observation(self, **_kwargs: object):
                    return [
                        MemoryExtractionCandidate(
                            category="event",
                            content="CONTACT_USER 合并更新后的屏幕纪要",
                            confidence=75,
                            salience=45,
                            reason="screen_digest",
                        )
                    ]

            capture_svc = MemoryCaptureService(
                llm_extractor=_FixedExtractor(),  # type: ignore[arg-type]
                repository=repo,
            )
            cmd = InboundUserMessageCommand(
                user_id=uid,
                character_id=cid,
                conversation_id=convid,
                user_message_id=None,
                raw_text="obs",
                normalized_text="obs",
                request_id="req_pg_tx",
                trace_id="tr_pg_tx",
                received_at=now,
            )
            batch = PendingMessageBatch(
                user_id=uid,
                character_id=cid,
                conversation_id=convid,
                request_ids=["req_pg_tx"],
                messages=[cmd],
                merged_text="obs",
                window_started_at=now,
                window_closed_at=now,
                trace_id="tr_pg_tx",
                source="proactive_screen_observation",
                display_target="live2d",
                trigger_type="screen",
                observation_id="obs_pg_tx",
                companion_mode=True,
                proactive_context=ProactiveRuntimeContext(
                    source="proactive_screen_observation",
                    trigger_type="screen",
                    display_target="live2d",
                    companion_mode=True,
                    interaction_type="screen_comment",
                    observation_id="obs_pg_tx",
                    screen_summary="正在跑数据库集成测试",
                    screen_activity="coding",
                    screen_change_summary="tests green",
                ),
                turn_kind="proactive",
            )
            runtime_result = RuntimeReplyResult(
                raw_output_text="{}",
                visible_text="加油！",
                emotion="calm",
            )

            async def _digest_update_tx() -> None:
                await tx1_locked.wait()
                await capture_svc.capture_turn_with_short_transactions(
                    session_factory=session_factory,
                    batch=batch,
                    runtime_result=runtime_result,
                )

            t_promote = asyncio.create_task(_delayed_promote_tx())
            t_digest = asyncio.create_task(_digest_update_tx())
            await tx1_locked.wait()
            await asyncio.sleep(0.15)
            tx1_release.set()
            await asyncio.gather(t_promote, t_digest)

            async with session_factory() as verify_db:
                final_mem = await repo.get_character_memory_by_capture_key(
                    verify_db,
                    capture_key=ckey,
                )
                assert final_mem is not None
                assert final_mem.content == "CONTACT_USER 合并更新后的屏幕纪要"
                assert final_mem.salience == 65
                await promote_daily_screen_observation_on_feedback(
                    db=verify_db,
                    repository=repo,
                    user_id=uid,
                    character_id=cid,
                    now=now,
                )
                await verify_db.commit()

            async with session_factory() as verify_db2:
                boosted_mem = await repo.get_character_memory_by_capture_key(
                    verify_db2,
                    capture_key=ckey,
                )
                assert boosted_mem is not None
                assert boosted_mem.salience == 80
        finally:
            await engine.dispose()
    finally:
        await admin_conn.execute(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)')
        await admin_conn.close()
